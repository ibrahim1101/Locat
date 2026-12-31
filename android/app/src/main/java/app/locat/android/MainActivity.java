package app.locat.android;

import android.Manifest;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.app.KeyguardManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ContentUris;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.net.Uri;
import android.net.http.SslError;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.SslErrorHandler;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import androidx.webkit.WebViewAssetLoader;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.appcompat.app.AppCompatActivity;
import java.net.DatagramPacket;
import java.net.InetAddress;
import java.net.MulticastSocket;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.cert.X509Certificate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import org.json.JSONObject;

/**
 * Native Android client for Locat.
 * - Native server picker (no WebView data-URL dependency)
 * - Auto-discovers Locat servers on home Wi-Fi via UDP multicast (239.255.77.77:48787)
 * - Strictly allows HTTP only for private LAN / Tailscale hosts; public hosts require HTTPS
 * - Supports multi-file & camera uploads, native DownloadManager (50+ GB), and back navigation
 */
public class MainActivity extends AppCompatActivity {
    private static final String PREFS = "locat_prefs";
    private static final String KEY_URL = "server_url";
    private static final String MULTICAST_GROUP = "239.255.77.77";
    private static final int MULTICAST_PORT = 48787;
    private String mode="home";
    private int surfaceColor = 0xFF09090B;
    private int cardColor = 0xF0111114;
    private int cardBorder = 0x40B78768;
    private int accentColor = 0xFFF47832;
    private int primaryText = 0xFFF3F4F6;
    private int secondaryText = 0xFFB7B2B0;
    private int errorText = 0xFFFCA5A5;

    private static class DiscoveredServer {
        final String name;
        final String url;
        final boolean tls;
        DiscoveredServer(String name, String url, boolean tls) {
            this.name = name;
            this.url = url;
            this.tls = tls;
        }
    }

    private FrameLayout rootLayout;
    private WebView webView;
    private ScrollView internalScroll;
    private LinearLayout internalCard;
    private ValueCallback<Uri[]> fileCallback;
    private PermissionRequest pendingPermissionRequest;
    private WebViewAssetLoader assetLoader;
    private SharedPreferences prefs;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private boolean showingInternalPage = true;
    private volatile int scanGeneration;
    private boolean pickingServer;
    private boolean pendingHostStart;
    private List<DiscoveredServer> visibleServers = new ArrayList<>();
    private boolean discoveryActive;
    private static final String SCANNER = "https://appassets.androidplatform.net/assets/qr-scanner.html";
    private volatile boolean loadFailed = false;
    private Runnable pendingLoadTimeout = null;

    private String libraryAccount;
    private final ActivityResultLauncher<Uri> libraryFolder = registerForActivityResult(
        new ActivityResultContracts.OpenDocumentTree(), tree -> {
            if (tree == null || libraryAccount == null || !homePage()) return;
            try {
                getContentResolver().takePersistableUriPermission(tree, Intent.FLAG_GRANT_READ_URI_PERMISSION);
                String key = "library-" + libraryAccount;
                String old = prefs.getString(key, null);
                prefs.edit().putString(key, tree.toString()).apply();
                if (old != null && !old.equals(tree.toString())) releaseTree(old);
                publishTree(tree);
            } catch (SecurityException e) {
                android.widget.Toast.makeText(this, "Read permission was not granted", android.widget.Toast.LENGTH_LONG).show();
            }
        });

    private final ActivityResultLauncher<String[]> nearbyFile = registerForActivityResult(
        new ActivityResultContracts.OpenDocument(), uri -> {
            if(uri==null || !"content".equals(uri.getScheme()) || this.emergency || !homePage())return;
            try {
                String type=getContentResolver().getType(uri);
                Intent share=new Intent(Intent.ACTION_SEND).setType(type==null?"*/*":type);
                share.putExtra(Intent.EXTRA_STREAM,uri);
                share.setClipData(android.content.ClipData.newUri(getContentResolver(),"Locat",uri));
                share.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                startActivity(Intent.createChooser(share,"Choose Quick Share or Bluetooth"));
            } catch(Exception e){fileNotice("Sharing unavailable");}
        });

    private void fileNotice(String message){
        android.widget.Toast.makeText(this,message,android.widget.Toast.LENGTH_LONG).show();
    }
    private final java.util.concurrent.ExecutorService exportWorker=java.util.concurrent.Executors.newSingleThreadExecutor();
    private String exportId;
    private int exportSize;
    private final ActivityResultLauncher<String> saveFile=registerForActivityResult(
        new ActivityResultContracts.CreateDocument("application/octet-stream"), uri->{
            String id=exportId;
            if(id==null)return;
            if(uri==null || !"content".equals(uri.getScheme()) || this.emergency || !homePage()){
                endExport(id,null);return;
            }
            exportWorker.execute(()->{
                try {
                    java.io.OutputStream out=getContentResolver().openOutputStream(uri,"wt");
                    if(out==null)throw new java.io.IOException();
                    runOnUiThread(()->writeExport(id,out,0));
                }catch(Exception e){runOnUiThread(()->endExport(id,"Cannot open destination"));}
            });
        });
    private void endExport(String id,String notice){
        if(!id.equals(exportId))return;
        exportId=null;
        if(!isDestroyed() && !emergency && homePage()){
            webView.evaluateJavascript("window['"+id+"']?.(-1)",null);
            if(notice!=null)fileNotice(notice);
        }
    }
    private void writeExport(String id,java.io.OutputStream out,int written){
        if(isDestroyed() || emergency || !id.equals(exportId) || !homePage()){
            try{out.close();}catch(Exception ignored){}
            endExport(id,"Export interrupted");return;
        }
        webView.evaluateJavascript("window['"+id+"']?.("+(written/3*4)+")",result->{
            final int size=exportSize;
            exportWorker.execute(()->{
                try {
                    Object value=new org.json.JSONTokener(result).nextValue();
                    if(!(value instanceof String) || ((String)value).length()>65536)throw new java.io.IOException();
                    byte[] chunk=android.util.Base64.decode((String)value,0);
                    if(chunk.length!=Math.min(49152,size-written))throw new java.io.IOException();
                    out.write(chunk);
                    int total=written+chunk.length;
                    if(total==size){
                        out.close();
                        runOnUiThread(()->endExport(id,"Saved"));
                    }else runOnUiThread(()->writeExport(id,out,total));
                }catch(Exception e){
                    try{out.close();}catch(Exception ignored){}
                    runOnUiThread(()->endExport(id,"Export failed. Discard the incomplete file."));
                }
            });
        });
    }

    private boolean homePage() {
        String url = webView.getUrl();
        String saved = prefs != null ? prefs.getString(KEY_URL, "") : "";
        if("offline".equals(mode)&&offlineRoot!=null&&url!=null&&url.startsWith(LOCAL+"/"))return true;
        if (url == null || saved == null || saved.isEmpty()) return false;
        String base = saved.endsWith("/") ? saved.substring(0, saved.length() - 1) : saved;
        return url.equals(base) || url.startsWith(base + "/");
    }

    private boolean allowCapture(PermissionRequest request) {
        Uri origin = request.getOrigin();
        if (origin == null || showingInternalPage || webView.getUrl() == null) return false;
        Uri page = Uri.parse(webView.getUrl());
        if (!java.util.Objects.equals(page.getScheme(), origin.getScheme()) ||
            !java.util.Objects.equals(page.getHost(), origin.getHost()) || page.getPort() != origin.getPort()) return false;
        if (SCANNER.equals(webView.getUrl())) {
            String[] resources = request.getResources();
            return resources.length == 1 && PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resources[0]);
        }
        return isTrustedWebViewOrigin();
    }

    private boolean isTrustedWebViewOrigin() {
        return !showingInternalPage && homePage();
    }

    private void releaseTree(String tree) {
        if (prefs.getAll().containsValue(tree)) return;
        try {
            getContentResolver().releasePersistableUriPermission(Uri.parse(tree), Intent.FLAG_GRANT_READ_URI_PERMISSION);
        } catch (SecurityException ignored) {}
    }

    private void publishTree(Uri tree) {
        stopService(new Intent(this, LibraryService.class));
        String saved = prefs != null ? prefs.getString(KEY_URL, "") : "";
        startForegroundService(new Intent(this, LibraryService.class).setData(tree).putExtra("account", libraryAccount).putExtra("origin", saved));
    }

    private void libraryAction(Uri uri) {
        String account = uri.getQueryParameter("account");
        if (account == null || !account.matches("[a-zA-Z0-9_-]{1,100}")) return;
        libraryAccount = account;
        String key = "library-" + account;
        String folder = prefs.getString(key, null);
        String action = uri.getQueryParameter("action");
        if ("stop".equals(action) || "forget".equals(action)) {
            stopService(new Intent(this, LibraryService.class));
            if ("forget".equals(action) && folder != null) {
                prefs.edit().remove(key).apply();
                releaseTree(folder);
            }
            return;
        }
        if (android.os.Build.VERSION.SDK_INT >= 33 && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS}, 84);
            android.widget.Toast.makeText(this, "Allow sharing notifications, then tap again.", android.widget.Toast.LENGTH_LONG).show();
            return;
        }
        if (!"choose".equals(action) && !"resume".equals(action)) return;
        Uri previous = folder == null ? null : Uri.parse(folder);
        if ("resume".equals(action) && previous != null) {
            for (android.content.UriPermission permission : getContentResolver().getPersistedUriPermissions()) {
                if (permission.isReadPermission() && previous.equals(permission.getUri())) {
                    publishTree(previous);
                    return;
                }
            }
            android.widget.Toast.makeText(this, "Folder access expired. Choose the folder again.", android.widget.Toast.LENGTH_LONG).show();
        }
        try { libraryFolder.launch(previous); }
        catch (android.content.ActivityNotFoundException missing) {
            android.widget.Toast.makeText(this, "Enable the Android Files app to choose a folder.", android.widget.Toast.LENGTH_LONG).show();
        }
    }

    private static final int REQ_MEDIA_PERM = 92;
    private String pendingBiometricRequestId = null;
    private volatile int localMediaPort = 0;
    private final String localMediaToken = java.util.UUID.randomUUID().toString().replace("-", "");
    private java.net.ServerSocket localMediaSocket = null;

    private final ActivityResultLauncher<Intent> keyguardLauncher = registerForActivityResult(
        new ActivityResultContracts.StartActivityForResult(),
        result -> {
            String reqId = pendingBiometricRequestId;
            pendingBiometricRequestId = null;
            if (reqId != null) {
                boolean ok = result.getResultCode() == RESULT_OK;
                dispatchBiometricResult(reqId, ok, ok ? "" : "Authentication cancelled");
            }
        }
    );

    private final ActivityResultLauncher<Intent> filePicker = registerForActivityResult(
        new ActivityResultContracts.StartActivityForResult(),
        result -> {
            if (fileCallback == null) return;
            Uri[] uris = WebChromeClient.FileChooserParams.parseResult(result.getResultCode(), result.getData());
            if (result.getResultCode() == RESULT_OK && result.getData() != null && result.getData().getClipData() != null) {
                android.content.ClipData clips = result.getData().getClipData();
                List<Uri> selected = new ArrayList<>();
                for (int i = 0; i < clips.getItemCount(); i++) {
                    Uri uri = clips.getItemAt(i).getUri();
                    if (uri != null && "content".equals(uri.getScheme())) selected.add(uri);
                }
                uris = selected.isEmpty() ? null : selected.toArray(new Uri[0]);
            }
            fileCallback.onReceiveValue(uris);
            fileCallback = null;
        }
    );

    private final ActivityResultLauncher<Intent> qrScannerLauncher = registerForActivityResult(
        new ActivityResultContracts.StartActivityForResult(),
        result -> {
            if (result.getResultCode() != RESULT_OK || result.getData() == null) return;
            String raw = result.getData().getStringExtra("SCAN_RESULT");
            if (raw == null) raw = result.getData().getDataString();
            handleScannedQr(raw);
        }
    );

    private boolean scanningRemoteQr = false;

    private void handleScannedQr(String raw) {
        if (raw == null || raw.trim().isEmpty()) return;
        String value = raw.trim();
        if (scanningRemoteQr) {
            scanningRemoteQr = false;
            String code = value;
            if (value.startsWith("locat://remote")) {
                String param = Uri.parse(value).getQueryParameter("code");
                if (param != null) code = param;
            }
            String saved = prefs.getString(KEY_URL, "");
            if (!saved.isEmpty()) webView.loadUrl(saved + "/remote");
            final String quotedCode = JSONObject.quote(code);
            mainHandler.postDelayed(() -> webView.evaluateJavascript("window.dispatchEvent(new CustomEvent('locat-remote-qr',{detail:" + quotedCode + "}));", null), 600);
            return;
        }
        String target = value;
        if (value.startsWith("locat://connect")) {
            Uri uri = Uri.parse(value);
            target = uri.getQueryParameter("url");
        }
        if (isAllowedUrl(target)) {
            prefs.edit().putString(KEY_URL, target).apply();
            loadServer(target);
        } else {
            showPickerPage(new ArrayList<>(), false, "QR code did not contain a valid Locat server address.");
        }
    }

    private final ActivityResultLauncher<String[]> mediaPermissions = registerForActivityResult(
        new ActivityResultContracts.RequestMultiplePermissions(),
        results -> {
            if (pendingPermissionRequest == null) return;
            PermissionRequest req = pendingPermissionRequest;
            pendingPermissionRequest = null;
            if (!allowCapture(req)) { req.deny(); return; }
            List<String> granted = new ArrayList<>();
            for (String res : req.getResources()) {
                if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(res)
                    && checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                    granted.add(res);
                } else if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(res)
                    && checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                    granted.add(res);
                }
            }
            if (!granted.isEmpty()) req.grant(granted.toArray(new String[0]));
            else req.deny();
        }
    );

    private final ActivityResultLauncher<String> qrCameraPermission = registerForActivityResult(
        new ActivityResultContracts.RequestPermission(),
        granted -> {
            if (granted) openBuiltInQrScanner();
            else showPickerPage(new ArrayList<>(), false, "Camera permission is required to scan QR codes.");
        }
    );

    private void openBuiltInQrScanner() {
        cancelLoadTimeout();
        loadFailed = false;
        ++scanGeneration;
        pickingServer = false;
        pendingHostStart = false;
        showingInternalPage = false;
        internalScroll.setVisibility(View.GONE);
        webView.setVisibility(View.VISIBLE);
        webView.loadUrl(SCANNER);
    }

    private void launchQrScanner() {
        if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            openBuiltInQrScanner();
        } else {
            qrCameraPermission.launch(Manifest.permission.CAMERA);
        }
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private GradientDrawable roundedBox(int fill, int stroke, int radiusDp) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(fill);
        d.setCornerRadius(dp(radiusDp));
        if (stroke != 0) d.setStroke(dp(1), stroke);
        return d;
    }

    private final android.content.BroadcastReceiver mediaActionReceiver = new android.content.BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            String act = intent != null ? intent.getStringExtra("action") : null;
            if (act != null && webView != null && isTrustedWebViewOrigin()) {
                webView.evaluateJavascript("window.dispatchEvent(new CustomEvent('locat-media-action',{detail:" + org.json.JSONObject.quote(act) + "}));", null);
            }
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE);
        android.content.IntentFilter filter = new android.content.IntentFilter("app.locat.android.MEDIA_ACTION");
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(mediaActionReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
        else registerReceiver(mediaActionReceiver, filter);
        getWindow().setStatusBarColor(surfaceColor);
        getWindow().setNavigationBarColor(surfaceColor);

        rootLayout = new FrameLayout(this);
        rootLayout.setBackgroundColor(surfaceColor);
        rootLayout.setFitsSystemWindows(true);

        webView = new WebView(this);
        webView.setBackgroundColor(surfaceColor);
        webView.setVisibility(View.GONE);
        rootLayout.addView(webView, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        internalScroll = new ScrollView(this);
        internalScroll.setFillViewport(true);
        internalScroll.setBackground(new GradientDrawable(GradientDrawable.Orientation.TL_BR,
            new int[]{0xff341a11,surfaceColor,0xff100d0c}));

        LinearLayout outer = new LinearLayout(this);
        outer.setOrientation(LinearLayout.VERTICAL);
        outer.setGravity(Gravity.CENTER);
        outer.setPadding(dp(20), dp(24), dp(20), dp(24));

        internalCard = new LinearLayout(this);
        internalCard.setOrientation(LinearLayout.VERTICAL);
        internalCard.setBackground(roundedBox(cardColor, cardBorder, 20));
        internalCard.setPadding(dp(22), dp(24), dp(22), dp(24));
        LinearLayout.LayoutParams cardParams = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        cardParams.gravity = Gravity.CENTER_HORIZONTAL;
        outer.addView(internalCard, cardParams);
        internalScroll.addView(outer, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        rootLayout.addView(internalScroll, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        setContentView(rootLayout);

        WebSettings s = webView.getSettings();
        s.setUserAgentString(s.getUserAgentString() + " LocatAndroid/1.1.0");
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setUseWideViewPort(false);
        s.setLoadWithOverviewMode(false);

        assetLoader = new WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
            .build();

        webView.addJavascriptInterface(new Object() {
            @JavascriptInterface
            public void show(String title, String body, String route) {
                mainHandler.post(() -> { if (isTrustedWebViewOrigin()) showLocatNotification(title, body, route); });
            }
        }, "LocatNotify");

        webView.addJavascriptInterface(new Object() {
            @JavascriptInterface
            public void update(String title, String artist, boolean playing) {
                mainHandler.post(() -> { if (isTrustedWebViewOrigin()) showMediaCapsuleNotification(title, artist, playing); });
            }
        }, "LocatMedia");

        webView.addJavascriptInterface(new Object() {
            @JavascriptInterface
            public boolean isAvailable() {
                return isBiometricOrCredentialAvailable();
            }

            @JavascriptInterface
            public void authenticate(String requestId, String reason) {
                mainHandler.post(() -> {
                    if (!isTrustedWebViewOrigin()) {
                        dispatchBiometricResult(requestId, false, "Untrusted origin");
                        return;
                    }
                    runBiometricPrompt(requestId, reason);
                });
            }
        }, "LocatBiometric");
        StoreKeys.attach(webView);

        webView.addJavascriptInterface(new Object() {
            @JavascriptInterface
            public boolean hasPermission() {
                return hasMediaReadPermission();
            }

            @JavascriptInterface
            public void requestPermission() {
                mainHandler.post(() -> {
                    if (!isTrustedWebViewOrigin() && !("offline".equals(mode)&&homePage())) return;
                    if (hasMediaReadPermission()) {
                        dispatchMediaPermResult(true);
                    } else {
                        requestMediaReadPermission();
                    }
                });
            }

            @JavascriptInterface
            public String list(String kind) {
                if (!hasMediaReadPermission()) return "[]";
                ensureLocalMediaServer();
                return queryDeviceMediaJson(kind);
            }
        }, "LocatMediaStore");

        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, false);

        prefs = getSharedPreferences(PREFS, MODE_PRIVATE);

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (request != null && request.getUrl() != null) {
                    Uri u = request.getUrl();
                    if("offline.locat.invalid".equals(u.getHost()))return offlineResource(u,request.isForMainFrame());
                    if ("appassets.androidplatform.net".equals(u.getHost()) && u.getPath() != null && u.getPath().startsWith("/locat-media/")) {
                        WebResourceResponse mediaResp = serveLocalMediaUri(u.getPath());
                        if (mediaResp != null) return mediaResp;
                    }
                    if (assetLoader != null) {
                        WebResourceResponse resp = assetLoader.shouldInterceptRequest(u);
                        if (resp != null) return resp;
                    }
                }
                return super.shouldInterceptRequest(view, request);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase(Locale.ROOT) : "";
                if ("locat-action".equals(scheme)) {
                    String host = uri.getHost();
                    if("nearby".equals(host) || "save".equals(host)){
                        if(!request.isForMainFrame() || !request.hasGesture() || emergency || !homePage())return true;
                        try{
                            if("nearby".equals(host))nearbyFile.launch(new String[]{"*/*"});
                            else if(exportId==null){
                                String id=java.util.UUID.fromString(uri.getQueryParameter("id")).toString();
                                int size=Integer.parseInt(uri.getQueryParameter("size"));
                                if(size<0 || size>96*1024*1024)return true;
                                String name=uri.getQueryParameter("name").replaceAll("[^a-zA-Z0-9 ._-]","_");
                                exportSize=size;exportId=id;
                                saveFile.launch(name);
                            }
                        }catch(Exception e){
                            if("save".equals(host))exportId=null;
                            fileNotice("File picker unavailable");
                        }
                        return true;
                    }
                    if("pip".equals(host)){
                        if(request.isForMainFrame()&&request.hasGesture()&&!emergency&&isTrustedWebViewOrigin()){
                            try{
                                if(!enterPictureInPictureMode(new android.app.PictureInPictureParams.Builder().setAspectRatio(new android.util.Rational(16,9)).build()))throw new IllegalStateException();
                            }catch(Exception failure){android.widget.Toast.makeText(MainActivity.this,"Allow picture-in-picture in Android settings",android.widget.Toast.LENGTH_SHORT).show();}
                        }
                        return true;
                    }
                    if("modes".equals(host)){screen("home",null);return true;}
                    if ("scan-remote-qr".equals(host)) {
                        scanningRemoteQr = true;
                        launchQrScanner();
                        return true;
                    }
                    if ("qr-result".equals(host)) {
                        handleScannedQr(uri.getQueryParameter("raw"));
                        return true;
                    }
                    if ("qr-cancel".equals(host)) {
                        webView.loadUrl("about:blank");
                        if (scanningRemoteQr) {
                            scanningRemoteQr = false;
                            String saved = prefs.getString(KEY_URL, "");
                            if (!saved.isEmpty()) loadServer(saved + "/remote");
                            else startDiscoveryAndRender();
                        } else {
                            startDiscoveryAndRender();
                        }
                        return true;
                    }
                    if ("library".equals(host)) {
                        if (request.isForMainFrame() && request.hasGesture() && homePage()) libraryAction(uri);
                        return true;
                    }
                    if ("retry".equals(host)) {
                        String saved = prefs.getString(KEY_URL, "");
                        if (!saved.isEmpty()) loadServer(saved);
                        else startDiscoveryAndRender();
                    } else if ("scan".equals(host)) {
                        startDiscoveryAndRender();
                    } else if ("manual".equals(host)) {
                        if (SCANNER.equals(webView.getUrl())) {
                            scanningRemoteQr = false;
                            webView.loadUrl("about:blank");
                            startDiscoveryAndRender();
                        }
                        promptServerUrl(prefs.getString(KEY_URL, ""));
                    } else if ("connect".equals(host)) {
                        String target = uri.getQueryParameter("url");
                        if (isAllowedUrl(target)) {
                            prefs.edit().putString(KEY_URL, target).apply();
                            loadServer(target);
                        } else {
                            showPickerPage(new ArrayList<>(), false, "Blocked non-HTTPS public address.");
                        }
                    }
                    return true;
                }
                if ("http".equals(scheme) && !isPrivateLanHost(uri.getHost())) {
                    showPickerPage(new ArrayList<>(), false, "Public servers must use HTTPS.");
                    return true;
                }
                return false;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
        if(emergency)return;
                if(clearNavigation&&url!=null&&url.equals(view.getUrl())&&!url.equals("about:blank")){webView.clearHistory();clearNavigation=false;}
                if (pickingServer || url == null || !url.equals(view.getUrl())) return;
                cancelLoadTimeout();
                if (loadFailed) return;
                if (url != null && !url.startsWith("data:") && !url.equals("about:blank")) {
                    showingInternalPage = false;
                    internalScroll.setVisibility(View.GONE);
                    webView.setVisibility(View.VISIBLE);
                }
            }

            @Override
            public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                String failingUrl = error != null && error.getUrl() != null ? error.getUrl() : prefs.getString(KEY_URL, "");
                Uri parsed = failingUrl != null ? Uri.parse(failingUrl) : null;
                String host = parsed != null ? parsed.getHost() : null;
                X509Certificate cert = error != null && error.getCertificate() != null ? error.getCertificate().getX509Certificate() : null;
                if (host != null && isPrivateLanHost(host) && cert != null) {
                    try {
                        byte[] digest = MessageDigest.getInstance("SHA-256").digest(cert.getEncoded());
                        StringBuilder hex = new StringBuilder();
                        for (byte b : digest) hex.append(String.format(Locale.ROOT, "%02X", b));
                        String fp = hex.toString();
                        String pinKey = "lan_cert_" + host.toLowerCase(Locale.ROOT);
                        String pinned = prefs.getString(pinKey, null);
                        if (fp.equals(pinned)) {
                            handler.proceed();
                            return;
                        }
                        cancelLoadTimeout();
                        String shortFp = fp.replaceAll("(.{4})(?!$)", "$1:");
                        new AlertDialog.Builder(MainActivity.this)
                            .setTitle("Trust LAN server certificate?")
                            .setMessage("Host: " + host + "\nSHA-256: " + shortFp + "\n\nTrusting this certificate enables Vault, Secrets, Link, Calls, and Passkeys over HTTPS on your home Wi-Fi.")
                            .setPositiveButton("Trust & Connect", (d, w) -> {
                                prefs.edit().putString(pinKey, fp).apply();
                                loadFailed = false;
                                showConnectingPage(failingUrl);
                                handler.proceed();
                            })
                            .setNegativeButton("Cancel", (d, w) -> {
                                handler.cancel();
                                loadFailed = true;
                                showConnectionError(failingUrl, "LAN TLS certificate was not trusted.");
                            })
                            .setCancelable(false)
                            .show();
                        return;
                    } catch (Exception ignored) {}
                }
                handler.cancel();
                loadFailed = true;
                cancelLoadTimeout();
                showConnectionError(failingUrl, "TLS certificate not trusted (code " + (error != null ? error.getPrimaryError() : -1) + ").");
            }

            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse errorResponse) {
                if (pickingServer || !request.isForMainFrame()) return;
                if (errorResponse != null && errorResponse.getStatusCode() >= 500) {
                    loadFailed = true;
                    cancelLoadTimeout();
                    String failingUrl = request.getUrl() != null ? request.getUrl().toString() : prefs.getString(KEY_URL, "");
                    showConnectionError(failingUrl, "Server returned HTTP " + errorResponse.getStatusCode());
                }
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (pickingServer || !request.isForMainFrame()) return;
                loadFailed = true;
                cancelLoadTimeout();
                String failingUrl = request.getUrl() != null ? request.getUrl().toString() : prefs.getString(KEY_URL, "");
                String reason = error.getDescription() != null ? error.getDescription().toString() : "Connection failed";
                showConnectionError(failingUrl, reason);
            }
        });

        webView.setDownloadListener((url, userAgent, contentDisposition, mimeType, contentLength) -> {
            if (url == null || !isAllowedUrl(url)) {
                android.widget.Toast.makeText(this, "This download needs a server link. Try sharing the file instead.", android.widget.Toast.LENGTH_LONG).show();
                return;
            }
            DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url));
            String cookies = CookieManager.getInstance().getCookie(url);
            if (cookies != null) req.addRequestHeader("Cookie", cookies);
            req.addRequestHeader("User-Agent", userAgent);
            req.setMimeType(mimeType);
            String filename = URLUtil.guessFileName(url, contentDisposition, mimeType);
            req.setTitle(filename);
            req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, filename);
            DownloadManager dm = (DownloadManager) getSystemService(DOWNLOAD_SERVICE);
            try {
                if (dm == null) throw new IllegalStateException();
                dm.enqueue(req);
            } catch (RuntimeException failed) {
                android.widget.Toast.makeText(this, "Download unavailable. Check storage and Download Manager.", android.widget.Toast.LENGTH_LONG).show();
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(PermissionRequest request) {
                runOnUiThread(() -> {
                    if (!allowCapture(request) || pendingPermissionRequest != null) { request.deny(); return; }
                    List<String> needed = new ArrayList<>();
                    List<String> alreadyGranted = new ArrayList<>();
                    for (String res : request.getResources()) {
                        if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(res)) {
                            if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                                alreadyGranted.add(res);
                            } else {
                                needed.add(Manifest.permission.RECORD_AUDIO);
                            }
                        } else if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(res)) {
                            if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                                alreadyGranted.add(res);
                            } else {
                                needed.add(Manifest.permission.CAMERA);
                            }
                        }
                    }
                    if (needed.isEmpty()) {
                        if (!alreadyGranted.isEmpty()) request.grant(alreadyGranted.toArray(new String[0]));
                        else request.deny();
                    } else {
                        pendingPermissionRequest = request;
                        mediaPermissions.launch(needed.toArray(new String[0]));
                    }
                });
            }

            @Override
            public void onPermissionRequestCanceled(PermissionRequest request) {
                if (pendingPermissionRequest == request) pendingPermissionRequest = null;
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;
                try {
                    Intent picker = params.createIntent();
                    if (params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) {
                        picker.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                    }
                    filePicker.launch(picker);
                    return true;
                } catch (Exception e) {
                    fileCallback = null;
                    return false;
                }
            }
        });

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if(emergency){moveTaskToBack(true);return;}
                if(showingInternalPage){
                    if(mode.equals("home")&&pickingServer)finish();
                    else screen(mode.equals("db")?"server":"home",null);
                    return;
                }
                if (pendingLoadTimeout != null) {
                    cancelLoadTimeout();
                    webView.stopLoading();
                    startDiscoveryAndRender();
                } else if (SCANNER.equals(webView.getUrl()) && !showingInternalPage) {
                    boolean restore = scanningRemoteQr;
                    scanningRemoteQr = false;
                    String saved = prefs.getString(KEY_URL, "");
                    if (restore && !saved.isEmpty()) loadServer(saved);
                    else { webView.loadUrl("about:blank"); startDiscoveryAndRender(); }
                } else if (isTrustedWebViewOrigin()) {
                    webView.evaluateJavascript("typeof window.locatBack === 'function' ? window.locatBack() : null", result -> {
                        if (isFinishing() || isDestroyed()) return;
                        if ("\"exit\"".equals(result)) screen("home",null);
                        else if (result == null || "null".equals(result)) {
                            if (webView.canGoBack()) webView.goBack();
                            else startDiscoveryAndRender();
                        }
                    });
                } else if (!showingInternalPage && webView.canGoBack()) webView.goBack();
                else finish();
            }
        });

        if(prefs.getBoolean("panic",false)){privacy();return;}
        if(getIntent().getBooleanExtra("manage_host",false)){screen("server",null);return;}
        String deepUrl = extractConnectUrl(getIntent());
        if (deepUrl != null && isAllowedUrl(deepUrl)) {
            prefs.edit().putString(KEY_URL, deepUrl).apply();
            loadServer(deepUrl);
            return;
        }
        String saved=prefs.getString(KEY_URL,"");
        android.content.SharedPreferences flags=getSharedPreferences("phone-host",MODE_PRIVATE);
        boolean resume=hasHost()&&!flags.getBoolean("stopped",true)&&PhoneHostService.url==null&&!PhoneHostService.starting&&new java.io.File(getFilesDir(),"accounts/locat.sqlite").isFile();
        if(resume){
            try{startForegroundService(new Intent(this,PhoneHostService.class));}
            catch(Exception ignored){screen("server","Tap Start to resume hosting.");return;}
        }
        if(getIntent().getBooleanExtra("host_inbox",false)){openHostInbox();return;}
        if(getIntent().hasExtra("locat_route")&&isAllowedUrl(saved)){
            if(PhoneHostService.ORIGIN.equals(saved))launchHost(null);
            else loadServer(notificationTarget(saved,getIntent()));
        }else screen("home",resume?"Resuming on this phone. Wi-Fi sharing stays off.":null);
    }

    private void openHostInbox(){
        if(PhoneHostService.url==null){screen("server",null);return;}
        mode="server";
        prefs.edit().putString(KEY_URL,PhoneHostService.ORIGIN).apply();
        loadServer(PhoneHostService.ORIGIN+"/messages");
    }

    private String notificationTarget(String base, Intent intent) {
        String route = intent == null ? null : intent.getStringExtra("locat_route");
        if (route == null || !route.startsWith("/") || route.startsWith("//") || route.contains("\\")) return base;
        return base.replaceFirst("/+$", "") + route;
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if(emergency)return;
        setIntent(intent);
        if(intent.getBooleanExtra("manage_host",false)){screen("server",null);return;}
        if(intent.getBooleanExtra("host_inbox",false)){openHostInbox();return;}
        if(Intent.ACTION_MAIN.equals(intent.getAction())){screen("home",null);return;}
        String route = intent != null ? intent.getStringExtra("locat_route") : null;
        if (route != null && route.startsWith("/")) {
            String base = prefs.getString(KEY_URL, "");
            if (isAllowedUrl(base)) loadServer(notificationTarget(base, intent));
            return;
        }
        String deepUrl = extractConnectUrl(intent);
        if (deepUrl != null && isAllowedUrl(deepUrl)) {
            prefs.edit().putString(KEY_URL, deepUrl).apply();
            loadServer(deepUrl);
        }
    }

    private void showLocatNotification(String title, String body, String route) {
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            return;
        }
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (nm == null) return;
        String channelId = "locat_alerts";
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel ch = new NotificationChannel(channelId, "Locat Alerts", NotificationManager.IMPORTANCE_HIGH);
            nm.createNotificationChannel(ch);
        }
        Intent tap = new Intent(this, MainActivity.class);
        tap.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        tap.putExtra("locat_route", route != null && route.startsWith("/") ? route : "/messages");
        PendingIntent pi = PendingIntent.getActivity(this, (int) (System.currentTimeMillis() & 0x7fffffff), tap, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        android.app.Notification.Builder b = Build.VERSION.SDK_INT >= 26
            ? new android.app.Notification.Builder(this, channelId)
            : new android.app.Notification.Builder(this);
        b.setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(title != null ? title : "Locat")
            .setContentText(body != null ? body : "")
            .setAutoCancel(true)
            .setContentIntent(pi);
        nm.notify((int) (System.currentTimeMillis() & 0x7fffffff), b.build());
    }

    private void showMediaCapsuleNotification(String title, String artist, boolean playing) {
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            return;
        }
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (nm == null) return;
        String channelId = "locat_media";
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel ch = new NotificationChannel(channelId, "Locat Media Player", NotificationManager.IMPORTANCE_LOW);
            nm.createNotificationChannel(ch);
        }
        Intent tap = new Intent(this, MainActivity.class);
        tap.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        tap.putExtra("locat_route", "/music");
        PendingIntent pi = PendingIntent.getActivity(this, 707, tap, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        android.app.Notification.Builder b = Build.VERSION.SDK_INT >= 26
            ? new android.app.Notification.Builder(this, channelId)
            : new android.app.Notification.Builder(this);
        Intent toggle = new Intent("app.locat.android.MEDIA_ACTION").setPackage(getPackageName()).putExtra("action", "toggle");
        PendingIntent togglePi = PendingIntent.getBroadcast(this, 708, toggle, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Intent next = new Intent("app.locat.android.MEDIA_ACTION").setPackage(getPackageName()).putExtra("action", "next");
        PendingIntent nextPi = PendingIntent.getBroadcast(this, 709, next, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        b.setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(title != null ? title : "Locat Music")
            .setContentText((playing ? "Playing · " : "Paused · ") + (artist != null ? artist : "Locat"))
            .setOngoing(playing)
            .setContentIntent(pi)
            .addAction(new android.app.Notification.Action.Builder(null, playing ? "Pause" : "Play", togglePi).build())
            .addAction(new android.app.Notification.Action.Builder(null, "Next", nextPi).build());
        nm.notify(707, b.build());
    }

    private static String extractConnectUrl(Intent intent) {
        if (intent == null || intent.getData() == null) return null;
        Uri data = intent.getData();
        if (("locat".equalsIgnoreCase(data.getScheme()) || "locat-preview".equalsIgnoreCase(data.getScheme())) && "connect".equalsIgnoreCase(data.getHost())) {
            return data.getQueryParameter("url");
        }
        return null;
    }

    private static boolean isPrivateLanHost(String rawHost) {
        if (rawHost == null) return false;
        String host = rawHost.toLowerCase(Locale.ROOT).replaceAll("^\\[|\\]$", "");
        if (host.isEmpty()) return false;
        if (host.equals("127.0.0.1") || host.equals("localhost") || host.equals("::1")) return true;
        if (host.endsWith(".local") || host.endsWith(".lan")) return true;
        String[] parts = host.split("\\.");
        if (parts.length != 4) return false;
        try {
            int a = Integer.parseInt(parts[0]);
            int b = Integer.parseInt(parts[1]);
            int c = Integer.parseInt(parts[2]);
            int d = Integer.parseInt(parts[3]);
            if (a < 0 || a > 255 || b < 0 || b > 255 || c < 0 || c > 255 || d < 0 || d > 255) return false;
            if (a == 10) return true;
            if (a == 192 && b == 168) return true;
            if (a == 172 && b >= 16 && b <= 31) return true;
            if (a == 100 && b >= 64 && b <= 127) return true;
            return false;
        } catch (NumberFormatException e) {
            return false;
        }
    }

    private static boolean isAllowedUrl(String url) {
        if (url == null || url.trim().isEmpty()) return false;
        Uri uri = Uri.parse(url.trim());
        String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase(Locale.ROOT) : "";
        String host = uri.getHost();
        if (host == null || host.isEmpty()) return false;
        if ("https".equals(scheme)) return true;
        return "http".equals(scheme) && isPrivateLanHost(host);
    }

    private void cancelLoadTimeout() {
        if (pendingLoadTimeout != null) {
            mainHandler.removeCallbacks(pendingLoadTimeout);
            pendingLoadTimeout = null;
        }
    }

    private void showConnectingPage(String url) {
        if(emergency)return;
        showingInternalPage = true;
        webView.setVisibility(View.GONE);
        internalScroll.setVisibility(View.VISIBLE);
        internalCard.removeAllViews();

        addBadge("LOCAT");
        if(mode.equals("offline")||url.startsWith("Processing local")){
            line(mode.equals("offline")?"Opening device library…":"Processing local backup…",20,primaryText);
            waves();
            return;
        }
        TextView title = new TextView(this);
        title.setText("Connecting to server…");
        title.setTextColor(primaryText);
        title.setTextSize(20);
        title.setTypeface(null, Typeface.BOLD);
        internalCard.addView(title);

        TextView urlBox = new TextView(this);
        urlBox.setText(url);
        urlBox.setTextColor(accentColor);
        urlBox.setTextSize(13);
        urlBox.setTypeface(Typeface.MONOSPACE);
        urlBox.setBackground(roundedBox(surfaceColor, cardBorder, 10));
        urlBox.setPadding(dp(12), dp(10), dp(12), dp(10));
        LinearLayout.LayoutParams ulp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        ulp.topMargin = dp(12);
        ulp.bottomMargin = dp(14);
        internalCard.addView(urlBox, ulp);

        TextView note = new TextView(this);
        note.setText("If you have a VPN enabled, make sure local LAN access is allowed or use your Tailscale HTTPS address.");
        note.setTextColor(secondaryText);
        note.setTextSize(12);
        note.setPadding(0, 0, 0, dp(16));
        internalCard.addView(note);

        Button cancelBtn = makeButton("Choose another server", false);
        cancelBtn.setOnClickListener(v -> {
            cancelLoadTimeout();
            webView.stopLoading();
            startDiscoveryAndRender();
        });
        internalCard.addView(cancelBtn);
    }

    @Override public void onPictureInPictureModeChanged(boolean active,android.content.res.Configuration config){
        super.onPictureInPictureModeChanged(active,config);
        if(webView!=null&&!emergency)webView.evaluateJavascript("document.documentElement.classList.toggle('locat-pip',"+active+")",null);
    }
    @Override protected void onResume(){
        super.onResume();
        PhoneHostService.visible=true;
        getSystemService(android.app.NotificationManager.class).cancel(1890);
    }
    @Override protected void onPause(){
        PhoneHostService.visible=false;
        super.onPause();
    }
    private boolean restoringDb;
    private final ActivityResultLauncher<Intent> backupFile=registerForActivityResult(
        new ActivityResultContracts.StartActivityForResult(),result->{
            if(result.getResultCode()!=RESULT_OK||result.getData()==null||result.getData().getData()==null)return;
            Uri uri=result.getData().getData();
            boolean restore=restoringDb;
            EditText pass=new EditText(this);
            pass.setInputType(android.text.InputType.TYPE_CLASS_TEXT|android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD);
            pass.setHint("Backup password · 12+ characters");
            new AlertDialog.Builder(this).setTitle(restore?"Restore server databases":"Encrypt server databases")
                .setMessage("Includes accounts and server messages up to 64 MiB. Export your message history keys separately in Settings. Keep this password safe.")
                .setView(pass).setNegativeButton("Cancel",null).setPositiveButton(restore?"Restore":"Save",(dialog,which)->{
                    String secret=pass.getText().toString();pass.setText("");
                    if(secret.length()<12||secret.length()>256||PhoneHostService.starting||PhoneHostService.snapshot||PhoneHostService.url!=null){
                        showPickerPage(visibleServers,false,"Stop the server and use a 12–256 character backup password.");return;
                    }
                    PhoneHostService.snapshot=true;
                    showConnectingPage("Processing local backup…");
                    new Thread(()->{
                        String resultText;
                        try{PhoneArchive.run(getApplicationContext(),uri,restore,secret);if(!restore)getSharedPreferences("phone-host",MODE_PRIVATE).edit().putLong("lastBackup",System.currentTimeMillis()).apply();resultText=restore?"Server restored. Sign in again.":"Encrypted backup saved.";}
                        catch(Exception e){resultText="Backup operation failed. Check password, file, storage, server status and the 64 MiB limit.";}
                        finally{PhoneHostService.snapshot=false;}
                        final String message=resultText;
                        mainHandler.post(()->{if(!isDestroyed()&&MainActivity.this.mode.equals("db"))showPickerPage(visibleServers,false,message);});
                    },"phone-backup").start();
                }).show();
        });
    private final ActivityResultLauncher<Intent> backupUnlock=registerForActivityResult(
        new ActivityResultContracts.StartActivityForResult(),result->{
            if(result.getResultCode()!=RESULT_OK)return;
            Intent pick=new Intent(restoringDb?Intent.ACTION_OPEN_DOCUMENT:Intent.ACTION_CREATE_DOCUMENT);
            pick.addCategory(Intent.CATEGORY_OPENABLE);pick.setType(restoringDb?"*/*":"application/octet-stream");
            if(!restoringDb)pick.putExtra(Intent.EXTRA_TITLE,"Locat-"+System.currentTimeMillis()+".locatdb");
            backupFile.launch(pick);
        });
    private void chooseBackup(){
        restoringDb=!new java.io.File(getFilesDir(),"accounts").exists();
        android.app.KeyguardManager km=getSystemService(android.app.KeyguardManager.class);
        Intent check=km.createConfirmDeviceCredentialIntent("Locat server backup","Unlock this phone to continue");
        if(check!=null)backupUnlock.launch(check);
        else showPickerPage(visibleServers,false,"Set up a device screen lock to manage backups.");
    }
    private boolean hasHost(){
        return new java.io.File(getApplicationInfo().nativeLibraryDir,"liblocatnode.so").isFile();
    }

    private void launchHost(String wifi){
        if(PhoneHostService.snapshot)return;
        final int generation=++scanGeneration;
        if(PhoneHostService.url==null&&!PhoneHostService.starting){
            PhoneHostService.failure=null;
            try{startForegroundService(new Intent(this,PhoneHostService.class).putExtra("wifi",wifi));}
            catch(Exception e){showPickerPage(visibleServers,false,"Android could not start the foreground server.");return;}
        }
        showConnectingPage(PhoneHostService.ORIGIN);
        mainHandler.post(new Runnable(){
            int attempts;
            public void run(){
                if(isDestroyed()||isFinishing()||generation!=scanGeneration)return;
                String url=PhoneHostService.url;
                if(url!=null){
                    prefs.edit().putString(KEY_URL,PhoneHostService.ORIGIN).apply();
                    loadServer(url);
                    if(wifi!=null&&PhoneHostService.lan!=null)showPairing();
                }else if(PhoneHostService.failure!=null||++attempts>=150){
                    showPickerPage(visibleServers,false,PhoneHostService.failure!=null?PhoneHostService.failure:"Startup timed out. Check the server notification.");
                }else mainHandler.postDelayed(this,200);
            }
        });
    }
    private void showPairing(){
        String address=PhoneHostService.lan;
        if(address==null)return;
        try{
            int side=Math.min(dp(230),getResources().getDisplayMetrics().widthPixels-dp(64));
            com.google.zxing.common.BitMatrix code=new com.google.zxing.qrcode.QRCodeWriter().encode(address,com.google.zxing.BarcodeFormat.QR_CODE,side,side);
            android.graphics.Bitmap image=android.graphics.Bitmap.createBitmap(side,side,android.graphics.Bitmap.Config.ARGB_8888);
            for(int y=0;y<side;y++)for(int x=0;x<side;x++)image.setPixel(x,y,code.get(x,y)?0xff000000:0xffffffff);
            android.widget.ImageView view=new android.widget.ImageView(this);
            view.setImageBitmap(image);
            new AlertDialog.Builder(this).setTitle("Connect on Wi-Fi").setView(view)
             .setMessage(address+"\nScan from Locat on the other device. Compare this fingerprint before trusting the certificate. Sign-in is required.\n"+PhoneHostService.fingerprint)
             .setPositiveButton("Done",null).show();
        }catch(Exception e){showPickerPage(visibleServers,false,"QR unavailable. Connect to "+address);}
    }
    private void loadServer(String url) {
        if(emergency)return;
        if (!isAllowedUrl(url)) {
            showPickerPage(new ArrayList<>(), false, "Public servers must use HTTPS.");
            return;
        }
        cancelLoadTimeout();
        ++scanGeneration;
        pickingServer = false;
        pendingHostStart = false;
        loadFailed = false;
        animateCard();
        showConnectingPage(url.split("#",2)[0]);
        pendingLoadTimeout = () -> {
            loadFailed = true;
            webView.stopLoading();
            showConnectionError(url.split("#",2)[0], "Timed out waiting for server response (12s).");
        };
        mainHandler.postDelayed(pendingLoadTimeout, 12_000);
        if(mode.equals("client")&&!url.startsWith(PhoneHostService.ORIGIN)){
            Uri target=Uri.parse(url);
            if(target.getUserInfo()==null&&target.getQuery()==null&&target.getFragment()==null&&
               ("".equals(target.getPath())||"/".equals(target.getPath()))){
                String origin=target.getScheme()+"://"+target.getEncodedAuthority();
                java.util.LinkedHashSet<String> history=new java.util.LinkedHashSet<>();
                history.add(origin);
                for(String old:prefs.getString("recent","").split(" "))if(history.size()<8&&isAllowedUrl(old))history.add(old);
                prefs.edit().putString("lastClient",origin).putString("recent",android.text.TextUtils.join(" ",history)).apply();
            }
        }
        webView.loadUrl(url);
    }

    private void startDiscoveryAndRender() {
        mode="client";
        final int generation = ++scanGeneration;
        showPickerPage(new ArrayList<>(), true, null);

        new Thread(() -> {
            Map<String, DiscoveredServer> found = new LinkedHashMap<>();
            WifiManager.MulticastLock lock = null;
            MulticastSocket socket = null;
            try {
                WifiManager wifi = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
                if (wifi != null) {
                    lock = wifi.createMulticastLock("locat_discovery");
                    lock.setReferenceCounted(false);
                    lock.acquire();
                }
                socket = new MulticastSocket(MULTICAST_PORT);
                InetAddress group = InetAddress.getByName(MULTICAST_GROUP);
                socket.joinGroup(group);
                socket.setSoTimeout(400);
                long deadline = System.currentTimeMillis() + 3000;
                byte[] buf = new byte[1024];
                while (generation == scanGeneration && System.currentTimeMillis() < deadline) {
                    try {
                        DatagramPacket pkt = new DatagramPacket(buf, buf.length);
                        socket.receive(pkt);
                        String text = new String(pkt.getData(), pkt.getOffset(), pkt.getLength(), StandardCharsets.UTF_8);
                        JSONObject json = new JSONObject(text);
                        if (!"Locat".equals(json.optString("app"))) continue;
                        if (json.optInt("protocolVersion", 0) != 1) continue;
                        String id = json.optString("serverId", "");
                        int port = json.optInt("port", 0);
                        if (id.isEmpty() || port < 1 || port > 65535) continue;
                        boolean tls = json.optBoolean("tls", false);
                        String name = json.optString("name", "Locat Server").trim();
                        if (name.isEmpty()) name = "Locat Server";
                        String addr = pkt.getAddress() != null ? pkt.getAddress().getHostAddress() : null;
                        if (addr == null || addr.isEmpty()) continue;
                        String url = (tls ? "https://" : "http://") + addr + ":" + port;
                        if (!found.containsKey(id) && isAllowedUrl(url)) {
                            found.put(id, new DiscoveredServer(name, url, tls));
                            List<DiscoveredServer> snapshot = new ArrayList<>(found.values());
                            mainHandler.post(() -> { if (generation == scanGeneration && pickingServer) showPickerPage(snapshot, true, null); });
                        }
                    } catch (SocketTimeoutException ignored) {
                    } catch (Exception ignored) {
                    }
                }
            } catch (Exception ignored) {
            } finally {
                if (socket != null) {
                    try { socket.close(); } catch (Exception ignored) {}
                }
                if (lock != null && lock.isHeld()) {
                    try { lock.release(); } catch (Exception ignored) {}
                }
                List<DiscoveredServer> finalList = new ArrayList<>(found.values());
                mainHandler.post(() -> { if (generation == scanGeneration && pickingServer) showPickerPage(finalList, false, null); });
            }
        }).start();
    }

    private void addBadge(String text) {
        TextView badge = new TextView(this);
        badge.setText(text);
        badge.setTextColor(accentColor);
        badge.setTextSize(11);
        badge.setTypeface(null, Typeface.BOLD);
        badge.setBackground(roundedBox(0x1FF47832, 0x4DF47832, 99));
        badge.setPadding(dp(10), dp(4), dp(10), dp(4));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.bottomMargin = dp(12);
        internalCard.addView(badge, lp);
    }

    private void addServerRow(String title, String url, String tag) {
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.VERTICAL);
        row.setBackground(roundedBox(surfaceColor, cardBorder, 14));
        row.setPadding(dp(14), dp(12), dp(14), dp(12));
        row.setClickable(true);
        row.setFocusable(true);

        TextView top = new TextView(this);
        top.setText(title + "  ·  " + tag);
        top.setTextColor(primaryText);
        top.setTextSize(15);
        top.setTypeface(null, Typeface.BOLD);
        row.addView(top);

        TextView sub = new TextView(this);
        sub.setText(url);
        sub.setTextColor(secondaryText);
        sub.setTextSize(12);
        sub.setTypeface(Typeface.MONOSPACE);
        sub.setPadding(0, dp(4), 0, 0);
        row.addView(sub);

        row.setOnClickListener(v -> {
            if (isAllowedUrl(url)) {
                prefs.edit().putString(KEY_URL, url).apply();
                loadServer(url);
            } else {
                showPickerPage(new ArrayList<>(), false, "Blocked non-HTTPS public address.");
            }
        });

        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.bottomMargin = dp(10);
        internalCard.addView(row, lp);
    }

    private void animateCard() {
        internalCard.animate().cancel();
        if (!android.animation.ValueAnimator.areAnimatorsEnabled()) {
            internalCard.setAlpha(1f);
            internalCard.setTranslationY(0);
            return;
        }
        internalCard.setAlpha(.55f);
        internalCard.setTranslationY(dp(14));
        internalCard.animate().alpha(1f).translationY(0).setDuration(210).start();
    }

    private static final String LOCAL="https://offline.locat.invalid";
    private boolean clearNavigation;
    private volatile java.io.File offlineRoot;

    private WebResourceResponse offlineResource(Uri uri,boolean page){
        try{
            java.io.File root=offlineRoot;
            if(root==null)throw new java.io.IOException();
            String path=page?"index.html":uri.getPath().substring(1);
            java.io.File f=new java.io.File(root,path);
            if(!f.getCanonicalPath().startsWith(root.getCanonicalPath()+"/")||!f.isFile())throw new java.io.IOException();
            String mime=page?"text/html":path.endsWith(".js")?"text/javascript":path.endsWith(".css")?"text/css":path.endsWith(".woff2")?"font/woff2":path.endsWith(".wasm")?"application/wasm":"image/png";
            java.util.Map<String,String> headers=new java.util.HashMap<>();
            headers.put("Cache-Control","no-store");
            headers.put("Content-Security-Policy","default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: http://127.0.0.1:*; media-src 'self' blob: http://127.0.0.1:*; connect-src 'self' blob: http://127.0.0.1:*; font-src 'self' data:; frame-src 'none'");
            return new WebResourceResponse(mime,null,200,"OK",headers,new java.io.FileInputStream(f));
        }catch(Exception ignored){return new WebResourceResponse("text/plain","UTF-8",404,"Offline",java.util.Collections.emptyMap(),new java.io.ByteArrayInputStream(new byte[0]));}
    }
    private void offline(){
        mode="offline";
        final int generation=++scanGeneration;
        showConnectingPage("Opening device library…");
        new Thread(()->{
            try{
                offlineRoot=new java.io.File(PhoneHostService.install(this),"dist");
                mainHandler.post(()->{if(!isDestroyed()&&generation==scanGeneration)loadServer(LOCAL+"/home");});
            }catch(Exception ex){mainHandler.post(()->{if(!isDestroyed()&&generation==scanGeneration)screen("home","Device library unavailable. Check free space.");});}
        },"offline-assets").start();
    }
    private void screen(String next,String notice){
        if(emergency)return;
        ++scanGeneration;
        mode=next;
        pickingServer=false;
        clearNavigation=true;
        webView.stopLoading();
        webView.loadUrl("about:blank");
        showPickerPage(new ArrayList<>(),false,notice);
        internalScroll.scrollTo(0,0);
    }
    private void line(String text,int size,int color){
        TextView label=new TextView(this);label.setText(text);label.setTextColor(color);
        label.setTextSize(size);label.setPadding(0,dp(4),0,dp(12));
        if(size>=18)label.setTypeface(null,Typeface.BOLD);
        internalCard.addView(label);
    }
    private void option(String name,String detail,View.OnClickListener click){
        LinearLayout row=new LinearLayout(this);row.setGravity(Gravity.CENTER_VERTICAL);
        row.setBackground(roundedBox(0xff181719,0x42ed712f,18));row.setPadding(dp(16),dp(16),dp(16),dp(16));
        LinearLayout copy=new LinearLayout(this);copy.setOrientation(LinearLayout.VERTICAL);
        TextView title=new TextView(this);title.setText(name);title.setTypeface(null,Typeface.BOLD);title.setTextSize(19);title.setTextColor(primaryText);
        TextView note=new TextView(this);note.setText(detail);note.setTextSize(13);note.setTextColor(secondaryText);note.setPadding(0,dp(4),0,0);
        copy.addView(title);copy.addView(note);row.addView(copy,new LinearLayout.LayoutParams(0,-2,1));
        TextView arrow=new TextView(this);arrow.setText("↗");arrow.setTextColor(accentColor);arrow.setTextSize(22);row.addView(arrow);
        row.setOnClickListener(click);row.setFocusable(true);
        row.setForeground(new android.graphics.drawable.RippleDrawable(android.content.res.ColorStateList.valueOf(0x40ff7829),null,roundedBox(-1,0,18)));
        LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(-1,-2);lp.bottomMargin=dp(12);internalCard.addView(row,lp);
    }
    private void waves(){
        View art=new View(this){
            final android.graphics.Paint brush=new android.graphics.Paint(1);
            final android.graphics.Path wave=new android.graphics.Path();
            @Override public void onWindowFocusChanged(boolean focused){super.onWindowFocusChanged(focused);if(focused)invalidate();}
            @Override protected void onDraw(android.graphics.Canvas canvas){
                boolean animate=android.animation.ValueAnimator.areAnimatorsEnabled()&&hasWindowFocus();
                double phase=animate?android.os.SystemClock.uptimeMillis()/1650.0:0;
                brush.setStyle(android.graphics.Paint.Style.STROKE);
                brush.setStrokeWidth(dp(1));
                for(int k=0;k<12;k++){
                    brush.setColor(accentColor);brush.setAlpha(42+k*13);wave.reset();
                    for(int j=0;j<=96;j++){
                        double t=j/96.0;
                        float y=(float)(getHeight()*(.48+.17*Math.sin(t*6.28+phase+k*.15)+.10*Math.sin(t*11-phase)+(k-5)*.027));
                        float x=(float)(t*getWidth());if(j==0)wave.moveTo(x,y);else wave.lineTo(x,y);
                    }
                    canvas.drawPath(wave,brush);
                }
                if(animate)postInvalidateDelayed(48);
            }
        };
        internalCard.addView(art,new LinearLayout.LayoutParams(-1,dp(88)));
    }
    private final ActivityResultLauncher<Uri> replicaFolder=registerForActivityResult(
        new ActivityResultContracts.OpenDocumentTree(),tree->{
            if(tree!=null)screen("db",Replica.set(this,tree)?"Destination saved for future snapshots.":"Folder unavailable or backup busy.");
        });
    private final ActivityResultLauncher<Intent> piUnlock=registerForActivityResult(
        new ActivityResultContracts.StartActivityForResult(),r->{
            if(r.getResultCode()!=RESULT_OK)return;
            EditText code=new EditText(this);
            code.setHint("LC1 pairing line");
            code.setInputType(android.text.InputType.TYPE_CLASS_TEXT|android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD);
            code.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
            new AlertDialog.Builder(this).setTitle("Pair private receiver").setView(code)
                .setMessage("Paste the full pairing line from your own Pi. Pairing sends a new encrypted backup when hosting and every scheduled copy after that.")
                .setNegativeButton("Cancel",null).setPositiveButton("Pair and send",(dialog,which)->{
                    try{AutoBackup.pair(this,code.getText().toString().trim());screen("db","Receiver saved. Check the transfer status below.");}
                    catch(Exception e){screen("db","Check your pairing line and wait for active backups to finish.");}
                    finally{code.setText("");}
                }).show();
        });

    private final ActivityResultLauncher<Intent> replicaUnlock=registerForActivityResult(
        new ActivityResultContracts.StartActivityForResult(),r->{
            if(r.getResultCode()==RESULT_OK)replicaFolder.launch(null);
        });

    private final ActivityResultLauncher<Intent> setupPlan=registerForActivityResult(
        new ActivityResultContracts.StartActivityForResult(),r->{
            if(r.getResultCode()!=RESULT_OK)return;
            LinearLayout panel=new LinearLayout(this);panel.setOrientation(LinearLayout.VERTICAL);
            panel.setPadding(dp(20),dp(8),dp(20),dp(8));
            EditText first=new EditText(this),second=new EditText(this);
            for(EditText field:new EditText[]{first,second}){
                field.setInputType(129);field.setHint(field==first?"Backup password · 12+ characters":"Repeat password");panel.addView(field);
            }
            android.widget.Spinner every=new android.widget.Spinner(this),keep=new android.widget.Spinner(this);
            every.setAdapter(new android.widget.ArrayAdapter<String>(this,android.R.layout.simple_spinner_dropdown_item,new String[]{"Every day","Every 6 hours","Every week"}));
            keep.setAdapter(new android.widget.ArrayAdapter<String>(this,android.R.layout.simple_spinner_dropdown_item,new String[]{"Keep last 7","Keep last 3","Keep last 14","Keep last 30"}));
            panel.addView(every);panel.addView(keep);
            new AlertDialog.Builder(this).setTitle("Automatic backups").setView(panel)
                .setMessage("Runs while hosting. Keep the password for restore. This phone stores a Keystore-protected copy. Older automatic copies beyond your limit are removed after a successful save.")
                .setNegativeButton("Cancel",null).setPositiveButton("Enable",(d,i)->{
                    try{
                        String pass=first.getText().toString();
                        if(!pass.equals(second.getText().toString()))throw new IllegalArgumentException();
                        AutoBackup.configure(this,pass,new int[]{24,6,168}[every.getSelectedItemPosition()],new int[]{7,3,14,30}[keep.getSelectedItemPosition()]);
                        screen("db","Schedule saved.");
                    }catch(Exception e){screen("db","Check both passwords (12–256 characters), device security and backup status.");}
                    finally{first.setText("");second.setText("");}
                }).show();
        });
    private java.io.File selectedCopy;
    private final ActivityResultLauncher<Intent> saveCopy=registerForActivityResult(
        new ActivityResultContracts.StartActivityForResult(),r->{
            java.io.File file=selectedCopy;selectedCopy=null;
            if(file==null||r.getResultCode()!=RESULT_OK||r.getData()==null||r.getData().getData()==null)return;
            Uri target=r.getData().getData();
            new Thread(()->{
                boolean ok=false;
                try(java.io.InputStream in=new java.io.FileInputStream(file);java.io.OutputStream out=getContentResolver().openOutputStream(target,"wt")){
                    byte[] buf=new byte[65536];int n;while((n=in.read(buf))!=-1)out.write(buf,0,n);out.flush();ok=true;
                }catch(Exception ignored){ok=false;}
                final boolean success=ok;
                mainHandler.post(()->{if(!isDestroyed()&&mode.equals("db"))screen("db",success?"Encrypted copy exported.":"Could not export this copy.");});
            }).start();
        });
    private void schedulePanel(){
        android.content.SharedPreferences plan=AutoBackup.prefs(this);
        boolean enabled=plan.contains("secret");
        line("Automatic backups",18,primaryText);
        line(enabled?"Every "+plan.getInt("hours",24)+" h  ·  Keep "+plan.getInt("keep",7)+"  ·  While hosting":"Off  ·  Copies stay in app storage",13,secondaryText);
        if(AutoBackup.working)line("Processing encrypted backup…",13,accentColor);
        else if(enabled&&plan.getBoolean("failed",false))line("Backup failed. Check available space, password settings and 64 MiB limit. Retrying while hosting.",13,errorText);
        else if(enabled)line(plan.getLong("next",0)<=System.currentTimeMillis()?"Due on next server check":"Next due  ·  "+java.text.DateFormat.getDateTimeInstance().format(new java.util.Date(plan.getLong("next",0))),13,secondaryText);
        Button configure=makeButton(enabled?"Change schedule":"Set up schedule",false);
        configure.setEnabled(!AutoBackup.working);
        configure.setOnClickListener(v->{
            Intent check=getSystemService(android.app.KeyguardManager.class).createConfirmDeviceCredentialIntent("Unlock backup settings",null);
            if(check!=null)setupPlan.launch(check);else screen("db","Set a device lock first.");
        });internalCard.addView(configure);
        if(enabled){
            Button off=makeButton("Disable automatic backups",false);
            off.setOnClickListener(v->{AutoBackup.disable(this);screen("db",null);});internalCard.addView(off);
        }
        line("Private Pi receiver",17,primaryText);
        if(!enabled)line("Set up automatic backups first.",13,secondaryText);
        else if(plan.contains("pi")){
            long received=plan.getLong("piTime",0);
            line(received>0?"Last verified upload · "+java.text.DateFormat.getDateTimeInstance().format(new java.util.Date(received)):"No confirmed upload yet",13,secondaryText);
            if(plan.getBoolean("piError",false))line("Upload failed. Check the network, certificate and Pi storage. Local backup is separate.",13,accentColor);
            if(plan.contains("piFile")&&!AutoBackup.working){
                long retryAt=plan.getLong("piNext",0);
                line(retryAt<=System.currentTimeMillis()?"Upload pending while hosting":"Next retry while hosting · "+java.text.DateFormat.getDateTimeInstance().format(new java.util.Date(retryAt)),13,secondaryText);
                Button retry=makeButton("Retry saved upload",false);
                retry.setEnabled(PhoneHostService.url!=null);
                retry.setOnClickListener(v->{plan.edit().putLong("piNext",0).apply();AutoBackup.tick(getApplicationContext());screen("db","Retry requested");});
                internalCard.addView(retry);
            }
            Button send=makeButton("Send fresh backup",false);
            send.setEnabled(!AutoBackup.working&&PhoneHostService.url!=null);
            send.setOnClickListener(v->{plan.edit().putLong("next",0).apply();AutoBackup.tick(getApplicationContext());screen("db","New snapshot requested");});
            internalCard.addView(send);
            Button forget=makeButton("Disconnect Pi",false);
            forget.setOnClickListener(v->{AutoBackup.disconnect(this);screen("db","Future uploads disabled. An active transfer may finish.");});
            internalCard.addView(forget);
        }else{
            Button pair=makeButton("Pair Raspberry Pi",false);
            pair.setEnabled(!AutoBackup.working);
            pair.setOnClickListener(v->{
                Intent check=getSystemService(android.app.KeyguardManager.class).createConfirmDeviceCredentialIntent("Pair private receiver",null);
                if(check!=null)piUnlock.launch(check);else screen("db","Set a device lock first.");
            });internalCard.addView(pair);
        }
        line("Encrypted second copy",17,primaryText);
        line("Choose a trusted folder or mounted home share. Copies follow the schedule. Manage destination storage separately.",13,secondaryText);
        if(plan.contains("tree")){
            long copied=plan.getLong("copied",0);
            line(plan.getBoolean("copyError",false)?"Copy failed. Check access and ignore .partial files.":copied==0?"Waiting for next snapshot":"Verified copy · "+java.text.DateFormat.getDateTimeInstance().format(new java.util.Date(copied)),13,accentColor);
            Button disconnect=makeButton("Disconnect folder",false);
            disconnect.setOnClickListener(v->screen("db",Replica.set(this,null)?"Folder disconnected":"Backup busy"));
            internalCard.addView(disconnect);
        }else if(enabled){
            Button pick=makeButton("Choose copy folder",false);
            pick.setOnClickListener(v->{
                Intent check=getSystemService(android.app.KeyguardManager.class).createConfirmDeviceCredentialIntent("Choose backup destination",null);
                if(check!=null)replicaUnlock.launch(check);else screen("db","Set a device lock first.");
            });internalCard.addView(pick);
        }
        java.io.File[] files=AutoBackup.files(this);
        if(files.length>0){
            line("Export before uninstalling. Removing the app deletes internal copies.",13,secondaryText);
            Button export=makeButton("Export a snapshot  ·  "+files.length,false);
            export.setOnClickListener(v->{
                String[] names=new String[files.length];
                for(int i=0;i<names.length;i++)names[i]=java.text.DateFormat.getDateTimeInstance().format(new java.util.Date(files[i].lastModified()))+"  ·  "+android.text.format.Formatter.formatFileSize(this,files[i].length());
                new AlertDialog.Builder(this).setTitle("Encrypted copies").setItems(names,(d,i)->{
                    selectedCopy=files[i];saveCopy.launch(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("application/octet-stream").putExtra(Intent.EXTRA_TITLE,"Locat-"+selectedCopy.lastModified()+".locatdb"));
                }).show();
            });internalCard.addView(export);
        }
        Button clean=makeButton("Clean old app versions",false);
        clean.setOnClickListener(v->{clean.setEnabled(false);new Thread(()->{
            int n;try{n=AutoBackup.cleanup(this);}catch(Exception e){n=-1;}
            final int count=n;mainHandler.post(()->{if(!isDestroyed()&&mode.equals("db"))screen("db",count<0?"Cleanup incomplete.":"Old bundles removed · "+count);});
        }).start();});internalCard.addView(clean);
    }
    private void dashboard(){
        TextView stats=new TextView(this);stats.setTextColor(primaryText);stats.setTextSize(14);
        stats.setBackground(roundedBox(surfaceColor,cardBorder,14));stats.setPadding(dp(14),dp(14),dp(14),dp(14));internalCard.addView(stats);
        stats.post(new Runnable(){public void run(){
            if(isDestroyed()||!stats.isAttachedToWindow())return;
            String value=PhoneHostService.metrics;
            stats.setText(value.isEmpty()?"Waiting for server metrics…":value);
            stats.postDelayed(this,2000);
        }});
    }
    private long lastDown=-1000;
    private boolean emergency;
    private final ActivityResultLauncher<Intent> privacyUnlock=registerForActivityResult(
        new ActivityResultContracts.StartActivityForResult(),r->{
            if(r.getResultCode()==RESULT_OK&&emergency){
                emergency=false;prefs.edit().remove("panic").commit();screen("home",null);
            }
        });
    private void privacy(){
        mode="locked";
        emergency=true;prefs.edit().putBoolean("panic",true).commit();
        ++scanGeneration;cancelLoadTimeout();pickingServer=true;showingInternalPage=true;
        webView.setVisibility(View.GONE);webView.stopLoading();webView.loadUrl("about:blank");
        internalScroll.setVisibility(View.VISIBLE);internalCard.removeAllViews();
        line("Locat locked",24,primaryText);
        Button unlock=makeButton("Unlock with device",true);
        unlock.setOnClickListener(v->{
            Intent check=getSystemService(android.app.KeyguardManager.class).createConfirmDeviceCredentialIntent("Unlock Locat",null);
            if(check!=null)privacyUnlock.launch(check);else startActivity(new Intent(android.provider.Settings.ACTION_SECURITY_SETTINGS));
        });internalCard.addView(unlock);
    }
    @Override public boolean dispatchKeyEvent(android.view.KeyEvent event){
        if(event.getKeyCode()==android.view.KeyEvent.KEYCODE_VOLUME_DOWN&&event.getAction()==0&&event.getRepeatCount()==0&&prefs!=null){
            if(event.getEventTime()-lastDown<450){privacy();return true;}
            lastDown=event.getEventTime();
        }
        return super.dispatchKeyEvent(event);
    }

    private void database(){
        java.io.File dir=new java.io.File(getFilesDir(),"accounts");
        line("Server storage",22,primaryText);
        for(String name:new String[]{"locat.sqlite","matrix-local.sqlite"}){
            long size=new java.io.File(dir,name).length()+new java.io.File(dir,name+"-wal").length();
            line((name.startsWith("matrix")?"Messaging":"Locat")+"   ·   "+android.text.format.Formatter.formatFileSize(this,size),15,primaryText);
        }
        line(android.text.format.Formatter.formatFileSize(this,getFilesDir().getUsableSpace())+" available on phone",13,secondaryText);
        long last=getSharedPreferences("phone-host",MODE_PRIVATE).getLong("lastBackup",0);
        line(last==0?"No backup saved from this installation":"Last export  ·  "+java.text.DateFormat.getDateTimeInstance().format(new java.util.Date(last)),13,secondaryText);
        schedulePanel();
        boolean exists=dir.exists();
        boolean busy=AutoBackup.working||PhoneHostService.starting||PhoneHostService.url!=null||PhoneHostService.snapshot;
        if(busy)line("Stop the server before database checks or backup.",14,accentColor);
        if(exists&&!busy){
            Button check=makeButton("Check database integrity",false);
            check.setOnClickListener(v->{
                if(PhoneHostService.snapshot||PhoneHostService.starting||PhoneHostService.url!=null)return;
                PhoneHostService.snapshot=true;check.setEnabled(false);
                new Thread(()->{
                    boolean ok=PhoneArchive.verify(getApplicationContext());
                    PhoneHostService.snapshot=false;
                    mainHandler.post(()->{if(!isDestroyed()&&mode.equals("db"))screen("db",ok?"SQLite integrity checks passed.":"Check failed or unavailable. Keep your existing backup.");});
                },"database-check").start();
            });internalCard.addView(check);
        }
        Button backup=makeButton(exists?"Save encrypted backup":"Restore encrypted backup",true);
        backup.setEnabled(!busy);backup.setAlpha(busy?.4f:1f);backup.setOnClickListener(v->chooseBackup());internalCard.addView(backup);
        line("Encrypted .locatdb  ·  64 MiB limit. Restore into an empty server only. Export chat history keys separately in Settings.",13,secondaryText);
    }

    private Button makeButton(String label, boolean primary) {
        Button btn = new Button(this);
        btn.setText(label);
        btn.setAllCaps(false);
        btn.setTextSize(14);
        btn.setTypeface(null, Typeface.BOLD);
        btn.setTextColor(primary ? surfaceColor : primaryText);
        btn.setBackground(roundedBox(primary ? accentColor : surfaceColor, primary ? 0 : cardBorder, 12));
        btn.setPadding(dp(14), dp(12), dp(14), dp(12));
        LinearLayout.LayoutParams spacing=new LinearLayout.LayoutParams(-1,-2);
        spacing.bottomMargin=dp(9);btn.setLayoutParams(spacing);
        return btn;
    }

    private void showPickerPage(List<DiscoveredServer> servers, boolean isScanning, String notice) {
        if(emergency)return;
        cancelLoadTimeout();
        boolean entering = !pickingServer;
        pickingServer = true;
        visibleServers = servers;
        discoveryActive = isScanning;
        if (entering) animateCard();
        showingInternalPage = true;
        webView.setVisibility(View.GONE);
        internalScroll.setVisibility(View.VISIBLE);
        internalCard.removeAllViews();

        boolean home=mode.equals("home"),client=mode.equals("client");
        if(!home){
            Button back=makeButton(mode.equals("db")?"‹   Server":"‹   All modes",false);
            back.setOnClickListener(v->screen(mode.equals("db")?"server":"home",null));
            internalCard.addView(back);
        }
        addBadge(home?"ON DEVICE    /    1.1.0":"LOCAT    /    "+mode.toUpperCase(Locale.ROOT));
        if (notice != null && !notice.isEmpty()) {
            TextView err = new TextView(this);
            err.setText(notice);
            err.setTextColor(primaryText);
            err.setTextSize(12);
            err.setBackground(roundedBox(0x1FF47832, 0x40F47832, 10));
            err.setPadding(dp(12), dp(10), dp(12), dp(10));
            LinearLayout.LayoutParams elp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            elp.bottomMargin = dp(12);
            internalCard.addView(err, elp);
        }

        if(home){
            line("Locat",36,primaryText);
            waves();
            line("Double-press volume down to lock Locat",12,secondaryText);
            option("Server",PhoneHostService.url!=null?"Running  ·  Manage server":"Host on this phone",v->screen("server",null));
            option("Client","Join another server",v->{mode="client";startDiscoveryAndRender();});
            option("Offline","Browse media on this device",v->offline());
            return;
        }
        if(mode.equals("db")){database();return;}
        if(client){
        line("Client",24,primaryText);
        String savedAddress = prefs.getString("lastClient",prefs.getString(KEY_URL, ""));
        if (!PhoneHostService.ORIGIN.equals(savedAddress)&&isAllowedUrl(savedAddress)) addServerRow("Last server", savedAddress, "Saved");
        String recent=prefs.getString("recent","");
        for(String old:recent.split(" "))if(!old.equals(savedAddress)&&isAllowedUrl(old))addServerRow("Recent server",old,"Client");
        if(!recent.isEmpty()){
            Button clear=makeButton("Clear recent addresses",false);
            clear.setOnClickListener(v->{prefs.edit().remove("recent").putString("lastClient","").apply();screen("client",null);});
            internalCard.addView(clear);
        }
        for (DiscoveredServer s : servers) {
            if (s.url.equals(savedAddress)) continue;
            addServerRow(s.name, s.url, s.tls ? "HTTPS" : "Home Wi-Fi");
        }

        if (servers.isEmpty()) {
            TextView empty = new TextView(this);
            empty.setText(isScanning
                ? "Scanning your Wi-Fi for Locat servers…"
                : "No additional LAN servers detected. On your PC, enable \"Allow home Wi-Fi devices (LAN)\" in the Locat Server tray, or enter the address manually.");
            empty.setTextColor(secondaryText);
            empty.setTextSize(13);
            empty.setBackground(roundedBox(surfaceColor, cardBorder, 14));
            empty.setPadding(dp(14), dp(14), dp(14), dp(14));
            LinearLayout.LayoutParams elp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            elp.bottomMargin = dp(14);
            internalCard.addView(empty, elp);
        }

        }else{
        TextView serverHelp = new TextView(this);
        serverHelp.setText("Server");
        serverHelp.setTypeface(null, Typeface.BOLD);
        serverHelp.setTextColor(primaryText);
        serverHelp.setTextSize(16);
        internalCard.addView(serverHelp);
        TextView instructions = new TextView(this);
        boolean embedded=hasHost(), running=PhoneHostService.url!=null;
        instructions.setText(embedded ? (running ? "Running · "+(PhoneHostService.lan==null?"This phone only":PhoneHostService.lan)
            : "Stopped  ·  Choose who can connect.")
            : "Start Locat in Termux first. Keep Termux running.");
        instructions.setTextColor(secondaryText);
        instructions.setPadding(0, dp(6), 0, dp(10));
        internalCard.addView(instructions);
        if(running)dashboard();
        if(embedded){
            TextView details=new TextView(this);
            java.io.File data=new java.io.File(getFilesDir(),"accounts");
            long bytes=0;
            java.io.File[] dbs=data.listFiles();
            if(dbs!=null)for(java.io.File db:dbs)bytes+=db.length();
            details.setTextColor(secondaryText);
            details.setText("Database · "+android.text.format.Formatter.formatFileSize(this,bytes)
                +"   Free · "+android.text.format.Formatter.formatFileSize(this,getFilesDir().getUsableSpace())
                +(running?"\nActive sessions in last 90 seconds · "+PhoneHostService.recent:""));
            internalCard.addView(details);
            android.widget.CheckBox battery=new android.widget.CheckBox(this);
            battery.setText("Stop at 20% battery when unplugged");
            battery.setTextColor(primaryText);
            android.content.SharedPreferences settings=getSharedPreferences("phone-host",MODE_PRIVATE);
            battery.setChecked(settings.getBoolean("battery",false));
            battery.setOnCheckedChangeListener((button,checked)->settings.edit().putBoolean("battery",checked).apply());
            internalCard.addView(battery);
            Button startCore=makeButton(running?"Open phone server":"Start on this phone",true);
            startCore.setOnClickListener(v->launchHost(null));
            internalCard.addView(startCore);
            if(running){
                if(PhoneHostService.lan!=null){
                    Button pair=makeButton("Show connection QR",false);
                    pair.setOnClickListener(v->showPairing());
                    internalCard.addView(pair);
                }
                Button stop=makeButton("Stop phone server",false);
                stop.setOnClickListener(v->{
                    prefs.edit().remove(KEY_URL).apply();
                    stopService(new Intent(this,PhoneHostService.class));
                    mainHandler.postDelayed(()->{if(!isDestroyed()&&pickingServer&&mode.equals("server"))screen("server",null);},400);
                });
                internalCard.addView(stop);
            }else{
                Button share=makeButton("Start with private Wi-Fi",false);
                share.setOnClickListener(v->{
                    android.net.ConnectivityManager cm=getSystemService(android.net.ConnectivityManager.class);
                    android.net.Network net=cm.getActiveNetwork();
                    android.net.NetworkCapabilities cap=cm.getNetworkCapabilities(net);
                    android.net.LinkProperties links=cm.getLinkProperties(net);
                    if(cap!=null&&cap.hasTransport(android.net.NetworkCapabilities.TRANSPORT_WIFI)&&links!=null){
                        for(android.net.LinkAddress addr:links.getLinkAddresses()){
                            String ip=addr.getAddress().getHostAddress();
                            if(ip!=null&&ip.startsWith("192.168.")){launchHost(ip);return;}
                        }
                    }
                    showPickerPage(visibleServers,false,"Join a private 192.168.x.x Wi-Fi network first.");
                });
                internalCard.addView(share);
            }
            option("Database","Storage, integrity and encrypted backups",v->screen("db",null));
        }
        }
        if(client){
        Button openFull = makeButton("Open existing Termux server",false);
        openFull.setOnClickListener(v -> {
            String local = "http://127.0.0.1:18787";
            prefs.edit().putString(KEY_URL, local).apply();
            loadServer(local);
        });
        internalCard.addView(openFull);
        TextView other = new TextView(this);
        other.setText("Connect to another server");
        other.setTextColor(primaryText);
        other.setTypeface(null, Typeface.BOLD);
        other.setPadding(0, dp(20), 0, dp(10));
        internalCard.addView(other);
        LinearLayout actions = new LinearLayout(this);
        Button scanBtn = makeButton(isScanning ? "Scanning…" : "Scan Wi-Fi", false);
        scanBtn.setEnabled(!isScanning);
        scanBtn.setOnClickListener(v -> startDiscoveryAndRender());
        Button qrBtn = makeButton("Scan QR", false);
        qrBtn.setOnClickListener(v -> launchQrScanner());
        Button manualBtn = makeButton("Enter address", true);
        manualBtn.setOnClickListener(v -> promptServerUrl(prefs.getString("lastClient","")));
        actions.setOrientation(LinearLayout.VERTICAL);
        for (Button button : new Button[]{manualBtn, qrBtn, scanBtn}) {
            LinearLayout.LayoutParams row = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            row.bottomMargin = dp(8);
            actions.addView(button, row);
        }
        internalCard.addView(actions);
        }
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            Button notifications = makeButton("Allow Locat notifications", false);
            notifications.setOnClickListener(v -> {
                if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) {
                    v.setVisibility(View.GONE);
                } else {
                    requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 85);
                }
            });
            internalCard.addView(notifications);
        }

        if(client)return;
        LinearLayout hostBox = new LinearLayout(this);
        hostBox.setOrientation(LinearLayout.VERTICAL);
        hostBox.setBackground(roundedBox(surfaceColor, cardBorder, 14));
        hostBox.setPadding(dp(14), dp(14), dp(14), dp(14));
        LinearLayout.LayoutParams hlp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        hlp.topMargin = dp(16);

        TextView hostTitle = new TextView(this);
        hostTitle.setText("Media & file sharing only");
        hostTitle.setTextColor(primaryText);
        hostTitle.setTextSize(15);
        hostTitle.setTypeface(null, Typeface.BOLD);
        hostBox.addView(hostTitle);

        TextView hostSub = new TextView(this);
        hostSub.setText(LocatServerService.running
            ? ("Running at " + LocatServerService.activeUrl + "\nPIN: " + LocatServerService.activePin)
            : "Host your phone's photos, videos, music, and shared files over Wi-Fi for PC or other devices.");
        hostSub.setTextColor(LocatServerService.running ? accentColor : secondaryText);
        hostSub.setTextSize(12);
        hostSub.setPadding(0, dp(4), 0, dp(10));
        hostBox.addView(hostSub);

        LinearLayout hostActions = new LinearLayout(this);
        hostActions.setOrientation(LinearLayout.HORIZONTAL);
        Button toggleHostBtn = makeButton(LocatServerService.running ? "Stop sharing" : "Share over Wi-Fi", !LocatServerService.running);
        toggleHostBtn.setOnClickListener(v -> {
            if (LocatServerService.running) {
                Intent stop = new Intent(this, LocatServerService.class);
                stop.setAction(LocatServerService.ACTION_STOP);
                startService(stop);
                refreshHostStatus();
            } else {
                if (!hasMediaReadPermission()) {
                    pendingHostStart = true;
                    requestMediaReadPermission();
                    return;
                }
                startPhoneHost();
            }
        });
        hostActions.addView(toggleHostBtn, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        if (LocatServerService.running && !LocatServerService.activeUrl.isEmpty()) {
            Button openHostBtn = makeButton("Gallery", true);
            openHostBtn.setOnClickListener(v -> loadServer(LocatServerService.activeUrl));
            LinearLayout.LayoutParams olp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            olp.leftMargin = dp(8);
            hostActions.addView(openHostBtn, olp);
        }
        hostBox.addView(hostActions);
        internalCard.addView(hostBox, hlp);
    }

    private void refreshHostStatus() {
        mainHandler.postDelayed(() -> {
            if (pickingServer && !isFinishing() && !isDestroyed()) showPickerPage(visibleServers, discoveryActive, null);
        }, 400);
    }

    private void startPhoneHost() {
        if (!pickingServer || LocatServerService.running || !hasMediaReadPermission()) return;
        Intent start = new Intent(this, LocatServerService.class);
        start.setAction(LocatServerService.ACTION_START);
        startForegroundService(start);
        refreshHostStatus();
    }

    private void showConnectionError(String url, String reason) {
        if(emergency)return;
        if(url!=null&&url.contains("#host=")){showConnectionError(PhoneHostService.ORIGIN,reason);return;}
        showingInternalPage = true;
        webView.setVisibility(View.GONE);
        internalScroll.setVisibility(View.VISIBLE);
        internalCard.removeAllViews();

        addBadge("LOCAT");

        TextView title = new TextView(this);
        title.setText("Can't reach server");
        title.setTextColor(primaryText);
        title.setTextSize(22);
        title.setTypeface(null, Typeface.BOLD);
        internalCard.addView(title);

        TextView urlBox = new TextView(this);
        urlBox.setText(url);
        urlBox.setTextColor(accentColor);
        urlBox.setTextSize(13);
        urlBox.setTypeface(Typeface.MONOSPACE);
        urlBox.setBackground(roundedBox(surfaceColor, cardBorder, 10));
        urlBox.setPadding(dp(12), dp(10), dp(12), dp(10));
        LinearLayout.LayoutParams ulp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        ulp.topMargin = dp(12);
        ulp.bottomMargin = dp(10);
        internalCard.addView(urlBox, ulp);

        TextView err = new TextView(this);
        err.setText(reason);
        err.setTextColor(errorText);
        err.setTextSize(12);
        err.setTypeface(Typeface.MONOSPACE);
        err.setPadding(0, 0, 0, dp(10));
        internalCard.addView(err);

        String hint = url.startsWith("http://127.0.0.1:18787")
            ? "Open Termux and run locat-start. Leave it running, then tap Retry. Wi-Fi sharing only opens the gallery."
            : reason.contains("ERR_CONNECTION_REFUSED")
            ? "Nothing is listening on that address yet. Start Locat on your PC or Pi and enable \"Allow home Wi-Fi devices (LAN)\"."
            : "Check that your phone is on the same Wi-Fi or Tailscale network as your Locat server.";
        TextView hintView = new TextView(this);
        hintView.setText(hint);
        hintView.setTextColor(secondaryText);
        hintView.setTextSize(13);
        hintView.setPadding(0, 0, 0, dp(18));
        internalCard.addView(hintView);

        LinearLayout actions = new LinearLayout(this);
        actions.setOrientation(LinearLayout.HORIZONTAL);
        Button retryBtn = makeButton("Retry", true);
        retryBtn.setOnClickListener(v -> {
            String saved = prefs.getString(KEY_URL, "");
            if (!saved.isEmpty()) loadServer(saved);
            else startDiscoveryAndRender();
        });
        Button findBtn = makeButton("Switch server", false);
        findBtn.setOnClickListener(v -> startDiscoveryAndRender());
        LinearLayout.LayoutParams b1 = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        b1.rightMargin = dp(8);
        LinearLayout.LayoutParams b2 = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        actions.addView(retryBtn, b1);
        actions.addView(findBtn, b2);
        internalCard.addView(actions);
        Button edit = makeButton("Edit server address", false);
        edit.setOnClickListener(v -> promptServerUrl(prefs.getString(KEY_URL, "")));
        internalCard.addView(edit);

    }

    private void promptServerUrl(String current) {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        int pad = dp(20);
        box.setPadding(pad, pad / 2, pad, 0);

        final EditText input = new EditText(this);
        input.setHint("https://your-server.example");
        input.setInputType(android.text.InputType.TYPE_CLASS_TEXT | android.text.InputType.TYPE_TEXT_VARIATION_URI);
        input.setText(current == null ? "" : current);
        input.setSelectAllOnFocus(true);
        input.setSingleLine(true);
        box.addView(input);

        TextView note = new TextView(this);
        note.setText("Use the HTTPS address of your Locat server. Away from home, connect your VPN first if your server is private. For a local HTTP server, include http:// and its port.");
        note.setTextSize(12);
        note.setPadding(0, pad / 2, 0, 0);
        box.addView(note);

        AlertDialog dialog = new AlertDialog.Builder(this)
            .setTitle("Enter Locat server address")
            .setView(box)
            .setPositiveButton("Connect", null)
            .setNegativeButton("Cancel", null)
            .show();
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            String url;
            try {
                url = ServerAddress.normalize(input.getText().toString());
            } catch (IllegalArgumentException invalid) {
                input.setError("Enter a server address and optional port, without an account or page path.");
                return;
            }
            if (!isAllowedUrl(url)) {
                input.setError("Public servers must use HTTPS.");
                return;
            }
            dialog.dismiss();
            prefs.edit().putString(KEY_URL, url).apply();
            loadServer(url);
        });
    }

    private boolean isBiometricOrCredentialAvailable() {
        KeyguardManager km = (KeyguardManager) getSystemService(KEYGUARD_SERVICE);
        if (Build.VERSION.SDK_INT >= 30) {
            BiometricManager bm = (BiometricManager) getSystemService(BIOMETRIC_SERVICE);
            if (bm != null) {
                int res = bm.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_WEAK | BiometricManager.Authenticators.DEVICE_CREDENTIAL);
                if (res == BiometricManager.BIOMETRIC_SUCCESS) return true;
            }
        }
        return km != null && km.isDeviceSecure();
    }

    private void runBiometricPrompt(String requestId, String reason) {
        String subtitle = (reason != null && !reason.isEmpty()) ? reason : "Verify your identity to access Locat";
        if (Build.VERSION.SDK_INT >= 28) {
            try {
                BiometricPrompt.Builder builder = new BiometricPrompt.Builder(this)
                    .setTitle("Unlock Locat")
                    .setSubtitle(subtitle);
                if (Build.VERSION.SDK_INT >= 30) {
                    builder.setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_WEAK | BiometricManager.Authenticators.DEVICE_CREDENTIAL);
                } else if (Build.VERSION.SDK_INT == 29) {
                    builder.setDeviceCredentialAllowed(true);
                } else {
                    builder.setNegativeButton("Cancel", getMainExecutor(), (d, w) -> dispatchBiometricResult(requestId, false, "Authentication cancelled"));
                }
                BiometricPrompt prompt = builder.build();
                CancellationSignal cancel = new CancellationSignal();
                prompt.authenticate(cancel, getMainExecutor(), new BiometricPrompt.AuthenticationCallback() {
                    @Override
                    public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                        dispatchBiometricResult(requestId, true, "");
                    }

                    @Override
                    public void onAuthenticationError(int errorCode, CharSequence errString) {
                        dispatchBiometricResult(requestId, false, errString != null ? errString.toString() : "Authentication failed");
                    }

                    @Override
                    public void onAuthenticationFailed() {
                        // BiometricPrompt stays open for retry
                    }
                });
                return;
            } catch (Exception ignored) {}
        }
        KeyguardManager km = (KeyguardManager) getSystemService(KEYGUARD_SERVICE);
        if (km != null && km.isDeviceSecure()) {
            Intent intent = km.createConfirmDeviceCredentialIntent("Unlock Locat", subtitle);
            if (intent != null) {
                pendingBiometricRequestId = requestId;
                keyguardLauncher.launch(intent);
                return;
            }
        }
        dispatchBiometricResult(requestId, false, "Device lock is not configured");
    }

    private void dispatchBiometricResult(String requestId, boolean ok, String error) {
        if (webView == null) return;
        String js = "window.__locatBiometricResult && window.__locatBiometricResult("
            + org.json.JSONObject.quote(requestId != null ? requestId : "") + ","
            + (ok ? "true" : "false") + ","
            + org.json.JSONObject.quote(error != null ? error : "") + ");";
        mainHandler.post(() -> webView.evaluateJavascript(js, null));
    }

    private boolean hasMediaReadPermission() {
        if (Build.VERSION.SDK_INT >= 33) {
            return checkSelfPermission(Manifest.permission.READ_MEDIA_IMAGES) == PackageManager.PERMISSION_GRANTED
                || checkSelfPermission(Manifest.permission.READ_MEDIA_VIDEO) == PackageManager.PERMISSION_GRANTED
                || checkSelfPermission(Manifest.permission.READ_MEDIA_AUDIO) == PackageManager.PERMISSION_GRANTED;
        }
        return checkSelfPermission(Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED;
    }

    private void requestMediaReadPermission() {
        if (Build.VERSION.SDK_INT >= 33) {
            requestPermissions(new String[]{
                Manifest.permission.READ_MEDIA_IMAGES,
                Manifest.permission.READ_MEDIA_VIDEO,
                Manifest.permission.READ_MEDIA_AUDIO
            }, REQ_MEDIA_PERM);
        } else {
            requestPermissions(new String[]{Manifest.permission.READ_EXTERNAL_STORAGE}, REQ_MEDIA_PERM);
        }
    }

    private void dispatchMediaPermResult(boolean granted) {
        if (webView == null) return;
        String js = "window.__locatMediaPermResult && window.__locatMediaPermResult(" + (granted ? "true" : "false") + ");";
        mainHandler.post(() -> webView.evaluateJavascript(js, null));
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == 85 && pickingServer) {
            boolean allowed = grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            showPickerPage(visibleServers, discoveryActive, allowed ? null : "Notifications are off. You can enable them in Android Settings.");
        }
        if (requestCode == REQ_MEDIA_PERM) {
            if (pendingHostStart) {
                pendingHostStart = false;
                if (hasMediaReadPermission()) startPhoneHost();
                else if (pickingServer) showPickerPage(visibleServers, discoveryActive, "Phone server stayed off. Allow access to the media you want to share.");
            } else dispatchMediaPermResult(hasMediaReadPermission());
        }
    }

    private String queryDeviceMediaJson(String kind) {
        org.json.JSONArray arr = new org.json.JSONArray();
        boolean wantVideo = kind == null || kind.isEmpty() || "all".equals(kind) || "video".equals(kind);
        boolean wantAudio = kind == null || kind.isEmpty() || "all".equals(kind) || "audio".equals(kind);
        boolean wantImage = kind == null || kind.isEmpty() || "all".equals(kind) || "photo".equals(kind);
        if (wantVideo && (Build.VERSION.SDK_INT < 33 || checkSelfPermission(Manifest.permission.READ_MEDIA_VIDEO) == PackageManager.PERMISSION_GRANTED)) {
            appendMediaStoreRows(arr, "video", MediaStore.Video.Media.EXTERNAL_CONTENT_URI, true);
        }
        if (wantAudio && (Build.VERSION.SDK_INT < 33 || checkSelfPermission(Manifest.permission.READ_MEDIA_AUDIO) == PackageManager.PERMISSION_GRANTED)) {
            appendMediaStoreRows(arr, "audio", MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, true);
        }
        if (wantImage && (Build.VERSION.SDK_INT < 33 || checkSelfPermission(Manifest.permission.READ_MEDIA_IMAGES) == PackageManager.PERMISSION_GRANTED)) {
            appendMediaStoreRows(arr, "photo", MediaStore.Images.Media.EXTERNAL_CONTENT_URI, false);
        }
        return arr.toString();
    }

    private void appendMediaStoreRows(org.json.JSONArray out, String kind, Uri uri, boolean hasDuration) {
        String bucketCol = Build.VERSION.SDK_INT >= 29 ? MediaStore.MediaColumns.BUCKET_DISPLAY_NAME : "bucket_display_name";
        List<String> cols = new ArrayList<>();
        cols.add(MediaStore.MediaColumns._ID);
        cols.add(MediaStore.MediaColumns.DISPLAY_NAME);
        cols.add(MediaStore.MediaColumns.MIME_TYPE);
        cols.add(MediaStore.MediaColumns.SIZE);
        cols.add(MediaStore.MediaColumns.DATE_MODIFIED);
        cols.add(bucketCol);
        if (hasDuration) cols.add(MediaStore.MediaColumns.DURATION);
        try (Cursor c = getContentResolver().query(uri, cols.toArray(new String[0]), null, null, MediaStore.MediaColumns.DATE_MODIFIED + " DESC")) {
            if (c == null) return;
            int idIdx = c.getColumnIndexOrThrow(MediaStore.MediaColumns._ID);
            int nameIdx = c.getColumnIndex(MediaStore.MediaColumns.DISPLAY_NAME);
            int mimeIdx = c.getColumnIndex(MediaStore.MediaColumns.MIME_TYPE);
            int sizeIdx = c.getColumnIndex(MediaStore.MediaColumns.SIZE);
            int dateIdx = c.getColumnIndex(MediaStore.MediaColumns.DATE_MODIFIED);
            int bucketIdx = c.getColumnIndex(bucketCol);
            int durIdx = hasDuration ? c.getColumnIndex(MediaStore.MediaColumns.DURATION) : -1;
            int count = 0;
            while (c.moveToNext() && count < 600) {
                long id = c.getLong(idIdx);
                String name = nameIdx >= 0 ? c.getString(nameIdx) : ("item-" + id);
                String mime = mimeIdx >= 0 ? c.getString(mimeIdx) : "";
                long size = sizeIdx >= 0 ? c.getLong(sizeIdx) : 0;
                long addedAt = dateIdx >= 0 ? c.getLong(dateIdx) * 1000L : System.currentTimeMillis();
                String album = bucketIdx >= 0 ? c.getString(bucketIdx) : null;
                long duration = durIdx >= 0 ? c.getLong(durIdx) : 0;
                org.json.JSONObject obj = new org.json.JSONObject();
                obj.put("id", "ms:" + kind + ":" + id);
                obj.put("kind", kind);
                obj.put("name", name != null ? name : ("item-" + id));
                obj.put("album", (album != null && !album.isEmpty()) ? album : "Device");
                obj.put("mime", mime != null ? mime : "application/octet-stream");
                obj.put("size", size);
                obj.put("addedAt", addedAt);
                if (duration > 0) obj.put("duration", Math.round(duration / 1000.0));
                String kindPath = "photo".equals(kind) ? "images" : kind;
                String baseUrl = localMediaPort > 0
                    ? ("http://127.0.0.1:" + localMediaPort + "/locat-media/" + localMediaToken + "/" + kindPath + "/" + id)
                    : ("https://appassets.androidplatform.net/locat-media/" + kindPath + "/" + id);
                obj.put("url", baseUrl);
                out.put(obj);
                count++;
            }
        } catch (Exception ignored) {}
    }

    private synchronized void ensureLocalMediaServer() {
        if (localMediaPort > 0) return;
        try {
            localMediaSocket = new java.net.ServerSocket(0, 16, java.net.InetAddress.getByName("127.0.0.1"));
            localMediaPort = localMediaSocket.getLocalPort();
            Thread t = new Thread(() -> {
                while (localMediaSocket != null && !localMediaSocket.isClosed()) {
                    try {
                        java.net.Socket sock = localMediaSocket.accept();
                        new Thread(() -> handleLocalMediaConn(sock)).start();
                    } catch (Exception ignored) {
                        break;
                    }
                }
            }, "LocatMediaHttp");
            t.setDaemon(true);
            t.start();
        } catch (Exception ignored) {}
    }

    private void handleLocalMediaConn(java.net.Socket sock) {
        try (java.net.Socket s = sock) {
            s.setSoTimeout(15000);
            java.io.BufferedReader reader = new java.io.BufferedReader(new java.io.InputStreamReader(s.getInputStream()));
            String line = reader.readLine();
            if (line == null) return;
            String[] reqParts = line.split(" ");
            if (reqParts.length < 2) return;
            String method = reqParts[0];
            String path = reqParts[1];
            String rangeHeader = null;
            String hdr;
            while ((hdr = reader.readLine()) != null && !hdr.isEmpty()) {
                if (hdr.toLowerCase(Locale.ROOT).startsWith("range:")) {
                    rangeHeader = hdr.substring(6).trim();
                }
            }
            java.io.OutputStream out = s.getOutputStream();
            String[] parts = path.split("/");
            if (parts.length != 5 || !"locat-media".equals(parts[1]) || !localMediaToken.equals(parts[2])) {
                out.write("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n".getBytes());
                return;
            }
            String kind = parts[3];
            long id = Long.parseLong(parts[4]);
            Uri baseUri = "video".equals(kind) ? MediaStore.Video.Media.EXTERNAL_CONTENT_URI
                : "audio".equals(kind) ? MediaStore.Audio.Media.EXTERNAL_CONTENT_URI
                : "images".equals(kind) ? MediaStore.Images.Media.EXTERNAL_CONTENT_URI
                : null;
            if (baseUri == null) {
                out.write("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n".getBytes());
                return;
            }
            Uri itemUri = ContentUris.withAppendedId(baseUri, id);
            String mime = getContentResolver().getType(itemUri);
            if (mime == null) mime = "application/octet-stream";
            try (android.content.res.AssetFileDescriptor afd = getContentResolver().openAssetFileDescriptor(itemUri, "r")) {
                if (afd == null) {
                    out.write("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n".getBytes());
                    return;
                }
                long total = afd.getLength();
                long start = 0;
                long end = total > 0 ? total - 1 : 0;
                boolean partial = false;
                if (rangeHeader != null && rangeHeader.startsWith("bytes=") && total > 0) {
                    partial = true;
                    String[] r = rangeHeader.substring(6).split("-", 2);
                    if (!r[0].isEmpty()) start = Long.parseLong(r[0]);
                    if (r.length > 1 && !r[1].isEmpty()) end = Math.min(end, Long.parseLong(r[1]));
                }
                long len = total > 0 ? Math.max(0, end - start + 1) : 0;
                StringBuilder sb = new StringBuilder();
                sb.append(partial ? "HTTP/1.1 206 Partial Content\r\n" : "HTTP/1.1 200 OK\r\n");
                sb.append("Content-Type: ").append(mime).append("\r\n");
                sb.append("Accept-Ranges: bytes\r\n");
                sb.append("Access-Control-Allow-Origin: *\r\n");
                sb.append("Cache-Control: private, max-age=3600\r\n");
                if (total > 0) {
                    sb.append("Content-Length: ").append(len).append("\r\n");
                    if (partial) sb.append("Content-Range: bytes ").append(start).append("-").append(end).append("/").append(total).append("\r\n");
                }
                sb.append("Connection: close\r\n\r\n");
                out.write(sb.toString().getBytes());
                if (!"HEAD".equalsIgnoreCase(method) && total > 0) {
                    try (java.io.InputStream in = afd.createInputStream()) {
                        long skip = start;
                        while (skip > 0) {
                            long skipped = in.skip(skip);
                            if (skipped <= 0) break;
                            skip -= skipped;
                        }
                        byte[] buf = new byte[65536];
                        long rem = len;
                        while (rem > 0) {
                            int n = in.read(buf, 0, (int) Math.min(buf.length, rem));
                            if (n < 0) break;
                            out.write(buf, 0, n);
                            rem -= n;
                        }
                    }
                }
                out.flush();
            }
        } catch (Exception ignored) {}
    }

    @Override
    protected void onDestroy() {
        exportWorker.shutdown();
        ++scanGeneration;
        cancelLoadTimeout();
        mainHandler.removeCallbacksAndMessages(null);
        if (fileCallback != null) fileCallback.onReceiveValue(null);
        fileCallback = null;
        if (pendingPermissionRequest != null) pendingPermissionRequest.deny();
        pendingPermissionRequest = null;
        try { unregisterReceiver(mediaActionReceiver); } catch (Exception ignored) {}
        try { if (localMediaSocket != null) localMediaSocket.close(); } catch (Exception ignored) {}
        super.onDestroy();
    }

    private WebResourceResponse serveLocalMediaUri(String path) {
        try {
            String[] parts = path.split("/");
            if (parts.length != 4) return null;
            String kind = parts[2];
            long id = Long.parseLong(parts[3]);
            Uri baseUri = "video".equals(kind) ? MediaStore.Video.Media.EXTERNAL_CONTENT_URI
                : "audio".equals(kind) ? MediaStore.Audio.Media.EXTERNAL_CONTENT_URI
                : "images".equals(kind) ? MediaStore.Images.Media.EXTERNAL_CONTENT_URI
                : null;
            if (baseUri == null) return null;
            Uri itemUri = ContentUris.withAppendedId(baseUri, id);
            String mime = getContentResolver().getType(itemUri);
            java.io.InputStream stream = getContentResolver().openInputStream(itemUri);
            if (stream == null) return null;
            WebResourceResponse resp = new WebResourceResponse(mime != null ? mime : "application/octet-stream", null, stream);
            Map<String, String> headers = new java.util.HashMap<>();
            headers.put("Access-Control-Allow-Origin", "*");
            headers.put("Cache-Control", "private, max-age=3600");
            resp.setResponseHeaders(headers);
            return resp;
        } catch (Exception ignored) {
            return null;
        }
    }
}

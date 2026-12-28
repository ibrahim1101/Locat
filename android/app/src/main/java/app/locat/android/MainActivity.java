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
    private static final int BG_DARK = 0xFF0D0F13;
    private static final int CARD_BG = 0xFF161922;
    private static final int CARD_BORDER = 0xFF262B38;
    private static final int EMBER = 0xFFF97316;
    private static final int TEXT_PRIMARY = 0xFFF3F4F6;
    private static final int TEXT_MUTED = 0xFF9CA3AF;
    private static final int DANGER_TEXT = 0xFFFCA5A5;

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
    private volatile boolean scanning = false;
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

    private boolean homePage() {
        String url = webView.getUrl();
        String saved = prefs != null ? prefs.getString(KEY_URL, "") : "";
        if (url == null || saved == null || saved.isEmpty()) return false;
        String base = saved.endsWith("/") ? saved.substring(0, saved.length() - 1) : saved;
        return url.equals(base) || url.startsWith(base + "/");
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
        if ("resume".equals(action) && folder != null) publishTree(Uri.parse(folder));
        else if ("choose".equals(action) || "resume".equals(action)) libraryFolder.launch(null);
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
        showingInternalPage = false;
        internalScroll.setVisibility(View.GONE);
        webView.setVisibility(View.VISIBLE);
        webView.loadUrl("https://appassets.androidplatform.net/assets/qr-scanner.html");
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
        android.content.IntentFilter filter = new android.content.IntentFilter("app.locat.android.MEDIA_ACTION");
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(mediaActionReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
        else registerReceiver(mediaActionReceiver, filter);
        getOnBackPressedDispatcher().addCallback(this, new androidx.activity.OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (!showingInternalPage && webView != null && webView.canGoBack()) {
                    webView.goBack();
                } else {
                    setEnabled(false);
                    getOnBackPressedDispatcher().onBackPressed();
                    setEnabled(true);
                }
            }
        });
        getWindow().setStatusBarColor(BG_DARK);
        getWindow().setNavigationBarColor(BG_DARK);

        rootLayout = new FrameLayout(this);
        rootLayout.setBackgroundColor(BG_DARK);
        rootLayout.setFitsSystemWindows(true);

        webView = new WebView(this);
        webView.setBackgroundColor(BG_DARK);
        webView.setVisibility(View.GONE);
        rootLayout.addView(webView, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        internalScroll = new ScrollView(this);
        internalScroll.setFillViewport(true);
        internalScroll.setBackgroundColor(BG_DARK);

        LinearLayout outer = new LinearLayout(this);
        outer.setOrientation(LinearLayout.VERTICAL);
        outer.setGravity(Gravity.CENTER);
        outer.setPadding(dp(20), dp(24), dp(20), dp(24));

        internalCard = new LinearLayout(this);
        internalCard.setOrientation(LinearLayout.VERTICAL);
        internalCard.setBackground(roundedBox(CARD_BG, CARD_BORDER, 20));
        internalCard.setPadding(dp(22), dp(24), dp(22), dp(24));
        LinearLayout.LayoutParams cardParams = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        cardParams.gravity = Gravity.CENTER_HORIZONTAL;
        outer.addView(internalCard, cardParams);
        internalScroll.addView(outer, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        rootLayout.addView(internalScroll, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        setContentView(rootLayout);

        WebSettings s = webView.getSettings();
        s.setUserAgentString(s.getUserAgentString() + " LocatAndroid/1.0.0");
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

        webView.addJavascriptInterface(new Object() {
            @JavascriptInterface
            public boolean hasPermission() {
                return hasMediaReadPermission();
            }

            @JavascriptInterface
            public void requestPermission() {
                mainHandler.post(() -> {
                    if (!isTrustedWebViewOrigin()) return;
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
                if (!request.isForMainFrame()) return;
                if (errorResponse != null && errorResponse.getStatusCode() >= 500) {
                    loadFailed = true;
                    cancelLoadTimeout();
                    String failingUrl = request.getUrl() != null ? request.getUrl().toString() : prefs.getString(KEY_URL, "");
                    showConnectionError(failingUrl, "Server returned HTTP " + errorResponse.getStatusCode());
                }
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (!request.isForMainFrame()) return;
                loadFailed = true;
                cancelLoadTimeout();
                String failingUrl = request.getUrl() != null ? request.getUrl().toString() : prefs.getString(KEY_URL, "");
                String reason = error.getDescription() != null ? error.getDescription().toString() : "Connection failed";
                showConnectionError(failingUrl, reason);
            }
        });

        webView.setDownloadListener((url, userAgent, contentDisposition, mimeType, contentLength) -> {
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
            if (dm != null) dm.enqueue(req);
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(PermissionRequest request) {
                mainHandler.post(() -> {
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
                        if (pendingPermissionRequest != null) pendingPermissionRequest.deny();
                        pendingPermissionRequest = request;
                        mediaPermissions.launch(needed.toArray(new String[0]));
                    }
                });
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
                if (!showingInternalPage && webView.canGoBack()) webView.goBack();
                else finish();
            }
        });

        String deepUrl = extractConnectUrl(getIntent());
        if (deepUrl != null && isAllowedUrl(deepUrl)) {
            prefs.edit().putString(KEY_URL, deepUrl).apply();
            loadServer(deepUrl);
            return;
        }
        String saved = prefs.getString(KEY_URL, null);
        if (saved == null || saved.isEmpty() || !isAllowedUrl(saved)) {
            startDiscoveryAndRender();
        } else {
            loadServer(saved);
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        String route = intent != null ? intent.getStringExtra("locat_route") : null;
        if (route != null && route.startsWith("/") && !showingInternalPage) {
            String base = prefs.getString(KEY_URL, "");
            if (!base.isEmpty()) webView.loadUrl(base + route);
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
        if ("locat".equalsIgnoreCase(data.getScheme()) && "connect".equalsIgnoreCase(data.getHost())) {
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
        showingInternalPage = true;
        webView.setVisibility(View.GONE);
        internalScroll.setVisibility(View.VISIBLE);
        internalCard.removeAllViews();

        addBadge("LOCAT");

        TextView title = new TextView(this);
        title.setText("Connecting to server…");
        title.setTextColor(TEXT_PRIMARY);
        title.setTextSize(20);
        title.setTypeface(null, Typeface.BOLD);
        internalCard.addView(title);

        TextView urlBox = new TextView(this);
        urlBox.setText(url);
        urlBox.setTextColor(EMBER);
        urlBox.setTextSize(13);
        urlBox.setTypeface(Typeface.MONOSPACE);
        urlBox.setBackground(roundedBox(BG_DARK, CARD_BORDER, 10));
        urlBox.setPadding(dp(12), dp(10), dp(12), dp(10));
        LinearLayout.LayoutParams ulp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        ulp.topMargin = dp(12);
        ulp.bottomMargin = dp(14);
        internalCard.addView(urlBox, ulp);

        TextView note = new TextView(this);
        note.setText("If you have a VPN enabled, make sure local LAN access is allowed or use your Tailscale HTTPS address.");
        note.setTextColor(TEXT_MUTED);
        note.setTextSize(12);
        note.setPadding(0, 0, 0, dp(16));
        internalCard.addView(note);

        Button cancelBtn = makeButton("Choose another server", false);
        cancelBtn.setOnClickListener(v -> {
            cancelLoadTimeout();
            webView.stopLoading();
            prefs.edit().remove(KEY_URL).apply();
            startDiscoveryAndRender();
        });
        internalCard.addView(cancelBtn);
    }

    private void loadServer(String url) {
        if (!isAllowedUrl(url)) {
            showPickerPage(new ArrayList<>(), false, "Public servers must use HTTPS.");
            return;
        }
        cancelLoadTimeout();
        loadFailed = false;
        showConnectingPage(url);
        pendingLoadTimeout = () -> {
            loadFailed = true;
            webView.stopLoading();
            showConnectionError(url, "Timed out waiting for server response (12s).");
        };
        mainHandler.postDelayed(pendingLoadTimeout, 12_000);
        webView.loadUrl(url);
    }

    private void startDiscoveryAndRender() {
        if (scanning) return;
        scanning = true;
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
                while (System.currentTimeMillis() < deadline) {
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
                            mainHandler.post(() -> showPickerPage(snapshot, true, null));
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
                scanning = false;
                List<DiscoveredServer> finalList = new ArrayList<>(found.values());
                mainHandler.post(() -> showPickerPage(finalList, false, null));
            }
        }).start();
    }

    private void addBadge(String text) {
        TextView badge = new TextView(this);
        badge.setText(text);
        badge.setTextColor(EMBER);
        badge.setTextSize(11);
        badge.setTypeface(null, Typeface.BOLD);
        badge.setBackground(roundedBox(0x1FF97316, 0x4DF97316, 99));
        badge.setPadding(dp(10), dp(4), dp(10), dp(4));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.bottomMargin = dp(12);
        internalCard.addView(badge, lp);
    }

    private void addServerRow(String title, String url, String tag) {
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.VERTICAL);
        row.setBackground(roundedBox(BG_DARK, 0xFF2C3344, 14));
        row.setPadding(dp(14), dp(12), dp(14), dp(12));
        row.setClickable(true);
        row.setFocusable(true);

        TextView top = new TextView(this);
        top.setText(title + "  ·  " + tag);
        top.setTextColor(TEXT_PRIMARY);
        top.setTextSize(15);
        top.setTypeface(null, Typeface.BOLD);
        row.addView(top);

        TextView sub = new TextView(this);
        sub.setText(url);
        sub.setTextColor(TEXT_MUTED);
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

    private Button makeButton(String label, boolean primary) {
        Button btn = new Button(this);
        btn.setText(label);
        btn.setAllCaps(false);
        btn.setTextSize(14);
        btn.setTypeface(null, Typeface.BOLD);
        btn.setTextColor(primary ? BG_DARK : TEXT_PRIMARY);
        btn.setBackground(roundedBox(primary ? EMBER : 0xFF232836, primary ? 0 : 0xFF32394B, 12));
        btn.setPadding(dp(14), dp(12), dp(14), dp(12));
        return btn;
    }

    private void showPickerPage(List<DiscoveredServer> servers, boolean isScanning, String notice) {
        showingInternalPage = true;
        webView.setVisibility(View.GONE);
        internalScroll.setVisibility(View.VISIBLE);
        internalCard.removeAllViews();

        addBadge("LOCAT CLIENT · 1.0.0");

        TextView title = new TextView(this);
        title.setText("Choose your server");
        title.setTextColor(TEXT_PRIMARY);
        title.setTextSize(22);
        title.setTypeface(null, Typeface.BOLD);
        internalCard.addView(title);

        TextView sub = new TextView(this);
        sub.setText("Connect to a Locat server running on your PC, Raspberry Pi, or Tailscale network.");
        sub.setTextColor(TEXT_MUTED);
        sub.setTextSize(13);
        sub.setPadding(0, dp(6), 0, dp(16));
        internalCard.addView(sub);

        if (notice != null && !notice.isEmpty()) {
            TextView err = new TextView(this);
            err.setText(notice);
            err.setTextColor(DANGER_TEXT);
            err.setTextSize(12);
            err.setBackground(roundedBox(0x1FEF4444, 0x40EF4444, 10));
            err.setPadding(dp(12), dp(10), dp(12), dp(10));
            LinearLayout.LayoutParams elp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            elp.bottomMargin = dp(12);
            internalCard.addView(err, elp);
        }

        for (DiscoveredServer s : servers) {
            addServerRow(s.name, s.url, s.tls ? "HTTPS" : "Home Wi-Fi");
        }

        if (servers.isEmpty()) {
            TextView empty = new TextView(this);
            empty.setText(isScanning
                ? "Scanning your Wi-Fi for Locat servers…"
                : "No additional LAN servers detected. On your PC, enable \"Allow home Wi-Fi devices (LAN)\" in the Locat Server tray, or enter the address manually.");
            empty.setTextColor(TEXT_MUTED);
            empty.setTextSize(13);
            empty.setBackground(roundedBox(BG_DARK, 0xFF2C3344, 14));
            empty.setPadding(dp(14), dp(14), dp(14), dp(14));
            LinearLayout.LayoutParams elp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            elp.bottomMargin = dp(14);
            internalCard.addView(empty, elp);
        }

        LinearLayout actions = new LinearLayout(this);
        actions.setOrientation(LinearLayout.HORIZONTAL);
        Button scanBtn = makeButton(isScanning ? "Scanning…" : "Scan Wi-Fi", true);
        scanBtn.setOnClickListener(v -> startDiscoveryAndRender());
        Button qrBtn = makeButton("Scan QR", false);
        qrBtn.setOnClickListener(v -> launchQrScanner());
        Button manualBtn = makeButton("Enter address", false);
        manualBtn.setOnClickListener(v -> promptServerUrl(prefs.getString(KEY_URL, "")));
        LinearLayout.LayoutParams b1 = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        b1.rightMargin = dp(6);
        LinearLayout.LayoutParams b2 = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        b2.rightMargin = dp(6);
        LinearLayout.LayoutParams b3 = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        actions.addView(scanBtn, b1);
        actions.addView(qrBtn, b2);
        actions.addView(manualBtn, b3);
        internalCard.addView(actions);

        LinearLayout hostBox = new LinearLayout(this);
        hostBox.setOrientation(LinearLayout.VERTICAL);
        hostBox.setBackground(roundedBox(BG_DARK, CARD_BORDER, 14));
        hostBox.setPadding(dp(14), dp(14), dp(14), dp(14));
        LinearLayout.LayoutParams hlp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        hlp.topMargin = dp(16);

        TextView hostTitle = new TextView(this);
        hostTitle.setText("Locat Android Server");
        hostTitle.setTextColor(TEXT_PRIMARY);
        hostTitle.setTextSize(15);
        hostTitle.setTypeface(null, Typeface.BOLD);
        hostBox.addView(hostTitle);

        TextView hostSub = new TextView(this);
        hostSub.setText(LocatServerService.running
            ? ("Running at " + LocatServerService.activeUrl + "\nPIN: " + LocatServerService.activePin)
            : "Host your phone's photos, videos, music, and shared files over Wi-Fi for PC or other devices.");
        hostSub.setTextColor(LocatServerService.running ? EMBER : TEXT_MUTED);
        hostSub.setTextSize(12);
        hostSub.setPadding(0, dp(4), 0, dp(10));
        hostBox.addView(hostSub);

        LinearLayout hostActions = new LinearLayout(this);
        hostActions.setOrientation(LinearLayout.HORIZONTAL);
        Button toggleHostBtn = makeButton(LocatServerService.running ? "Stop Phone Server" : "Start Phone Server", !LocatServerService.running);
        toggleHostBtn.setOnClickListener(v -> {
            if (LocatServerService.running) {
                Intent stop = new Intent(this, LocatServerService.class);
                stop.setAction(LocatServerService.ACTION_STOP);
                startService(stop);
                mainHandler.postDelayed(() -> showPickerPage(servers, isScanning, notice), 250);
            } else {
                if (!hasMediaReadPermission()) requestMediaReadPermission();
                Intent start = new Intent(this, LocatServerService.class);
                start.setAction(LocatServerService.ACTION_START);
                if (Build.VERSION.SDK_INT >= 26) startForegroundService(start);
                else startService(start);
                mainHandler.postDelayed(() -> showPickerPage(servers, isScanning, notice), 350);
            }
        });
        hostActions.addView(toggleHostBtn, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        if (LocatServerService.running && !LocatServerService.activeUrl.isEmpty()) {
            Button openHostBtn = makeButton("Open", true);
            openHostBtn.setOnClickListener(v -> loadServer(LocatServerService.activeUrl));
            LinearLayout.LayoutParams olp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            olp.leftMargin = dp(8);
            hostActions.addView(openHostBtn, olp);
        }
        hostBox.addView(hostActions);
        internalCard.addView(hostBox, hlp);
    }

    private void showConnectionError(String url, String reason) {
        showingInternalPage = true;
        webView.setVisibility(View.GONE);
        internalScroll.setVisibility(View.VISIBLE);
        internalCard.removeAllViews();

        addBadge("LOCAT");

        TextView title = new TextView(this);
        title.setText("Can't reach server");
        title.setTextColor(TEXT_PRIMARY);
        title.setTextSize(22);
        title.setTypeface(null, Typeface.BOLD);
        internalCard.addView(title);

        TextView urlBox = new TextView(this);
        urlBox.setText(url);
        urlBox.setTextColor(EMBER);
        urlBox.setTextSize(13);
        urlBox.setTypeface(Typeface.MONOSPACE);
        urlBox.setBackground(roundedBox(BG_DARK, CARD_BORDER, 10));
        urlBox.setPadding(dp(12), dp(10), dp(12), dp(10));
        LinearLayout.LayoutParams ulp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        ulp.topMargin = dp(12);
        ulp.bottomMargin = dp(10);
        internalCard.addView(urlBox, ulp);

        TextView err = new TextView(this);
        err.setText(reason);
        err.setTextColor(DANGER_TEXT);
        err.setTextSize(12);
        err.setTypeface(Typeface.MONOSPACE);
        err.setPadding(0, 0, 0, dp(10));
        internalCard.addView(err);

        String hint = reason.contains("ERR_CONNECTION_REFUSED")
            ? "Nothing is listening on that address yet. Start Locat on your PC or Pi and enable \"Allow home Wi-Fi devices (LAN)\"."
            : "Check that your phone is on the same Wi-Fi or Tailscale network as your Locat server.";
        TextView hintView = new TextView(this);
        hintView.setText(hint);
        hintView.setTextColor(TEXT_MUTED);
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
        Button findBtn = makeButton("Find servers", false);
        findBtn.setOnClickListener(v -> startDiscoveryAndRender());
        LinearLayout.LayoutParams b1 = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        b1.rightMargin = dp(8);
        LinearLayout.LayoutParams b2 = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        actions.addView(retryBtn, b1);
        actions.addView(findBtn, b2);
        internalCard.addView(actions);
    }

    private void promptServerUrl(String current) {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        int pad = dp(20);
        box.setPadding(pad, pad / 2, pad, 0);

        final EditText input = new EditText(this);
        input.setHint("http://192.168.1.6:8787");
        input.setText(current != null && !current.isEmpty() ? current : "http://192.168.1.6:8787");
        input.setSingleLine(true);
        box.addView(input);

        TextView note = new TextView(this);
        note.setText("PC LAN HTTPS (all features): https://<pc-ip>:18443\nPC LAN HTTP: http://<pc-ip>:8787\nRemote: https://<your-tailnet>.ts.net");
        note.setTextSize(12);
        note.setPadding(0, pad / 2, 0, 0);
        box.addView(note);

        new AlertDialog.Builder(this)
            .setTitle("Enter Locat server address")
            .setView(box)
            .setPositiveButton("Connect", (d, w) -> {
                String url = input.getText().toString().trim();
                if (url.isEmpty()) return;
                if (!url.startsWith("http://") && !url.startsWith("https://")) url = "http://" + url;
                if (!isAllowedUrl(url)) {
                    showPickerPage(new ArrayList<>(), false, "Public servers must use HTTPS.");
                    return;
                }
                prefs.edit().putString(KEY_URL, url).apply();
                loadServer(url);
            })
            .setNegativeButton("Cancel", null)
            .show();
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
        if (requestCode == REQ_MEDIA_PERM) {
            dispatchMediaPermResult(hasMediaReadPermission());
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

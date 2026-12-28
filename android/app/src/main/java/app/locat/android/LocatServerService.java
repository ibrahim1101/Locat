package app.locat.android;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.ContentUris;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.AssetFileDescriptor;
import android.database.Cursor;
import android.net.Uri;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.provider.MediaStore;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.Collections;
import java.util.Enumeration;
import java.util.Locale;

/**
 * Embedded Locat Server running natively on Android.
 * Exposes phone MediaStore libraries and SharedFiles over LAN HTTP with 206 Range streaming,
 * PIN-protected session cookie, and NSD (_locat._tcp) discovery.
 */
public class LocatServerService extends Service {
    public static final String ACTION_START = "app.locat.android.SERVER_START";
    public static final String ACTION_STOP = "app.locat.android.SERVER_STOP";
    public static volatile boolean running = false;
    public static volatile int activePort = 8787;
    public static volatile String activeUrl = "";
    public static volatile String activePin = "";

    private static final String CHANNEL_ID = "locat_phone_server";
    private static final int NOTIF_ID = 909;

    private ServerSocket serverSocket;
    private Thread acceptThread;
    private NsdManager nsdManager;
    private NsdManager.RegistrationListener nsdListener;
    private String sessionToken = "";

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            stopServer();
            stopForeground(true);
            stopSelf();
            return START_NOT_STICKY;
        }
        startServer();
        return START_STICKY;
    }

    private synchronized void startServer() {
        if (running) return;
        SecureRandom rng = new SecureRandom();
        activePin = String.format(Locale.US, "%06d", rng.nextInt(1_000_000));
        byte[] tok = new byte[24];
        rng.nextBytes(tok);
        StringBuilder sb = new StringBuilder();
        for (byte b : tok) sb.append(String.format("%02x", b));
        sessionToken = sb.toString();

        try {
            serverSocket = new ServerSocket(8787, 32);
            activePort = 8787;
        } catch (Exception e) {
            try {
                serverSocket = new ServerSocket(0, 32);
                activePort = serverSocket.getLocalPort();
            } catch (Exception ex) {
                running = false;
                return;
            }
        }

        String ip = findLanIp();
        activeUrl = "http://" + ip + ":" + activePort;
        running = true;

        startForeground(NOTIF_ID, buildNotification("Running at " + activeUrl + " · PIN " + activePin));
        registerNsd(activePort);

        acceptThread = new Thread(() -> {
            while (running && serverSocket != null && !serverSocket.isClosed()) {
                try {
                    Socket sock = serverSocket.accept();
                    new Thread(() -> handleClient(sock)).start();
                } catch (Exception ignored) {
                    break;
                }
            }
        }, "LocatAndroidServer");
        acceptThread.start();
    }

    private synchronized void stopServer() {
        running = false;
        activeUrl = "";
        try { if (serverSocket != null) serverSocket.close(); } catch (Exception ignored) {}
        serverSocket = null;
        if (nsdManager != null && nsdListener != null) {
            try { nsdManager.unregisterService(nsdListener); } catch (Exception ignored) {}
        }
        nsdListener = null;
    }

    @Override
    public void onDestroy() {
        stopServer();
        super.onDestroy();
    }

    private Notification buildNotification(String text) {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (nm != null && Build.VERSION.SDK_INT >= 26) {
            NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "Locat Phone Server", NotificationManager.IMPORTANCE_LOW);
            nm.createNotificationChannel(ch);
        }
        Intent open = new Intent(this, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(this, 909, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Intent stop = new Intent(this, LocatServerService.class);
        stop.setAction(ACTION_STOP);
        PendingIntent stopPi = PendingIntent.getService(this, 910, stop, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Notification.Builder b = Build.VERSION.SDK_INT >= 26
            ? new Notification.Builder(this, CHANNEL_ID)
            : new Notification.Builder(this);
        b.setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("Locat Phone Server")
            .setContentText(text)
            .setOngoing(true)
            .setContentIntent(pi)
            .addAction(new Notification.Action.Builder(null, "Stop", stopPi).build());
        return b.build();
    }

    private void registerNsd(int port) {
        try {
            nsdManager = (NsdManager) getSystemService(NSD_SERVICE);
            if (nsdManager == null) return;
            NsdServiceInfo info = new NsdServiceInfo();
            info.setServiceName("Locat Phone (" + Build.MODEL + ")");
            info.setServiceType("_locat._tcp.");
            info.setPort(port);
            nsdListener = new NsdManager.RegistrationListener() {
                @Override public void onServiceRegistered(NsdServiceInfo s) {}
                @Override public void onRegistrationFailed(NsdServiceInfo s, int err) {}
                @Override public void onServiceUnregistered(NsdServiceInfo s) {}
                @Override public void onUnregistrationFailed(NsdServiceInfo s, int err) {}
            };
            nsdManager.registerService(info, NsdManager.PROTOCOL_DNS_SD, nsdListener);
        } catch (Exception ignored) {}
    }

    private static String findLanIp() {
        try {
            Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
            for (NetworkInterface nif : Collections.list(ifaces)) {
                if (!nif.isUp() || nif.isLoopback()) continue;
                for (InetAddress addr : Collections.list(nif.getInetAddresses())) {
                    if (addr instanceof Inet4Address && !addr.isLoopbackAddress()) {
                        String host = addr.getHostAddress();
                        if (host != null && (host.startsWith("192.168.") || host.startsWith("10.") || host.startsWith("172.") || host.startsWith("100."))) {
                            return host;
                        }
                    }
                }
            }
        } catch (Exception ignored) {}
        return "127.0.0.1";
    }

    private void handleClient(Socket sock) {
        try (Socket s = sock) {
            s.setSoTimeout(30_000);
            BufferedInputStream in = new BufferedInputStream(s.getInputStream());
            OutputStream out = s.getOutputStream();

            String requestLine = readLine(in);
            if (requestLine == null || requestLine.isEmpty()) return;
            String[] parts = requestLine.split(" ");
            if (parts.length < 2) return;
            String method = parts[0].toUpperCase(Locale.ROOT);
            String rawTarget = parts[1];
            int qIdx = rawTarget.indexOf('?');
            String path = qIdx >= 0 ? rawTarget.substring(0, qIdx) : rawTarget;
            String query = qIdx >= 0 ? rawTarget.substring(qIdx + 1) : "";

            String cookieHeader = "";
            String rangeHeader = null;
            int contentLength = 0;
            String line;
            while ((line = readLine(in)) != null && !line.isEmpty()) {
                int colon = line.indexOf(':');
                if (colon <= 0) continue;
                String name = line.substring(0, colon).trim().toLowerCase(Locale.ROOT);
                String val = line.substring(colon + 1).trim();
                if ("cookie".equals(name)) cookieHeader = val;
                else if ("range".equals(name)) rangeHeader = val;
                else if ("content-length".equals(name)) {
                    try { contentLength = Integer.parseInt(val); } catch (Exception ignored) {}
                }
            }

            boolean authed = isCookieValid(cookieHeader);
            if ("GET".equals(method) && "/api/health".equals(path)) {
                sendJson(out, 200, "{\"ok\":true,\"server\":\"android\",\"model\":" + JSONObject.quote(Build.MODEL) + "}");
                return;
            }
            if ("GET".equals(method) && "/api/server/info".equals(path)) {
                JSONObject info = new JSONObject();
                info.put("serverName", "Locat Phone (" + Build.MODEL + ")");
                info.put("mode", "android-server");
                info.put("version", "1.0.0");
                info.put("url", activeUrl);
                sendJson(out, 200, info.toString());
                return;
            }
            if ("POST".equals(method) && "/api/android/unlock".equals(path)) {
                byte[] body = readFixedBytes(in, Math.min(contentLength, 1024));
                JSONObject obj = new JSONObject(new String(body, StandardCharsets.UTF_8));
                String pin = obj.optString("pin", "").trim();
                if (!activePin.equals(pin)) {
                    sendJson(out, 403, "{\"error\":\"Invalid PIN\"}");
                    return;
                }
                String headers = "HTTP/1.1 200 OK\r\n"
                    + "Content-Type: application/json\r\n"
                    + "Set-Cookie: locat_phone_sess=" + sessionToken + "; HttpOnly; Path=/; SameSite=Lax\r\n"
                    + "Content-Length: 11\r\nConnection: close\r\n\r\n{\"ok\":true}";
                out.write(headers.getBytes(StandardCharsets.UTF_8));
                return;
            }
            if ("GET".equals(method) && "/".equals(path)) {
                byte[] html = buildPortalHtml(authed).getBytes(StandardCharsets.UTF_8);
                String headers = "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: " + html.length + "\r\nConnection: close\r\n\r\n";
                out.write(headers.getBytes(StandardCharsets.UTF_8));
                out.write(html);
                return;
            }

            if (!authed) {
                sendJson(out, 401, "{\"error\":\"Enter the 6-digit PIN shown on the phone\"}");
                return;
            }

            if ("GET".equals(method) && "/api/media".equals(path)) {
                sendJson(out, 200, buildMediaPayload().toString());
                return;
            }
            if ("GET".equals(method) && path.startsWith("/api/media/stream/")) {
                streamMedia(path, method, rangeHeader, out);
                return;
            }
            if ("GET".equals(method) && "/api/files".equals(path)) {
                sendJson(out, 200, listSharedFiles().toString());
                return;
            }
            if ("GET".equals(method) && "/api/files/download".equals(path)) {
                String name = getQueryParam(query, "name");
                downloadSharedFile(name, out);
                return;
            }
            if ("POST".equals(method) && "/api/files/upload".equals(path)) {
                String name = getQueryParam(query, "name");
                if (name == null || name.isEmpty() || contentLength <= 0 || contentLength > 64 * 1024 * 1024) {
                    sendJson(out, 400, "{\"error\":\"Invalid file upload\"}");
                    return;
                }
                File dir = new File(getFilesDir(), "SharedFiles");
                if (!dir.exists()) dir.mkdirs();
                String safeName = new File(name).getName().replaceAll("[^A-Za-z0-9._ -]", "_");
                File target = new File(dir, safeName);
                try (FileOutputStream fos = new FileOutputStream(target)) {
                    byte[] buf = new byte[65536];
                    int rem = contentLength;
                    while (rem > 0) {
                        int n = in.read(buf, 0, Math.min(buf.length, rem));
                        if (n < 0) break;
                        fos.write(buf, 0, n);
                        rem -= n;
                    }
                }
                sendJson(out, 200, "{\"ok\":true,\"name\":" + JSONObject.quote(safeName) + "}");
                return;
            }

            sendJson(out, 404, "{\"error\":\"Not found\"}");
        } catch (Exception ignored) {}
    }

    private boolean isCookieValid(String cookieHeader) {
        if (cookieHeader == null || cookieHeader.isEmpty() || sessionToken.isEmpty()) return false;
        for (String part : cookieHeader.split(";")) {
            String trimmed = part.trim();
            if (trimmed.startsWith("locat_phone_sess=")) {
                String val = trimmed.substring("locat_phone_sess=".length());
                return sessionToken.equals(val);
            }
        }
        return false;
    }

    private JSONObject buildMediaPayload() throws Exception {
        JSONArray items = new JSONArray();
        if (Build.VERSION.SDK_INT < 33 || checkSelfPermission(Manifest.permission.READ_MEDIA_VIDEO) == PackageManager.PERMISSION_GRANTED) {
            appendMedia(items, "video", MediaStore.Video.Media.EXTERNAL_CONTENT_URI);
        }
        if (Build.VERSION.SDK_INT < 33 || checkSelfPermission(Manifest.permission.READ_MEDIA_AUDIO) == PackageManager.PERMISSION_GRANTED) {
            appendMedia(items, "audio", MediaStore.Audio.Media.EXTERNAL_CONTENT_URI);
        }
        if (Build.VERSION.SDK_INT < 33 || checkSelfPermission(Manifest.permission.READ_MEDIA_IMAGES) == PackageManager.PERMISSION_GRANTED) {
            appendMedia(items, "photo", MediaStore.Images.Media.EXTERNAL_CONTENT_URI);
        }
        JSONObject res = new JSONObject();
        res.put("items", items);
        return res;
    }

    private void appendMedia(JSONArray out, String kind, Uri uri) {
        String bucketCol = Build.VERSION.SDK_INT >= 29 ? MediaStore.MediaColumns.BUCKET_DISPLAY_NAME : "bucket_display_name";
        String[] cols = {
            MediaStore.MediaColumns._ID,
            MediaStore.MediaColumns.DISPLAY_NAME,
            MediaStore.MediaColumns.SIZE,
            bucketCol
        };
        try (Cursor c = getContentResolver().query(uri, cols, null, null, MediaStore.MediaColumns.DATE_MODIFIED + " DESC")) {
            if (c == null) return;
            int idIdx = c.getColumnIndexOrThrow(MediaStore.MediaColumns._ID);
            int nameIdx = c.getColumnIndex(MediaStore.MediaColumns.DISPLAY_NAME);
            int sizeIdx = c.getColumnIndex(MediaStore.MediaColumns.SIZE);
            int bucketIdx = c.getColumnIndex(bucketCol);
            int count = 0;
            while (c.moveToNext() && count < 400) {
                long id = c.getLong(idIdx);
                String name = nameIdx >= 0 ? c.getString(nameIdx) : ("item-" + id);
                long size = sizeIdx >= 0 ? c.getLong(sizeIdx) : 0;
                String album = bucketIdx >= 0 ? c.getString(bucketIdx) : "Device";
                String kindPath = "photo".equals(kind) ? "images" : kind;
                JSONObject o = new JSONObject();
                o.put("id", id);
                o.put("kind", kind);
                o.put("name", name != null ? name : ("item-" + id));
                o.put("album", album != null && !album.isEmpty() ? album : "Device");
                o.put("size", size);
                o.put("url", "/api/media/stream/" + kindPath + "/" + id);
                out.put(o);
                count++;
            }
        } catch (Exception ignored) {}
    }

    private void streamMedia(String path, String method, String rangeHeader, OutputStream out) throws Exception {
        String[] parts = path.split("/");
        if (parts.length != 6) {
            sendJson(out, 404, "{\"error\":\"Invalid stream path\"}");
            return;
        }
        String kind = parts[4];
        long id = Long.parseLong(parts[5]);
        Uri baseUri = "video".equals(kind) ? MediaStore.Video.Media.EXTERNAL_CONTENT_URI
            : "audio".equals(kind) ? MediaStore.Audio.Media.EXTERNAL_CONTENT_URI
            : "images".equals(kind) ? MediaStore.Images.Media.EXTERNAL_CONTENT_URI
            : null;
        if (baseUri == null) {
            sendJson(out, 404, "{\"error\":\"Unknown media kind\"}");
            return;
        }
        Uri itemUri = ContentUris.withAppendedId(baseUri, id);
        String mime = getContentResolver().getType(itemUri);
        if (mime == null) mime = "application/octet-stream";
        try (AssetFileDescriptor afd = getContentResolver().openAssetFileDescriptor(itemUri, "r")) {
            if (afd == null) {
                sendJson(out, 404, "{\"error\":\"Media not found\"}");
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
            if (total > 0) {
                sb.append("Content-Length: ").append(len).append("\r\n");
                if (partial) sb.append("Content-Range: bytes ").append(start).append("-").append(end).append("/").append(total).append("\r\n");
            }
            sb.append("Connection: close\r\n\r\n");
            out.write(sb.toString().getBytes(StandardCharsets.UTF_8));
            if (!"HEAD".equals(method) && total > 0) {
                try (InputStream fis = afd.createInputStream()) {
                    long skip = start;
                    while (skip > 0) {
                        long skipped = fis.skip(skip);
                        if (skipped <= 0) break;
                        skip -= skipped;
                    }
                    byte[] buf = new byte[65536];
                    long rem = len;
                    while (rem > 0) {
                        int n = fis.read(buf, 0, (int) Math.min(buf.length, rem));
                        if (n < 0) break;
                        out.write(buf, 0, n);
                        rem -= n;
                    }
                }
            }
            out.flush();
        }
    }

    private JSONObject listSharedFiles() throws Exception {
        File dir = new File(getFilesDir(), "SharedFiles");
        if (!dir.exists()) dir.mkdirs();
        JSONArray arr = new JSONArray();
        File[] files = dir.listFiles();
        if (files != null) {
            for (File f : files) {
                if (!f.isFile()) continue;
                JSONObject o = new JSONObject();
                o.put("name", f.getName());
                o.put("size", f.length());
                arr.put(o);
            }
        }
        JSONObject res = new JSONObject();
        res.put("entries", arr);
        return res;
    }

    private void downloadSharedFile(String name, OutputStream out) throws Exception {
        if (name == null || name.isEmpty()) {
            sendJson(out, 400, "{\"error\":\"Missing filename\"}");
            return;
        }
        File dir = new File(getFilesDir(), "SharedFiles");
        File target = new File(dir, new File(name).getName());
        if (!target.exists() || !target.isFile()) {
            sendJson(out, 404, "{\"error\":\"File not found\"}");
            return;
        }
        String headers = "HTTP/1.1 200 OK\r\n"
            + "Content-Type: application/octet-stream\r\n"
            + "Content-Disposition: attachment; filename=\"" + target.getName().replace("\"", "_") + "\"\r\n"
            + "Content-Length: " + target.length() + "\r\nConnection: close\r\n\r\n";
        out.write(headers.getBytes(StandardCharsets.UTF_8));
        try (FileInputStream fis = new FileInputStream(target)) {
            byte[] buf = new byte[65536];
            int n;
            while ((n = fis.read(buf)) >= 0) out.write(buf, 0, n);
        }
        out.flush();
    }

    private static String getQueryParam(String query, String key) {
        if (query == null || query.isEmpty()) return null;
        for (String pair : query.split("&")) {
            int eq = pair.indexOf('=');
            if (eq <= 0) continue;
            String k = URLDecoder.decode(pair.substring(0, eq), StandardCharsets.UTF_8);
            if (key.equals(k)) return URLDecoder.decode(pair.substring(eq + 1), StandardCharsets.UTF_8);
        }
        return null;
    }

    private static String readLine(InputStream in) throws Exception {
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        int b;
        while ((b = in.read()) != -1) {
            if (b == '\n') break;
            if (b != '\r') buf.write(b);
        }
        if (b == -1 && buf.size() == 0) return null;
        return buf.toString(StandardCharsets.UTF_8.name());
    }

    private static byte[] readFixedBytes(InputStream in, int len) throws Exception {
        byte[] data = new byte[Math.max(0, len)];
        int off = 0;
        while (off < data.length) {
            int n = in.read(data, off, data.length - off);
            if (n < 0) break;
            off += n;
        }
        return data;
    }

    private static void sendJson(OutputStream out, int status, String json) throws Exception {
        byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
        String headers = "HTTP/1.1 " + status + " OK\r\nContent-Type: application/json\r\nContent-Length: " + bytes.length + "\r\nConnection: close\r\n\r\n";
        out.write(headers.getBytes(StandardCharsets.UTF_8));
        out.write(bytes);
        out.flush();
    }

    private static String buildPortalHtml(boolean authed) {
        return "<!doctype html><html><head><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'>"
            + "<title>Locat Phone Server</title>"
            + "<style>body{margin:0;font-family:system-ui,-apple-system,sans-serif;background:#0a0a0c;color:#f5f5f7;padding:20px}"
            + ".wrap{max-width:920px;margin:0 auto}.card{background:#15161c;border:1px solid #262936;border-radius:18px;padding:18px;margin-bottom:16px}"
            + "h1{margin:0 0 6px;font-size:22px}.muted{color:#9aa0b4;font-size:13px}input,button{font:inherit;border-radius:10px;border:1px solid #2d3142;padding:10px 14px}"
            + "input{background:#0e0f14;color:#fff}button{background:#f97316;color:#111;font-weight:700;border:none;cursor:pointer}"
            + ".grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(145px,1fr));gap:10px}.tile{background:#101116;border:1px solid #232633;border-radius:12px;padding:8px;font-size:12px}"
            + ".tile img,.tile video{width:100%;aspect-ratio:1/1;object-fit:cover;border-radius:8px;background:#000}.tabs{display:flex;gap:8px;margin-bottom:12px}"
            + ".tab{background:#1d1f28;color:#ccc}.tab.on{background:#f97316;color:#111}</style></head><body><div class=wrap>"
            + "<div class=card><h1>Locat Phone Server</h1><p class=muted>" + Build.MODEL + " · LAN media &amp; file server</p></div>"
            + (authed
                ? "<div class=card><div class=tabs><button class='tab on' onclick='show(\"photo\")'>Photos</button><button class=tab onclick='show(\"video\")'>Videos</button><button class=tab onclick='show(\"audio\")'>Music</button><button class=tab onclick='show(\"files\")'>Files</button></div><div id=out class=grid>Loading…</div></div>"
                  + "<script>let media=[];fetch('/api/media').then(r=>r.json()).then(d=>{media=d.items||[];show('photo');});"
                  + "function show(k){document.querySelectorAll('.tab').forEach(b=>b.classList.toggle('on',b.textContent.toLowerCase().startsWith(k.slice(0,4))));const out=document.getElementById('out');if(k==='files'){fetch('/api/files').then(r=>r.json()).then(d=>{out.innerHTML=(d.entries||[]).map(f=>`<div class=tile><div>${f.name}</div><a href='/api/files/download?name=${encodeURIComponent(f.name)}' style='color:#f97316'>Download</a></div>`).join('')||'No shared files';});return;}"
                  + "out.innerHTML=media.filter(x=>x.kind===k).map(x=>`<div class=tile>${k==='photo'?`<a href='${x.url}' target=_blank><img loading=lazy src='${x.url}'></a>`:k==='video'?`<video controls preload=metadata src='${x.url}'></video>`:`<audio controls preload=none src='${x.url}' style='width:100%'></audio>`}<div style='margin-top:6px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap'>${x.name}</div></div>`).join('')||'No items';}</script>"
                : "<div class=card><h3>Enter 6-digit PIN from phone</h3><form onsubmit='event.preventDefault();fetch(\"/api/android/unlock\",{method:\"POST\",headers:{\"Content-Type\":\"application/json\"},body:JSON.stringify({pin:pin.value})}).then(r=>r.ok?location.reload():alert(\"Wrong PIN\"))'><input id=pin placeholder='6-digit PIN' maxlength=6> <button type=submit>Unlock</button></form></div>")
            + "</div></body></html>";
    }
}

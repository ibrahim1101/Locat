package app.locat.android;

import android.app.*;
import android.content.*;
import android.database.Cursor;
import android.net.Uri;
import android.os.*;
import android.provider.DocumentsContract;
import android.provider.DocumentsContract.Document;
import android.webkit.CookieManager;
import android.widget.Toast;
import java.io.FileInputStream;
import java.nio.ByteBuffer;
import java.util.*;
import java.util.concurrent.TimeUnit;
import okhttp3.*;
import okio.ByteString;
import org.json.*;

// A user-started, visible publisher. Only read handles for one approved tree leave the picker.
public final class LibraryService extends Service {
    private static final String CHANNEL="library";
    private final List<Uri> files=new ArrayList<>();
    private final JSONArray catalog=new JSONArray();
    private final OkHttpClient http=new OkHttpClient.Builder().followRedirects(false)
        .followSslRedirects(false).pingInterval(25,TimeUnit.SECONDS).build();
    private volatile WebSocket socket;
    private volatile boolean stopped;
    private Thread worker;
    private final Handler main = new Handler(Looper.getMainLooper());
    private int reconnectAttempts;
    private String manifest;
    private Request publishRequest;
    public IBinder onBind(Intent intent){return null;}
    private void status(String message){
        NotificationManager manager=getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(CHANNEL,"Media sharing",NotificationManager.IMPORTANCE_LOW));
        PendingIntent stop=PendingIntent.getService(this,7,new Intent(this,LibraryService.class).setAction("stop"),PendingIntent.FLAG_IMMUTABLE);
        Notification notice=new Notification.Builder(this,CHANNEL).setSmallIcon(android.R.drawable.ic_menu_share)
            .setContentTitle("Locat · Media Sharing").setContentText(message).setOngoing(true)
            .addAction(new Notification.Action.Builder(android.graphics.drawable.Icon.createWithResource(this,android.R.drawable.ic_delete),"Stop sharing",stop).build()).build();
        startForeground(84,notice);
    }
    public int onStartCommand(Intent intent,int flags,int id){
        if(intent==null||"stop".equals(intent.getAction())){stopSelf();return START_NOT_STICKY;}
        if(worker!=null)return START_NOT_STICKY;
        status("Checking account and scanning your folder");
        String rawOrigin=intent.getStringExtra("origin");
        if(rawOrigin==null||rawOrigin.isEmpty())rawOrigin=getSharedPreferences("locat_prefs",MODE_PRIVATE).getString("server_url","");
        final String origin=(rawOrigin!=null&&rawOrigin.endsWith("/"))?rawOrigin.substring(0,rawOrigin.length()-1):rawOrigin;
        String cookie=(origin!=null&&!origin.isEmpty())?CookieManager.getInstance().getCookie(origin):null;
        String account=intent.getStringExtra("account");
        Uri tree=intent.getData();
        worker=new Thread(()->{
            try{
                if(origin==null||origin.isEmpty()||cookie==null||tree==null||account==null)throw new IllegalStateException();
                Request auth=new Request.Builder().url(origin+"/api/auth/me").header("Cookie",cookie).build();
                try(Response result=http.newCall(auth).execute()){
                    if(!result.isSuccessful()||!account.equals(new JSONObject(result.body().string()).getJSONObject("user").getString("id")))throw new IllegalStateException();
                }
                scan(tree);
                if(stopped)return;
                if(files.isEmpty()){fail("No supported media in this folder.");return;}
                manifest=new JSONObject().put("sourceKey",UUID.nameUUIDFromBytes(("locat:"+android.provider.Settings.Secure.getString(getContentResolver(),android.provider.Settings.Secure.ANDROID_ID)+":"+tree).getBytes(java.nio.charset.StandardCharsets.UTF_8)).toString()).put("account",account).put("label",Build.MODEL).put("files",catalog).toString();
                publishRequest=auth.newBuilder().url(origin+"/api/device-media/publish").header("Origin",origin).build();
                main.post(this::connect);
            }catch(Exception e){fail("Could not share this folder. Check your account and folder access.");}
        },"Locat library");
        worker.start();
        return START_NOT_STICKY;
    }

    private void connect(){
        if(stopped)return;
        socket=http.newWebSocket(publishRequest,new WebSocketListener(){
                    public void onOpen(WebSocket ws,Response response){if(stopped)ws.cancel();else ws.send(manifest);}
                    public void onMessage(WebSocket ws,String text){
                        if(stopped)return;
                        try{
                            JSONObject q=new JSONObject(text);
                            if(q.has("id")){
                                new Handler(Looper.getMainLooper()).post(()->{if(!stopped&&ws==socket){reconnectAttempts=0;status("Sharing "+files.size()+" originals with your account");}});
                                return;
                            }
                            int index=q.getInt("index"),length=q.getInt("length");
                            long start=q.getLong("start");
                            if(length<1||length>524288||start<0||start>catalog.getJSONObject(index).getLong("size")-length)throw new IllegalArgumentException();
                            ByteBuffer block=ByteBuffer.allocate(length+4).putInt((int)q.getLong("ticket"));
                            try(ParcelFileDescriptor fd=getContentResolver().openFileDescriptor(files.get(index),"r");
                                FileInputStream in=new FileInputStream(fd.getFileDescriptor())){
                                in.getChannel().position(start);
                                while(block.hasRemaining())if(in.getChannel().read(block)<=0)throw new java.io.EOFException();
                            }
                            if(!stopped&&!ws.send(ByteString.of(block.array())))throw new IllegalStateException();
                        }catch(Exception e){fail("Sharing stopped. Check the drive and its permissions.");}
                    }
            public void onClosing(WebSocket ws,int code,String reason){
                ws.close(1000,null);
                reconnect(ws);
            }
            public void onFailure(WebSocket ws,Throwable error,Response response){
                if(response!=null&&(response.code()==401||response.code()==403)){
                    fail("Sign in again to resume folder sharing.");
                }else reconnect(ws);
            }
        });
    }

    private void reconnect(WebSocket previous){
        main.post(()->{
            if(stopped||socket!=previous)return;
            socket=null;
            if(reconnectAttempts>=8){fail("Could not reconnect. Open Locat and tap Resume sharing.");return;}
            long delay=Math.min(60000L,1000L << reconnectAttempts++);
            status("Connection interrupted. Reconnecting");
            main.postDelayed(this::connect,delay);
        });
    }

    private void scan(Uri root)throws Exception{
        Queue<String> dirs=new ArrayDeque<>();
        Set<String> seen=new HashSet<>();
        dirs.add(DocumentsContract.getTreeDocumentId(root));
        String[] projection={Document.COLUMN_DOCUMENT_ID,Document.COLUMN_DISPLAY_NAME,Document.COLUMN_MIME_TYPE,Document.COLUMN_SIZE};
        while(!dirs.isEmpty()&&!stopped){
            String dir=dirs.remove();
            if(!seen.add(dir))continue;
            Uri children=DocumentsContract.buildChildDocumentsUriUsingTree(root,dir);
            try(Cursor cursor=getContentResolver().query(children,projection,null,null,null)){
                if(cursor==null)throw new IllegalStateException();
                while(!stopped&&cursor.moveToNext()){
                    String key=cursor.getString(0),name=cursor.getString(1);
                    if(Document.MIME_TYPE_DIR.equals(cursor.getString(2))){dirs.add(key);continue;}
                    long size=cursor.getLong(3);
                    if(size<=0||name==null||name.length()>255||!name.matches("(?i).+[.](mp4|m4v|webm|mov|mkv|avi|mp3|ogg|opus|flac|wav|m4a|aac|jpg|jpeg|png|webp|gif|avif|bmp)"))continue;
                    if(files.size()>=5000){fail("Choose a folder with at most 5,000 media files.");throw new IllegalStateException();}
                    files.add(DocumentsContract.buildDocumentUriUsingTree(root,key));
                    catalog.put(new JSONObject().put("name",name).put("size",size));
                }
            }
        }
    }
    private void fail(String reason){
        new Handler(Looper.getMainLooper()).post(()->{
            if(stopped)return;
            Toast.makeText(this,reason,Toast.LENGTH_LONG).show();stopSelf();
        });
    }
    @Override public void onTimeout(int id,int type){stopSelf();}
    @Override public void onDestroy(){
        stopped=true;
        main.removeCallbacksAndMessages(null);
        if(worker!=null)worker.interrupt();
        if(socket!=null)socket.cancel();
        http.dispatcher().cancelAll();
        stopForeground(STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }
}

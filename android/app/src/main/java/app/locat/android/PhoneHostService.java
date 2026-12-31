package app.locat.android;

import android.app.*;
import android.content.Intent;
import android.os.IBinder;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.*;
import java.util.concurrent.TimeUnit;
import java.util.zip.*;
import okhttp3.tls.HeldCertificate;

/** Owns one private, packaged Node process. Nothing executable is downloaded at runtime. */
public final class PhoneHostService extends Service {
    static final String ORIGIN="http://127.0.0.1:18790";
    static volatile String url, lan, fingerprint, failure;
    static volatile boolean starting, visible;
    static volatile boolean snapshot;
    static volatile Process hostProcess;
    private volatile Process child;
    static volatile int recent;
    static volatile String metrics="";
    private volatile boolean stopping;
    private final android.os.Handler timer=new android.os.Handler(android.os.Looper.getMainLooper());
    private final Runnable batteryCheck=new Runnable(){
        public void run(){
            if(stopping)return;
            android.os.BatteryManager power=getSystemService(android.os.BatteryManager.class);
            int percent=power.getIntProperty(android.os.BatteryManager.BATTERY_PROPERTY_CAPACITY);
            if(getSharedPreferences("phone-host",MODE_PRIVATE).getBoolean("battery",false)&&percent>=0&&percent<=20&&!power.isCharging()){
                failure="Server paused at low battery. Connect a charger to restart.";
                shutdown();return;
            }
            AutoBackup.tick(getApplicationContext());
            timer.postDelayed(this,60000);
        }
    };
    private static final String CHANNEL="locat_core";
    private static final int ID=1889;
    public IBinder onBind(Intent intent){return null;}
    private Notification notification(String message){
        Intent stop=new Intent(this,PhoneHostService.class).setAction("STOP");
        int flags=PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT;
        return new Notification.Builder(this,CHANNEL).setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("Locat").setContentText(message).setOngoing(true)
            .setContentIntent(PendingIntent.getActivity(this,ID,new Intent(this,MainActivity.class).putExtra("manage_host",true),flags))
            .addAction(new Notification.Action.Builder(null,"Stop server",PendingIntent.getService(this,ID,stop,flags)).build()).build();
    }
    @Override public int onStartCommand(Intent intent,int flags,int id){
        if(intent==null||"STOP".equals(intent.getAction())){shutdown();return START_NOT_STICKY;}
        if(snapshot){stopSelf();return START_NOT_STICKY;}
        if(starting||child!=null)return START_NOT_STICKY;
        starting=true;failure=null;
        getSystemService(NotificationManager.class).createNotificationChannel(new NotificationChannel(CHANNEL,"Phone server",NotificationManager.IMPORTANCE_LOW));
        getSystemService(NotificationManager.class).createNotificationChannel(new NotificationChannel("locat_new_chat","New messages",NotificationManager.IMPORTANCE_DEFAULT));
        startForeground(ID,notification("Starting local server…"));
        timer.post(batteryCheck);
        String ip=intent.getStringExtra("wifi");
        new Thread(()->launch(ip),"locat-host").start();
        return START_NOT_STICKY;
    }
    static synchronized File install(android.content.Context context) throws Exception {
        File dir=new File(context.getFilesDir(),"core-"+context.getPackageManager().getPackageInfo(context.getPackageName(),0).lastUpdateTime);
        File complete=new File(dir,".complete");
        if(complete.isFile())return dir;
        dir.mkdirs();
        try(ZipInputStream zip=new ZipInputStream(context.getAssets().open("locat-core.zip"))){
            ZipEntry e;
            byte[] buf=new byte[65536];
            while((e=zip.getNextEntry())!=null){
                if(e.isDirectory())continue;
                File f=new File(dir,e.getName());
                if(!f.getCanonicalPath().startsWith(dir.getCanonicalPath()+"/"))throw new IOException("Invalid archive");
                f.getParentFile().mkdirs();
                try(OutputStream out=new FileOutputStream(f)){
                    int n;while((n=zip.read(buf))!=-1)out.write(buf,0,n);
                }
            }
        }
        if(!new File(dir,"dist/index.html").isFile()||!new File(dir,"server/index.mjs").isFile())throw new IOException("Missing assets");
        complete.createNewFile();
        return dir;
    }
    private void configureWifi(Map<String,String> env,File data,String ip) throws Exception{
        if(!ip.matches("192[.]168[.][0-9]{1,3}[.][0-9]{1,3}"))throw new IOException("Invalid Wi-Fi address");
        File pem=new File(data,ip+".pem");
        HeldCertificate cert;
        if(pem.isFile()){
            cert=HeldCertificate.decode(new String(Files.readAllBytes(pem.toPath()),StandardCharsets.US_ASCII));
        }else{
            cert=new HeldCertificate.Builder().commonName(ip).addSubjectAlternativeName(ip).duration(365,TimeUnit.DAYS).build();
            Files.write(pem.toPath(),(cert.certificatePem()+cert.privateKeyPkcs8Pem()).getBytes(StandardCharsets.US_ASCII));
        }
        cert.certificate().checkValidity();
        StringBuilder hex=new StringBuilder();
        for(byte b:MessageDigest.getInstance("SHA-256").digest(cert.certificate().getEncoded()))hex.append(String.format(Locale.ROOT,"%02X",b));
        fingerprint=hex.toString().replaceAll("(.{4})(?!$)","$1:");
        env.put("LOCAT_HOME_HTTPS",ip);
        env.put("LOCAT_HOME_KEY",pem.getAbsolutePath());
        env.put("LOCAT_HOME_CERT",pem.getAbsolutePath());
    }
    private void launch(String ip){
        String stage="unpacking server";
        try{
            File root=install(this),data=new File(getFilesDir(),"accounts");
            data.mkdirs();
            String lib=getApplicationInfo().nativeLibraryDir;
            ProcessBuilder builder=new ProcessBuilder(lib+"/liblocatnode.so","server/index.mjs").directory(root);
            Map<String,String> env=builder.environment();
            env.put("LD_LIBRARY_PATH",lib);
            env.put("HOME",data.getAbsolutePath());
            env.put("TMPDIR",getCacheDir().getAbsolutePath());
            env.put("LOCAT_DATABASE_FILE",new File(data,"locat.sqlite").getAbsolutePath());
            env.put("LOCAT_STATIC_DIR",new File(root,"dist").getAbsolutePath());
            env.put("LOCAT_HOST","127.0.0.1");env.put("LOCAT_PORT","18790");
            env.put("LOCAT_LAN_DISCOVERY","0");env.put("LOCAT_LAN_MODE","0");
            env.put("LOCAT_REQUIRE_SETUP","1");env.put("LOCAT_EMBEDDED_PHONE","1");
            if(ip!=null){stage="preparing Wi-Fi certificate";configureWifi(env,data,ip);}
            stage="starting ARM64 runtime";
            builder.redirectErrorStream(true);
            synchronized(this){if(stopping)return;child=builder.start();hostProcess=child;}
            stage="opening database or listener";
            try(BufferedReader reader=new BufferedReader(new InputStreamReader(child.getInputStream(),StandardCharsets.UTF_8))){
                String line;
                while((line=reader.readLine())!=null){
                    if(line.startsWith("LOCAT_STATS ")&&!stopping){
                        try{
                            org.json.JSONObject sample=new org.json.JSONObject(line.substring(12));
                            org.json.JSONObject devices=sample.getJSONObject("devices");
                            StringBuilder detail=new StringBuilder();
                            Iterator<String> keys=devices.keys();
                            while(keys.hasNext()){String os=keys.next();detail.append(os).append(" × ").append(devices.getInt(os)).append("  ");}
                            metrics="Uptime  "+android.text.format.DateUtils.formatElapsedTime(sample.getLong("seconds"))
                                +"\nCPU  "+sample.getInt("cpu")+"% of one core   ·   RAM  "+sample.getInt("ram")+" MiB"
                                +"\nSessions · last 90 s   "+recent+"\n"+detail;
                        }catch(Exception ignored){}
                    }
                    if(line.matches("LOCAT_COUNT [0-9]{1,4}"))recent=Integer.parseInt(line.substring(12));
                    if("LOCAT_MESSAGE".equals(line)&&!visible&&!stopping){
                        NotificationManager manager=getSystemService(NotificationManager.class);
                        if(manager.areNotificationsEnabled()){
                            Intent inbox=new Intent(this,MainActivity.class).putExtra("host_inbox",true);
                            manager.notify(ID+1,new Notification.Builder(this,"locat_new_chat")
                                .setSmallIcon(R.mipmap.ic_launcher).setContentTitle("Locat")
                                .setContentText("New message").setAutoCancel(true)
                                .setVisibility(Notification.VISIBILITY_PRIVATE)
                                .setContentIntent(PendingIntent.getActivity(this,ID+1,inbox,PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT))
                                .build());
                        }
                    }
                    if(!line.matches("LOCAT_READY ([0-9a-f]{64}|signed-in)"))continue;
                    synchronized(this){
                        if(stopping)return;
                        lan=ip==null?null:"https://"+ip+":18443";
                        url=ORIGIN+(line.endsWith("signed-in")?"":"/server#host="+line.substring(12));
                        getSharedPreferences("phone-host",MODE_PRIVATE).edit().putBoolean("stopped",false).apply();
                        starting=false;stage="running server";AutoBackup.tick(getApplicationContext());
                        getSystemService(NotificationManager.class).notify(ID,notification(ip==null?"This phone only":"Private Wi-Fi · "+ip));
                    }
                }
            }
        }catch(Exception ignored){ /* Never log the setup ticket or Node output. */ }
        finally{
            if(!stopping){failure="Server stopped while "+stage+". Check storage and try phone-only mode.";shutdown();}
        }
    }
    private synchronized void shutdown(){
        timer.removeCallbacks(batteryCheck);
        getSharedPreferences("phone-host",MODE_PRIVATE).edit().putBoolean("stopped",true).apply();
        stopping=true;metrics="";recent=0;url=null;lan=null;fingerprint=null;starting=false;
        if(child!=null&&child.isAlive()){
            Process old=child;
            old.destroy();
            new Thread(()->{try{if(!old.waitFor(5,TimeUnit.SECONDS))old.destroyForcibly();}catch(InterruptedException ignored){Thread.currentThread().interrupt();}}).start();
        }
        stopForeground(STOP_FOREGROUND_REMOVE);stopSelf();
    }
    @Override public void onTimeout(int startId,int fgsType){shutdown();}
    @Override public void onDestroy(){shutdown();super.onDestroy();}
}

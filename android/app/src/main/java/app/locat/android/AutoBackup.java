package app.locat.android;
import android.content.*;
import android.security.keystore.*;
import android.util.Base64;
import java.io.*;
import java.util.*;
import java.security.KeyStore;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

final class AutoBackup {
    private static final String ALIAS="locat.backup.schedule";
    static volatile boolean working;
    static SharedPreferences prefs(Context c){return c.getSharedPreferences("backup-plan",0);}
    static File dir(Context c){return new File(c.getNoBackupFilesDir(),"scheduled");}
    static File[] files(Context c){
        File[] rows=dir(c).listFiles(f->f.isFile()&&f.getName().matches("[0-9]{13}-[a-f0-9-]{36}[.]locatdb"));
        if(rows==null)return new File[0];
        Arrays.sort(rows,Collections.reverseOrder());
        return rows;
    }
    static synchronized void configure(Context c,String pass,int hours,int keep)throws Exception{
        if(working||pass.length()<12||pass.length()>256||keep<1||keep>30||hours<1)throw new IOException();
        KeyStore ks=KeyStore.getInstance("AndroidKeyStore");ks.load(null);
        if(!ks.containsAlias(ALIAS)){
            KeyGenerator gen=KeyGenerator.getInstance("AES","AndroidKeyStore");
            gen.init(new KeyGenParameterSpec.Builder(ALIAS,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
                    .setKeySize(256).setBlockModes("GCM").setEncryptionPaddings("NoPadding").build());
            gen.generateKey();
        }
        Cipher box=Cipher.getInstance("AES/GCM/NoPadding");
        box.init(Cipher.ENCRYPT_MODE,ks.getKey(ALIAS,null));
        String value=Base64.encodeToString(box.getIV(),2)+"."+Base64.encodeToString(box.doFinal(pass.getBytes(StandardCharsets.UTF_8)),2);
        if(!prefs(c).edit().putString("secret",value).putInt("hours",hours).putInt("keep",keep).putLong("next",0).commit())throw new IOException();
        tick(c.getApplicationContext());
    }
    static synchronized void disable(Context c){
        prefs(c).edit().remove("secret").apply();
        try{KeyStore ks=KeyStore.getInstance("AndroidKeyStore");ks.load(null);ks.deleteEntry(ALIAS);}catch(Exception ignored){}
    }
    static synchronized void tick(Context c){
        SharedPreferences plan=prefs(c);
        if(working||PhoneHostService.snapshot||PhoneHostService.url==null||!plan.contains("secret")||plan.getLong("next",0)>System.currentTimeMillis())return;
        working=true;
        new Thread(()->{
            try{
                if(c.getFilesDir().getUsableSpace()<256L*1024*1024)throw new IOException();
                KeyStore ks=KeyStore.getInstance("AndroidKeyStore");ks.load(null);
                String[] parts=plan.getString("secret","").split("[.]");
                Cipher box=Cipher.getInstance("AES/GCM/NoPadding");
                box.init(Cipher.DECRYPT_MODE,ks.getKey(ALIAS,null),new GCMParameterSpec(128,Base64.decode(parts[0],0)));
                String pass=new String(box.doFinal(Base64.decode(parts[1],0)),StandardCharsets.UTF_8);
                dir(c).mkdirs();
                File result=new File(dir(c),System.currentTimeMillis()+"-"+UUID.randomUUID()+".locatdb");
                PhoneArchive.exportLive(c,result,pass);
                long now=System.currentTimeMillis();
                plan.edit().putLong("next",now+plan.getInt("hours",24)*3600000L).putLong("last",now).putBoolean("failed",false).apply();
                File[] copies=files(c);
                int retained=1;
                for(File f:copies)if(!result.equals(f)&&retained++>=plan.getInt("keep",7))f.delete();
                Replica.mirror(c,result);
            }catch(Exception failure){
                plan.edit().putBoolean("failed",true).putLong("next",System.currentTimeMillis()+900000).apply();
            }finally{working=false;}
        },"scheduled-snapshot").start();
    }
    static synchronized int cleanup(Context c)throws Exception{
        File current=PhoneHostService.install(c);
        File[] old=c.getFilesDir().listFiles(f->f.getName().matches("core-[0-9]+")&&!f.equals(current));
        int count=0;
        if(old!=null)for(File f:old){remove(f);count++;}
        return count;
    }
    private static void remove(File file)throws IOException{
        if(!Files.isSymbolicLink(file.toPath())&&file.isDirectory()){
            File[] children=file.listFiles();
            if(children==null)throw new IOException();
            for(File child:children)remove(child);
        }
        Files.deleteIfExists(file.toPath());
    }
}

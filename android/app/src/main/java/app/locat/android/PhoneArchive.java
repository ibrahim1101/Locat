package app.locat.android;

import android.content.Context;
import android.net.Uri;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;

final class PhoneArchive {
    private static void copy(InputStream in,OutputStream out)throws IOException{
        if(in==null||out==null)throw new IOException("Document unavailable");
        long total=0;
        byte[] buffer=new byte[65536];
        int n;
        while((n=in.read(buffer))!=-1){
            total+=n;
            if(total>64L*1024*1024+56)throw new IOException("Archive too large");
            out.write(buffer,0,n);
        }
    }
    static void run(Context ctx,Uri uri,boolean restore,String password)throws Exception{
        Process old=PhoneHostService.hostProcess;
        if(old!=null&&old.isAlive())throw new IOException("Stop the server first");
        File core=PhoneHostService.install(ctx);
        File db=new File(ctx.getFilesDir(),"accounts");
        File archive=new File(ctx.getCacheDir(),java.util.UUID.randomUUID()+".locatdb");
        String lib=ctx.getApplicationInfo().nativeLibraryDir;
        try{
            if(restore){
                try(InputStream input=ctx.getContentResolver().openInputStream(uri);OutputStream out=new FileOutputStream(archive)){copy(input,out);}
            }
            ProcessBuilder worker=new ProcessBuilder(lib+"/liblocatnode.so","server/phoneBackup.mjs",restore?"restore":"export",db.getAbsolutePath(),archive.getAbsolutePath()).directory(core);
            worker.environment().put("LD_LIBRARY_PATH",lib);
            worker.environment().put("TMPDIR",ctx.getCacheDir().getAbsolutePath());
            worker.environment().put("HOME",ctx.getFilesDir().getAbsolutePath());
            Process child=worker.start();
            try{
                try(OutputStream out=child.getOutputStream()){out.write(JSONObject.quote(password).getBytes(StandardCharsets.UTF_8));}
                if(!child.waitFor(90,TimeUnit.SECONDS)||child.exitValue()!=0)throw new IOException("Backup operation failed");
            }finally{if(child.isAlive())child.destroyForcibly();}
            if(!restore){
                try(InputStream input=new FileInputStream(archive);OutputStream out=ctx.getContentResolver().openOutputStream(uri,"wt")){copy(input,out);}
            }
        }finally{archive.delete();}
    }
}

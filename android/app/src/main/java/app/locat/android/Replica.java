package app.locat.android;
import android.content.*;
import android.net.Uri;
import android.provider.DocumentsContract;
import java.io.*;
import java.security.MessageDigest;

final class Replica {
    static final int FLAGS=Intent.FLAG_GRANT_READ_URI_PERMISSION|Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
    static synchronized boolean set(Context c,Uri tree){
        if(AutoBackup.working)return false;
        SharedPreferences p=AutoBackup.prefs(c);
        String old=p.getString("tree",null);
        try{
            if(tree!=null)c.getContentResolver().takePersistableUriPermission(tree,FLAGS);
            if(!p.edit().putString("tree",tree==null?null:tree.toString()).remove("copied").remove("copyError").commit())return false;
            if(old!=null&&!Uri.parse(old).equals(tree)){
                try{c.getContentResolver().releasePersistableUriPermission(Uri.parse(old),FLAGS);}catch(SecurityException ignored){}
            }
            return true;
        }catch(Exception e){return false;}
    }
    static void mirror(Context c,File file){
        SharedPreferences p=AutoBackup.prefs(c);
        String path=p.getString("tree",null);
        if(path==null)return;
        ContentResolver resolver=c.getContentResolver();
        try{
            Uri tree=Uri.parse(path);
            Uri parent=DocumentsContract.buildDocumentUriUsingTree(tree,DocumentsContract.getTreeDocumentId(tree));
            Uri dest=DocumentsContract.createDocument(resolver,parent,"application/octet-stream",file.getName()+".partial");
            if(dest==null)throw new IOException();
            byte[] expected;
            try(InputStream in=new FileInputStream(file);OutputStream out=resolver.openOutputStream(dest,"w")){
                if(out==null)throw new IOException();
                expected=digest(in,out,file.length());
            }
            try(InputStream in=resolver.openInputStream(dest)){
                if(!MessageDigest.isEqual(expected,digest(in,null,file.length())))throw new IOException();
            }
            if(DocumentsContract.renameDocument(resolver,dest,file.getName())==null)throw new IOException();
            p.edit().putLong("copied",System.currentTimeMillis()).putBoolean("copyError",false).apply();
        }catch(Exception e){p.edit().putBoolean("copyError",true).apply();}
    }
    private static byte[] digest(InputStream in,OutputStream out,long remaining)throws Exception{
        MessageDigest hash=MessageDigest.getInstance("SHA-256");
        byte[] bytes=new byte[65536];
        for(int n;(n=in.read(bytes))!=-1;){
            if((remaining-=n)<0||n==0)throw new IOException();
            hash.update(bytes,0,n);
            if(out!=null)out.write(bytes,0,n);
        }
        if(remaining!=0)throw new IOException();
        return hash.digest();
    }
}

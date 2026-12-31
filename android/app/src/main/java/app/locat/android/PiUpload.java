package app.locat.android;

import java.io.*;
import java.net.URL;
import java.security.MessageDigest;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import javax.net.ssl.*;

final class PiUpload {
    static String[] parse(String input)throws IOException{
        String[] parts=input.trim().split("\\s+");
        if(parts.length!=4||!"LC1".equals(parts[0])||!parts[2].matches("[a-f0-9]{64}")||!parts[3].matches("[a-f0-9]{64}"))throw new IOException();
        String[] ip=parts[1].split("[.]",-1);
        if(ip.length!=4)throw new IOException();
        for(String segment:ip)if(!segment.matches("0|[1-9][0-9]{0,2}")||Integer.parseInt(segment)>255)throw new IOException();
        int a=Integer.parseInt(ip[0]),b=Integer.parseInt(ip[1]);
        if(!(a==10||a==127||a==192&&b==168||a==172&&b>=16&&b<=31||a==100&&b>=64&&b<=127))throw new IOException();
        return parts;
    }
    private static String hex(byte[] data){
        StringBuilder result=new StringBuilder();
        for(byte b:data)result.append(Integer.toHexString(256+(b&255)).substring(1));
        return result.toString();
    }
    static void send(String input,File file)throws Exception{
        String[] p=parse(input);
        if(file.length()<=56||file.length()>67108920L)throw new IOException();
        MessageDigest digest=MessageDigest.getInstance("SHA-256");
        byte[] buffer=new byte[65536];
        try(DataInputStream in=new DataInputStream(new FileInputStream(file))){
            if(in.readLong()!=0x4c4f434154444231L)throw new IOException();
            digest.update("LOCATDB1".getBytes("US-ASCII"));
            for(int n;(n=in.read(buffer))!=-1;)digest.update(buffer,0,n);
        }
        String hash=hex(digest.digest());
        SSLContext tls=SSLContext.getInstance("TLS");
        tls.init(null,new TrustManager[]{new X509TrustManager(){
            public X509Certificate[] getAcceptedIssuers(){return new X509Certificate[0];}
            public void checkClientTrusted(X509Certificate[] c,String t)throws CertificateException{throw new CertificateException();}
            public void checkServerTrusted(X509Certificate[] c,String t)throws CertificateException{
                if(c==null||c.length==0)throw new CertificateException();
                c[0].checkValidity();
                try{
                    if(!hex(MessageDigest.getInstance("SHA-256").digest(c[0].getEncoded())).equals(p[2]))throw new CertificateException();
                }catch(java.security.NoSuchAlgorithmException e){throw new CertificateException(e);}
            }
        }},null);
        HttpsURLConnection conn=(HttpsURLConnection)new URL("https://"+p[1]+":19443/snapshot").openConnection(java.net.Proxy.NO_PROXY);
        try{
            conn.setSSLSocketFactory(tls.getSocketFactory());
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(10000);conn.setReadTimeout(30000);
            conn.setRequestMethod("POST");conn.setDoOutput(true);
            conn.setFixedLengthStreamingMode(file.length());
            conn.setRequestProperty("Content-Type","application/octet-stream");
            conn.setRequestProperty("Authorization","Bearer "+p[3]);
            conn.setRequestProperty("X-Locat-SHA256",hash);
            try(InputStream in=new FileInputStream(file);OutputStream out=conn.getOutputStream()){
                for(int n;(n=in.read(buffer))!=-1;)out.write(buffer,0,n);
            }
            if(conn.getResponseCode()!=201||!hash.equals(conn.getHeaderField("X-Locat-SHA256")))throw new IOException();
        }finally{conn.disconnect();}
    }
}

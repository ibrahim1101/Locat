package app.locat.android;
import java.io.*;
public class UploadCheck {
 public static void main(String[] args)throws Exception{
 String pair=new BufferedReader(new InputStreamReader(System.in)).readLine();
 File file=new File(args[0]);
 PiUpload.send(pair,file);
 PiUpload.send(pair,file);
 String[] p=pair.split(" ");
 for(int i:new int[]{2,3}){
 String old=p[i];p[i]="0".repeat(64);
 try{PiUpload.send(String.join(" ",p),file);throw new AssertionError();}catch(IOException expected){}
 p[i]=old;
 }
 System.out.println("TLS upload, duplicate receipt, wrong pin and token checks passed");
 }
}

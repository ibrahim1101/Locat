package app.locat.android;
import android.webkit.WebView;
import android.security.keystore.*;
import android.util.Base64;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import java.security.KeyStore;
import java.util.*;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONObject;

final class StoreKeys {
 static void attach(WebView web) {
  if(android.os.Build.VERSION.SDK_INT<30 || !WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER))return;
  WebViewCompat.addWebMessageListener(web,"LocatKeys",Collections.singleton(PhoneHostService.ORIGIN),(view,msg,origin,main,reply)->{
   if(!main || PhoneHostService.url==null || !PhoneHostService.ORIGIN.equals(origin.toString()))return;
   String id="";
   try {
    JSONObject req=new JSONObject(msg.getData());
    id=req.getString("id");
    String scope=req.getString("scope"),op=req.getString("op");
    if(!scope.matches("[a-f0-9]{64}"))throw new Exception();
    String alias="locat.store."+scope;
    KeyStore store=KeyStore.getInstance("AndroidKeyStore");store.load(null);
    android.content.SharedPreferences data=view.getContext().getSharedPreferences("wrapped",0);
    String result="ok";
    if("forget".equals(op)){
     store.deleteEntry(alias);data.edit().remove(alias).apply();
    }else if("exists".equals(op)){
     result=store.containsAlias(alias)&&data.contains(alias)?"yes":"no";
    }else{
     Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
     if("save".equals(op)){
      KeyGenerator gen=KeyGenerator.getInstance("AES","AndroidKeyStore");
      gen.init(new KeyGenParameterSpec.Builder(alias,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
       .setKeySize(256).setBlockModes("GCM").setEncryptionPaddings("NoPadding").setUserAuthenticationRequired(true)
       .setUserAuthenticationParameters(20,KeyProperties.AUTH_BIOMETRIC_STRONG|KeyProperties.AUTH_DEVICE_CREDENTIAL).build());
      cipher.init(Cipher.ENCRYPT_MODE,gen.generateKey());
      byte[] raw=Base64.decode(req.getString("value"),0);
      if(raw.length!=32)throw new Exception();
      byte[] sealed=cipher.doFinal(raw);Arrays.fill(raw,(byte)0);
      if(!data.edit().putString(alias,Base64.encodeToString(cipher.getIV(),2)+"."+Base64.encodeToString(sealed,2)).commit())throw new Exception();
     }else if("load".equals(op)){
      String[] pair=data.getString(alias,"").split("[.]");
      cipher.init(Cipher.DECRYPT_MODE,store.getKey(alias,null),new GCMParameterSpec(128,Base64.decode(pair[0],0)));
      byte[] raw=cipher.doFinal(Base64.decode(pair[1],0));result=Base64.encodeToString(raw,2);Arrays.fill(raw,(byte)0);
     }else throw new Exception();
    }
    reply.postMessage(new JSONObject().put("id",id).put("result",result).toString());
   } catch(Exception failure){reply.postMessage("{\"id\":"+JSONObject.quote(id)+"}");}
  });
 }
}

import type {PrivateConfig} from '../../shared/privateStore.mjs';
import {requestBiometricUnlock} from './biometricLock';
import {encodeBase64,decodeBase64,type PrivateScope} from './privateStoreCrypto';
type Bridge={postMessage:(s:string)=>void;onmessage?:(e:{data:string})=>void};
const bridge=(window as Window & {LocatKeys?:Bridge}).LocatKeys;
export const shortcutAvailable=!!bridge;
const pending=new Map<string,(s?:string)=>void>();
if(bridge)bridge.onmessage=e=>{const {id,result}=JSON.parse(e.data);pending.get(id)?.(result);};
export async function shortcut(scope:PrivateScope,config:PrivateConfig,op:'exists'|'forget'|'save'|'load',raw?:Uint8Array){
 const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([scope.userId,scope.module,config.storeId,config.salt,config.wrappedKey.data])));
 const name=Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('');
 const id=crypto.randomUUID();
 return new Promise<string>((resolve,reject)=>{
  const timer=setTimeout(()=>pending.get(id)?.(),3000);
  pending.set(id,result=>{clearTimeout(timer);pending.delete(id);if(result)resolve(result);else reject(Error('Device key unavailable. Use your passphrase.'));});
  bridge?.postMessage(JSON.stringify({id,scope:name,op,value:raw?encodeBase64(raw):undefined}));
 });
}
export async function deviceKey(scope:PrivateScope,config:PrivateConfig,fresh:boolean){
 if(!fresh)await requestBiometricUnlock('Unlock '+scope.module);
 const raw=decodeBase64(await shortcut(scope,config,'load'));
 try{return await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt']);}finally{raw.fill(0);}
}

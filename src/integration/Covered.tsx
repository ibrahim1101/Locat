import {useEffect,useRef,useState} from 'react';
import {Button} from '../ui';
import {accountRequest} from './accountRequest';
import {requestBiometricUnlock} from './biometricLock';
import {decodeBase64} from './privateStoreCrypto';
import {covered} from './privateText';
export function Covered({text,owner,peer,mine}:{text:string;owner:string;peer:string;mine:boolean}){
 const match=covered.exec(text)!;
 const [plain,set]=useState(''),[error,warn]=useState(''),[busy,wait]=useState(false),[left,count]=useState<number>();
 const epoch=useRef(0);
 useEffect(()=>{const hide=()=>{epoch.current++;set('');};document.addEventListener('visibilitychange',hide);return()=>{hide();document.removeEventListener('visibilitychange',hide);};},[]);
 useEffect(()=>{if(plain){const t=setTimeout(()=>set(''),15000);return()=>clearTimeout(t);}},[plain]);
 async function open(){
  const attempt=epoch.current;wait(true);warn('');
  try{
   await requestBiometricUnlock('View private text');
   if(document.hidden||attempt!==epoch.current)return;
   const key=await crypto.subtle.importKey('raw',decodeBase64(match[3]),'AES-GCM',false,['decrypt']);
   const result=await accountRequest('/api/covered',owner,{op:'reveal',peer,id:match[2]});
   count(result.remaining);
   const payload=decodeBase64(result.payload);
   const data=await crypto.subtle.decrypt({name:'AES-GCM',iv:payload.slice(0,12)},key,payload.slice(12));
   if(!document.hidden&&attempt===epoch.current)set(new TextDecoder().decode(data));
  }catch(e){warn(e instanceof Error?e.message:'View unavailable');}finally{wait(false);}
 }
 return <div className="rounded-2xl bg-s2 p-3 text-sm hairline">{mine?'🔒 Sent privately · '+match[1]+' views':plain?<><p className="whitespace-pre-wrap break-words">{plain}</p><Button onClick={()=>set('')}>Hide now</Button></>:<Button disabled={busy||left===0} onClick={()=>void open()}>{left===0?'No views left':'🔒 Unlock · 15 seconds'+(left===undefined?'':' · '+left+' left')}</Button>}{error&&<p role="alert">{error}</p>}</div>;
}

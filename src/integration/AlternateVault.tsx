import {useEffect,useState,useRef} from 'react';
import {Screen} from '../layouts/Screen';
import {Button,TextField} from '../ui';
import {encodeBase64,decodeBase64} from './privateStoreCrypto';

export function AlternateVault({owner,close}:{owner:string;close:()=>void}){
 const slot='locat.secondary.'+owner;
 const [pin,enter]=useState(''),[repeat,confirm]=useState(''),[notes,list]=useState<string[]>([]),[text,type]=useState(''),[error,warn]=useState(''),[busy,wait]=useState(false);
 const [key,set]=useState<CryptoKey>();
 const epoch=useRef(0);
 const saved=localStorage.getItem(slot);
 useEffect(()=>{
  const lock=()=>{epoch.current++;set(undefined);enter('');confirm('');list([]);type('');};
  const hidden=()=>{if(document.hidden)lock();};
  const timer=setInterval(lock,300000);
  document.addEventListener('visibilitychange',hidden);
  return()=>{clearInterval(timer);document.removeEventListener('visibilitychange',hidden);lock();};
 },[]);
 async function write(k:CryptoKey,values:string[],salt:string){
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:new TextEncoder().encode(slot)},k,new TextEncoder().encode(JSON.stringify(values)));
  localStorage.setItem(slot,JSON.stringify({salt,iv:encodeBase64(iv),data:encodeBase64(new Uint8Array(data))}));
 }
 async function submit(){
  const version=epoch.current;wait(true);warn('');
  try{
   const record=saved?JSON.parse(saved):{salt:encodeBase64(crypto.getRandomValues(new Uint8Array(16)))};
   if(key){
    const values=[...notes,text];await write(key,values,record.salt);
    if(version===epoch.current){list(values);type('');}return;
   }
   if(!/^\d{6,16}$/.test(pin)||(!saved&&pin!==repeat)){warn('Enter a matching 6–16 digit PIN.');return;}
   const material=await crypto.subtle.importKey('raw',new TextEncoder().encode(pin),'PBKDF2',false,['deriveKey']);
   const k=await crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',iterations:600000,salt:decodeBase64(record.salt)},material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
   let values:string[]=[];
   if(saved)values=JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:decodeBase64(record.iv),additionalData:new TextEncoder().encode(slot)},k,decodeBase64(record.data))));
   else if(version===epoch.current)await write(k,values,record.salt);
   if(version===epoch.current){set(k);list(values);}
  }catch{warn('Check your PIN and device storage.');}finally{enter('');confirm('');wait(false);}
 }
 return <Screen title="Vault" actions={<Button onClick={close}>Close</Button>}>
  <form className="mx-auto max-w-md space-y-4 rounded-2xl p-5 surface-card" onSubmit={e=>{e.preventDefault();void submit();}}>
  {key?<>{notes.map((note,i)=><p className="break-words rounded-xl bg-s2 p-3" key={i}>{note}</p>)}<TextField label="Note" value={text} required maxLength={2000} onChange={e=>type(e.target.value)}/></>:<>
  {!saved&&<p className="text-sm text-ink-2">Set up a separate local notes vault. Use a unique PIN. These notes stay on this device and are excluded from server backups.</p>}
  <TextField label="Vault PIN" value={pin} reveal inputMode="numeric" autoComplete="off" onChange={e=>enter(e.target.value)}/>
  {!saved&&<TextField label="Repeat PIN" value={repeat} reveal inputMode="numeric" onChange={e=>confirm(e.target.value)}/>}</>}
  {error&&<p role="alert">{error}</p>}<Button block type="submit" disabled={busy}>{key?'Save note':saved?'Unlock':'Create PIN'}</Button>
  </form></Screen>;
}

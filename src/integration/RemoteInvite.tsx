import {useEffect,useMemo,useState} from 'react';
import {encodeQrMatrix} from '@/lib/qrCode';
import {Button,TextField} from '../ui';
import type {BrowserLinkClient} from './linkClient';
import type {RemoteSession} from './remoteSession';

const alphabet='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const makeCode=()=>Array.from(crypto.getRandomValues(new Uint8Array(24)),n=>alphabet[n&31]).join('');
async function material(code:string){
 const bytes=new TextEncoder().encode(code);
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('');
 const key=await crypto.subtle.importKey('raw',bytes,'HKDF',false,['deriveKey']);
 return {digest,key};
}
export function RemoteInvite({client,sessions,remember,refresh,disabled,host}:{client:BrowserLinkClient;sessions:RemoteSession[];remember:(id:string,key:CryptoKey)=>void;refresh:()=>Promise<void>;disabled:boolean;host:boolean}){
 const [issued,setIssued]=useState<{pairId:string;code:string;expiresAt:number}|null>(null);
 const [value,setValue]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const [now,setNow]=useState(Date.now);
 useEffect(()=>{
  if(!issued)return;
  const tick=setInterval(()=>setNow(Date.now()),1000);
  return ()=>clearInterval(tick);
 },[issued]);
 const used=issued&&sessions.some(s=>s.pairId===issued.pairId);
 const live=issued&&!used&&issued.expiresAt>now;
 async function action(kind:'invite'|'redeem'|'cancel'){
  if(busy)return;
  setBusy(true);setMessage('');
  try{
   if(kind==='cancel'){await client.request('remote/cancel-invite',{pairId:issued?.pairId});setIssued(null);return;}
   const rawInput=value.trim().startsWith('locat://remote')?new URL(value.trim()).searchParams.get('code')??'':value;
   const code=kind==='invite'?makeCode():rawInput.replace(/[-\s]/g,'').toUpperCase();
   if(code.length!==24||[...code].some(c=>!alphabet.includes(c)))throw Error('Enter the 24 characters from the host.');
   const {digest,key}=await material(code);
   const result=await client.request('remote/'+kind,{digest});
   if(kind==='invite'){
    remember(result.pairId,key);setNow(Date.now());setIssued({...result,code});
   }else{
    remember(result.session.pairId,key);setValue('');setMessage('Request sent. Wait for the host to approve, then choose Connect as viewer below.');await refresh();
   }
  }catch(e){setMessage(e instanceof Error?e.message:'Invitation unavailable');}
  finally{setBusy(false);}
 }
 const qrMatrix=useMemo(()=>live&&issued?encodeQrMatrix(`locat://remote?code=${issued.code}`):null,[live,issued]);
 useEffect(()=>{
  const onQr=(e:Event)=>{const code=(e as CustomEvent<string>).detail;if(code)setValue(code);};
  window.addEventListener('locat-remote-qr',onQr);
  return ()=>window.removeEventListener('locat-remote-qr',onQr);
 },[]);
 if(!window.isSecureContext)return <p className="text-sm text-warn">Use HTTPS or the paired local connection for guest invitations.</p>;
 return <section className="space-y-3 rounded-2xl p-5 surface-card">
  <h2 className="font-semibold">Connect another account</h2>
  {host&&<div className="space-y-3">
   {live&&issued?<><div className="flex flex-wrap items-center gap-3"><code className="select-all break-all font-mono text-ember">{issued.code.match(/.{4}/g)?.join('-')}</code>
    <span className="text-xs text-ink-3">{Math.ceil((issued.expiresAt-now)/1000)} s remaining</span>
    <Button disabled={busy} onClick={()=>void action('cancel')}>Cancel code</Button></div>
    {qrMatrix&&<div className="inline-block rounded-xl bg-white p-2"><svg width={qrMatrix.length*3} height={qrMatrix.length*3} viewBox={`0 0 ${qrMatrix.length} ${qrMatrix.length}`} role="img" aria-label="Remote invite QR code">{qrMatrix.map((row,y)=>row.map((cell,x)=>cell?<rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill="#0A0A0B"/>:null))}</svg></div>}</>:
    <Button disabled={disabled||busy} onClick={()=>void action('invite')}>Generate one-time code &amp; QR</Button>}
   {used&&<p className="text-xs text-ink-3">Code redeemed. Review the guest below.</p>}
  </div>}
  <form className="flex flex-wrap items-end gap-2" onSubmit={e=>{e.preventDefault();void action('redeem');}}>
   <TextField label="Host code" value={value} autoComplete="off" maxLength={36} spellCheck={false} onChange={e=>setValue(e.target.value)} className="min-w-0 flex-1"/>
   {/LocatAndroid/.test(navigator.userAgent)&&<Button type="button" variant="secondary" disabled={busy||disabled} onClick={()=>location.assign('locat-action://scan-remote-qr')}>Scan QR</Button>}
   <Button type="submit" variant="primary" disabled={busy||disabled||!value.trim()}>Request access</Button>
  </form>
  {message&&<p role="status" className="text-sm text-ink-2">{message}</p>}
 </section>;
}

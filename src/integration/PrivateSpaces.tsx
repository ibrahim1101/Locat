import {useEffect,useState,useRef,useCallback} from 'react';
import {Screen} from '../layouts/Screen';
import {Button,TextField} from '../ui';
import {useSession} from '../app/session';
import {PRIVATE_FILE_LIMIT,validateBackup,type PrivateBackup,type PrivateEntry} from '../../shared/privateStore.mjs';
import {spaceStore,type Space} from './spaceStore';
import {createPrivateStore,unlockPrivateStore,encryptPrivateEntry,decryptPrivateEntry,encodeBase64,decodeBase64} from './privateStoreCrypto';
import {download} from './localExport';

export default function PrivateSpaces(){
 const {user}=useSession();
 const [slot,choose]=useState(1);
 const owner=JSON.stringify(['locat.space.v1',user?.id??null,slot]);
 return <Screen title="Private Spaces" subtitle="Encrypted files on this device">
  <div className="mx-auto max-w-lg space-y-4">
   <div className="flex gap-2">{[1,2,3].map(n=><Button key={n} variant={slot===n?'primary':'ghost'} onClick={()=>choose(n)}>Space {n}</Button>)}</div>
   <SpaceFiles key={owner} owner={owner} slot={slot}/>
  </div>
 </Screen>;
}

type OpenSpace={row:Space,key:CryptoKey,entries:PrivateEntry[]};
function SpaceFiles({owner,slot}:{owner:string,slot:number}){
 const [active,show]=useState<OpenSpace>();
 const [phrase,enter]=useState(''),[repeat,confirm]=useState(''),[error,warn]=useState('');
 const [busy,wait]=useState(false),[exists,status]=useState<boolean>();
 const [pending,stage]=useState<File>();
 const input=useRef<HTMLInputElement>(null);
 const epoch=useRef(0);
 const scope={userId:owner,module:'vault' as const};
 const lock=useCallback(()=>{
  ++epoch.current;stage(undefined);show(undefined);enter('');confirm('');warn('');wait(false);
  const token=epoch.current;
  void spaceStore(owner).then(row=>{if(epoch.current===token)status(!!row);},()=>{if(epoch.current===token)warn('Device storage unavailable');});
 },[owner]);
 useEffect(()=>{
  let timer:number;
  const generation=epoch;
  const reset=()=>{clearTimeout(timer);timer=window.setTimeout(lock,300000);};
  const hide=()=>{if(document.hidden)lock();};
  const start=window.setTimeout(lock,0);
  reset();
  window.addEventListener('pointerdown',reset);
  window.addEventListener('keydown',reset);
  document.addEventListener('visibilitychange',hide);
  window.addEventListener('pagehide',lock);
  return ()=>{++generation.current;clearTimeout(start);clearTimeout(timer);window.removeEventListener('pointerdown',reset);window.removeEventListener('keydown',reset);document.removeEventListener('visibilitychange',hide);window.removeEventListener('pagehide',lock);};
 },[lock]);
 async function run(work:(token:number)=>Promise<void>){
  const token=++epoch.current;wait(true);warn('');
  try{await work(token);}catch{if(token===epoch.current)warn('Check the passphrase, file and available storage. If another window changed this space, reopen it.');}
  finally{if(token===epoch.current)wait(false);}
 }
 async function open(token:number,file?:File){
  const current=await spaceStore(owner);
  if(!!current!==exists||file&&current)throw Error();
  let backup:PrivateBackup,key:CryptoKey;
  if(file||current){
   if(file&&file.size>96*1024*1024)throw Error();
   backup=current?.backup??validateBackup(JSON.parse(await file!.text()),owner,'vault');
   key=await unlockPrivateStore(phrase,backup.config,scope);
  }else{
   if(phrase!==repeat)throw Error();
   const created=await createPrivateStore(phrase,scope);
   key=created.key;
   backup={format:'locat-ui3-private-backup-v1',config:created.config,scope,objects:[]};
  }
  const entries:PrivateEntry[]=[];
  for(const obj of backup.objects){
   if(token!==epoch.current)return;
   entries.push(await decryptPrivateEntry(key,backup.config,scope,obj.id,obj.envelope));
  }
  if(token!==epoch.current)return;
  const row=current??await spaceStore(owner,{next:backup});
  if(row&&token===epoch.current){
   const unlocked={row,key,entries};
   show(unlocked);status(true);enter('');confirm('');stage(undefined);
   if(current&&pending)await change(token,unlocked,pending);
  }
 }
 async function change(token:number,state:OpenSpace,file?:File,remove?:number){
  const {row:{backup,version},key}=state;
  const objects=backup.objects.filter((_,i)=>i!==remove);
  const entries=state.entries.filter((_,i)=>i!==remove);
  if(file){
   if(file.size>PRIVATE_FILE_LIMIT)throw Error();
   const id=crypto.randomUUID();
   const entry:PrivateEntry={kind:'file',name:file.name,folder:'',mime:file.type.slice(0,128),createdAt:Date.now(),bytes:file.size,data:encodeBase64(new Uint8Array(await file.arrayBuffer()))};
   objects.push({id,revision:1,envelope:await encryptPrivateEntry(key,backup.config,scope,id,entry)});
   entries.push(entry);
  }
  if(token!==epoch.current)return;
  const row=await spaceStore(owner,{expected:version,next:{...backup,objects}});
  if(row&&token===epoch.current)show({row,key,entries});
 }
 return <div className="surface-card rounded-2xl p-4 space-y-4">
  <input ref={input} hidden type="file" onChange={e=>{
   const file=e.target.files?.[0];e.target.value='';
   if(!file)return;
   if(active)void run(t=>change(t,active,file));
   else stage(file);
  }}/>
  {error&&<p role="alert">{error}</p>}
  {active?<><Button onClick={lock}>Lock now</Button>
   <Button disabled={busy} onClick={()=>input.current?.click()}>Add file · up to 2 MiB</Button>
   {active.entries.map((entry,i)=>entry.kind==='file'&&<div key={active.row.backup.objects[i].id} className="space-y-2">
    <p className="break-all">{entry.name}</p>
    <Button onClick={()=>download(decodeBase64(entry.data),entry.name,'application/octet-stream')}>Save decrypted copy</Button>
    <details><summary>Remove</summary><Button disabled={busy} onClick={()=>void run(t=>change(t,active,undefined,i))}>Permanently remove this file</Button></details>
   </div>)}
   <Button disabled={busy} onClick={()=>download(JSON.stringify(active.row.backup),'space-'+slot+'.json','application/json')}>Export encrypted backup</Button>
  </>:exists!==undefined&&<form className="space-y-3" onSubmit={e=>{e.preventDefault();void run(t=>open(t,exists?undefined:pending));}}>
   <TextField reveal label="Space passphrase" required minLength={15} autoComplete="off" value={phrase} onChange={e=>enter(e.target.value)}/>
   {!exists&&!pending&&<TextField reveal label="Repeat to create" required autoComplete="off" value={repeat} onChange={e=>confirm(e.target.value)}/>}
   <Button type="submit" disabled={busy}>{pending?(exists?'Unlock and import file':'Restore encrypted backup'):exists?'Unlock':'Create space'}</Button>
   {pending?<Button type="button" onClick={()=>stage(undefined)}>Cancel file selection</Button>:!exists&&<Button type="button" disabled={busy} onClick={()=>input.current?.click()}>Choose encrypted backup</Button>}
  </form>}
  <p className="text-sm text-ink-2">Locks when you leave or after five idle minutes. Clearing app data erases local spaces. Keep an encrypted backup and restore it under the same account and space number.</p>
 </div>;
}

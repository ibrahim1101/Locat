import { safeRandomUuid } from '../lib/uuid';
import {useEffect,useState} from 'react';
import {accountRequest} from './accountRequest';
import {mediaKind,type LocalMediaItem} from './localMediaStore';
import {safeMediaUrl} from './mediaSource';

import {folderGrants,type Folder} from './folderGrants';
export type CatalogSource={id:string;name:string;lastSeen:number;online:boolean;files:{key:string;name:string;size:number;kind:string}[]};
function publisherKey(){
 try{
  const previous=localStorage.getItem('locat-media-publisher');
  if(previous&&/^[a-f0-9-]{36}$/.test(previous))return previous;
  const key=safeRandomUuid();localStorage.setItem('locat-media-publisher',key);return key;
 }catch{return undefined;}
}
export function useDeviceSources(account:string,authenticated:boolean){
 const [linked,setLinked]=useState<LocalMediaItem[]>([]);
 const [catalog,setCatalog]=useState<CatalogSource[]>([]);
 const [sourceKey]=useState(publisherKey);
 const [peers,setPeers]=useState<LocalMediaItem[]>([]);
 const [sharing,setSharing]=useState(false);
 const [publisher,setPublisher]=useState('');
 const [message,setMessage]=useState('');
 const [scanning,setScanning]=useState(false);
 const [label,setLabel]=useState('My device');
 const [folders,setFolders]=useState<Folder[]>([]);
 const [pending,setPending]=useState<Folder[]>([]);
 const [resume,setResume]=useState(false);
 const [restoring,setRestoring]=useState(false);
 const picker=(window as Window & {showDirectoryPicker?:()=>Promise<Folder>}).showDirectoryPicker;
 async function save(next:Folder[],auto:boolean,name=label){
  try{await folderGrants(account,{folders:next,resume:auto,label:name});setResume(auto);return true;}
  catch{setMessage('Could not save folder permissions. Check local storage before closing Locat.');return false;}
 }
 useEffect(()=>{
  if(!picker||!window.indexedDB)return;
  let live=true;
  void folderGrants(account).then(async saved=>{
   if(!live||!saved?.folders.length)return;
   setRestoring(true);setLabel(saved.label);setResume(saved.resume);
   const granted:Folder[]=[],blocked:Folder[]=[];
   for(const dir of saved.folders){
    if(await dir.queryPermission({mode:'read'})==='granted')granted.push(dir);
    else blocked.push(dir);
   }
   if(!live)return;
   setPending(blocked);
   if(granted.length){
    const rows=await scan(granted,[],0);
    if(!live)return;
    setFolders(granted);setLinked(rows);
    if(authenticated&&saved.resume&&rows.length)setSharing(true);
   }
  }).catch(()=>{if(live)setMessage('A saved folder is unavailable. Reconnect the drive and reopen Locat.');}).finally(()=>{if(live)setRestoring(false);});
  return ()=>{live=false;};
 },[account,authenticated,picker]);
 async function link(selected?:File[],reconnect?:Folder){
  setMessage('');setScanning(true);
  try{
   const dir=selected?undefined:reconnect??await picker?.call(window);
   if(reconnect&&await reconnect.requestPermission({mode:'read'})!=='granted')throw Error('Folder permission was not granted.');
   if(dir&&typeof dir.isSameEntry==='function'){
    for(const current of folders)if(await current.isSameEntry(dir))throw Error('Folder already linked.');
   }
   const rows=await scan(dir?[dir]:[],selected??[],linked.length);
   if(!rows.length)throw Error('No supported media files found.');
   setLinked(old=>old.concat(rows));
   if(dir&&typeof dir.queryPermission==='function'){
    const remaining=pending.filter(entry=>entry!==dir);
    const next=[...folders,dir];
    setPending(remaining);setFolders(next);await save([...next,...remaining],false);
   }
  }catch(e){if(!(e instanceof DOMException&&e.name==='AbortError'))setMessage(e instanceof Error?e.message:'Could not read folder');}
  finally{setScanning(false);}
 }
 useEffect(()=>{
  if(!authenticated||!sharing||!linked.length)return;
  const url=new URL('/api/device-media/publish',location.origin);
  url.protocol=location.protocol==='https:'?'wss:':'ws:';
  let socket:WebSocket;
  let retry:number|undefined;
  let attempts=0;
  let active=true;
  function connect(){
  if(!active)return;
  const connection=new WebSocket(url);
  socket=connection;
  connection.onopen=()=>connection.send(JSON.stringify({account,sourceKey,label:label.trim(),files:linked.map(({name,size})=>({name,size}))}));
  connection.onmessage=async event=>{
   try{
    const {id,ticket,index,start,length}=JSON.parse(event.data);
    if(id){attempts=0;setMessage('');setPublisher(id);return;}
    const file=linked[index]?.file;
    if(!file||!Number.isSafeInteger(start)||start<0||!Number.isInteger(length)||length<1||length>524288||start+length>file.size)throw Error();
    const buffer=new Uint8Array(4+length);
    new DataView(buffer.buffer).setUint32(0,ticket);
    buffer.set(new Uint8Array(await file.slice(start,start+length).arrayBuffer()),4);
    if(active&&connection.readyState===WebSocket.OPEN)connection.send(buffer);
   }catch{connection.close();}
  };
  connection.onclose=()=>{
   if(!active)return;
   setPublisher('');
   if(attempts>=7){setSharing(false);setMessage('Could not reconnect. Check your sign-in and source drive, then resume sharing.');return;}
   setMessage('Connection interrupted. Reconnecting to the media server…');
   retry=window.setTimeout(connect,Math.min(60000,1000*2**attempts++));
  };
  }
  connect();
  const stop=()=>{active=false;window.clearTimeout(retry);socket?.close();};
  window.addEventListener('pagehide',stop);
  return ()=>{active=false;window.clearTimeout(retry);window.removeEventListener('pagehide',stop);socket?.close();};
 },[sharing,authenticated,account,linked,label,sourceKey]);
 useEffect(()=>{
  if(!authenticated||typeof fetch!=='function')return;
  const abort=new AbortController();
  async function refresh(){
   try{
    const data=await accountRequest('/api/device-media',account,undefined,abort.signal);
    if(!abort.signal.aborted&&Array.isArray(data.sources))setCatalog(data.sources);
    if(!abort.signal.aborted&&Array.isArray(data.items))setPeers(data.items.filter((item:LocalMediaItem)=>safeMediaUrl(item)&&!item.streamUrl?.startsWith('/api/device-media/'+publisher+'/')).map((item:LocalMediaItem)=>({...item,file:new Blob()})));
   }catch{if(!abort.signal.aborted)setPeers([]);}
  }
  void refresh();const timer=setInterval(refresh,10000);
  return ()=>{abort.abort();clearInterval(timer);};
 },[account,authenticated,publisher]);
 const saved=[...folders,...pending];
 return {linked,peers,catalog,link,hasPicker:!!picker,scanning:scanning||restoring,sharing,publisher,message,label,setLabel,pending,resume,
 canResume:folders.length>0&&pending.length===0,
 remember:(enabled:boolean)=>void save(saved,enabled),
 forget:()=>{setSharing(false);setPublisher('');setPending([]);setFolders([]);void save([],false);},
 toggle(){if(saved.length)void save(saved,!sharing&&resume);setMessage('');setPublisher('');setSharing(!sharing);},
 clear(){if(saved.length){setFolders([]);setPending([]);void save([],false);}setSharing(false);setPublisher('');setLinked([]);setMessage('');},
 unlink(id:string){if(saved.length){setFolders([]);setPending([]);void save([],false);setMessage('Saved folder access cleared to keep the removed file unlinked.');}setSharing(false);setPublisher('');setLinked(old=>old.filter(i=>i.id!==id));}};
}

async function scan(roots:Folder[],selected:File[],count:number):Promise<LocalMediaItem[]>{
 const rows:LocalMediaItem[]=[];
 function add(file:File){
  const kind=mediaKind(file);
  if(!file.size||!kind||!/[.](mp4|m4v|webm|mov|mkv|avi|mp3|ogg|opus|flac|wav|m4a|aac|jpg|jpeg|png|webp|gif|avif|bmp)$/i.test(file.name))return;
  if(rows.length+count>=5000)throw Error('Link a smaller folder. Up to 5,000 media files can be linked per session.');
  rows.push({id:safeRandomUuid(),kind,name:file.name,file,size:file.size,addedAt:Date.now(),album:'Linked originals',favorite:false,position:0,source:'device',temporary:true});
 }
 async function walk(folder:Folder){
  for await(const entry of folder.values()){
   if(entry.kind==='directory')await walk(entry as Folder);
   else add(await (entry as FileSystemFileHandle).getFile());
  }
 }
 selected.forEach(add);
 for(const dir of roots)await walk(dir);
 return rows;
}

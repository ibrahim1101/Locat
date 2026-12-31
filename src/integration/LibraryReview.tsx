import {BiometricGate} from './BiometricGate';
import {useMatrixOwner} from './matrixOwnerContext';
import {useEffect,useState} from 'react';
import {Link} from 'react-router';
import {Button,formatBytes} from '../ui';
import type {LocalMediaItem} from './localMediaStore';
import {accountRequest} from './accountRequest';

type SearchProps={account:string;q:string};
type Result={name:string;to:string};

function MatchList({account,q,files}:SearchProps&{files:boolean}){
 const handle=useMatrixOwner()?.handle;
 const [matches,set]=useState<Result[]>([]),[notice,show]=useState('Checking…');
 useEffect(()=>{
  const ctrl=new AbortController();
  async function run(){
   const rows:Result[]=[];
   let partial=false;
   if(files){
    const paths=[''],seen=new Set(paths);
    for(let i=0;i<paths.length&&i<50&&rows.length<50;i++){
     const folder=paths[i];
     const result=await accountRequest('/api/files?path='+encodeURIComponent(folder),account,undefined,ctrl.signal);
     for(const entry of result.entries){
      const directory=entry.kind==='folder';
      if(directory&&!seen.has(entry.path)){
       if(paths.length<50){paths.push(entry.path);seen.add(entry.path);}else partial=true;
      }
      if(entry.name.toLowerCase().includes(q)){
       rows.push({name:entry.path,to:'/files?path='+encodeURIComponent(directory?entry.path:folder)});
       if(rows.length===50){partial=true;break;}
      }
     }
    }
   }else{
    if(!handle?.countMatches||handle.closed||handle.accountId!==account){show('Unlock messaging to search chats.');return;}
    const inbox=await handle.listInbox();
    const {contacts}=await accountRequest('/api/contacts',account,undefined,ctrl.signal);
    for(const row of [...inbox.direct,...inbox.groups]){
     const id='peerId' in row?row.peerId:'group:'+row.roomId;
     const name='name' in row?row.name:contacts.find((c:{user:{id:string}})=>c.user.id===id)?.user.displayName;
     if(!name)continue;
     const ttl=Number(localStorage.getItem('locat-disappear:'+JSON.stringify([account,id]))||0);
     const n=handle.countMatches(row.roomId,q,ttl>0?Date.now()-ttl:0);
     if(n)rows.push({name:name+' · '+n+' matches',to:'/messages/'+encodeURIComponent(id)});
    }
   }
   if(ctrl.signal.aborted)return;
   set(rows);show(files?(partial?'Limited to 50 folders or results.':'Files and folders'):'Decrypted text in the latest 200 loaded events per chat');
  }
  void run().catch(()=>{if(!ctrl.signal.aborted)show('Search unavailable. Check your connection.');});
  return ()=>ctrl.abort();
 },[account,q,handle,files]);
 return <div className="space-y-2"><p className="text-xs text-ink-3" role="status">{notice}</p>
 {matches.map(row=><Link key={row.name+row.to} className="block truncate text-sm text-ember" to={row.to}>{row.name}</Link>)}</div>;
}

export function ServerMatches(props:SearchProps){
 const [source,select]=useState<'files'|'messages'|null>(null);
 useEffect(()=>{
  const hide=()=>{if(document.hidden)select(null);};
  document.addEventListener('visibilitychange',hide);
  return ()=>document.removeEventListener('visibilitychange',hide);
 },[]);
 return <section className="space-y-3">
 <div className="flex flex-wrap gap-2">{(['files','messages'] as const).map(k=><Button key={k} size="sm" variant="secondary" onClick={()=>select(k===source?null:k)}>{k==='files'?'Files & documents':'Chat text'}</Button>)}</div>
 {source&&<BiometricGate key={source} moduleKey={source} label={source}><MatchList {...props} files={source==='files'}/></BiometricGate>}
 </section>;
}

export function LibraryReview({items}:{items:LocalMediaItem[]}){
  const [status,setStatus]=useState('');
  const [pairs,setPairs]=useState<string[]>([]);
  async function scan(){
    setStatus('Comparing…');
    const local=items.filter(i=>!i.streamUrl&&i.file?.size>0&&i.file.size<=32*1024*1024);
    const sizes=new Set<number>(),repeat=new Set<number>();
    for(const i of local){if(sizes.has(i.file.size))repeat.add(i.file.size);sizes.add(i.file.size);}
    const hashes=new Map<string,string>(),found:string[]=[];
    try{
      for(const i of local){
        if(!repeat.has(i.file.size))continue;
        const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',await i.file.arrayBuffer())).join(',');
        const original=hashes.get(hash);
        if(original)found.push(original+' = '+i.name+' · '+formatBytes(i.file.size));
        else hashes.set(hash,i.name);
      }
      setPairs(found.slice(0,50));
      setStatus(local.length+' local items checked · '+found.length+' duplicates'+(found.length>50?' (first 50 shown)':''));
    }catch{setStatus('Could not finish comparing local files.');}
  }
  return <details className="rounded-2xl p-4 surface-card">
    <summary className="cursor-pointer text-sm font-bold text-ember">Storage review</summary>
    <h3 className="my-3 text-xs text-ink-3">Largest media in this library</h3>
    {[...items].sort((a,b)=>b.size-a.size).slice(0,8).map(i=><p className="truncate text-sm" key={i.id}>{formatBytes(i.size)} · {i.name}</p>)}
    <p className="my-3 text-xs text-ink-3">Compare imported files up to 32 MiB each on this device. Streaming sources are skipped. Nothing is deleted.</p>
    <Button size="sm" variant="secondary" disabled={status==='Comparing…'} onClick={()=>void scan()}>Check duplicates</Button>
    <p role="status" className="py-2 text-sm">{status}</p>
    {pairs.map((pair,i)=><p key={i} className="break-words text-xs">{pair}</p>)}
  </details>;
}

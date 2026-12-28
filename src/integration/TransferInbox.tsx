import {useCallback,useEffect,useState} from 'react';
import {enqueueTransfer,readQueue,removeQueuedTransfer,type QueuedTransfer} from './transferQueue';
import {Button,InfoTip,formatBytes} from '../ui';

type Transfer={id:string;name:string;size:number;created:number;received:number|null;incoming:boolean;peer:string};
type Contact={status:string;user:{id:string;displayName:string}};

async function request(path:string,options?:RequestInit){
  const response=await fetch(path,{credentials:'same-origin',cache:'no-store',...options});
  const data=await response.json();
  if(!response.ok)throw new Error(data.error??'Transfer request failed');
  return data;
}

async function sendChunks(account:string,recipient:string,file:File,progress:(sent:number)=>void){
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer())))
    .map(byte=>byte.toString(16).padStart(2,'0')).join('');
  const key='locat-private-upload:'+JSON.stringify([account,recipient,file.name,digest]);
  let id=localStorage.getItem(key);
  if(!id){id=safeRandomUuid();localStorage.setItem(key,id);}
  const path='/api/transfers/upload/'+id;
  const headers={'X-Locat-Account':account};
  const query=new URLSearchParams({recipient,name:file.name,size:String(file.size)});
  let result=await request(path+'?'+query,{method:'POST',headers});
  let sent=Number(result.offset);
  if(!Number.isInteger(sent)||sent<0||sent>file.size)throw Error('Invalid upload position');
  progress(sent);
  while(!result.complete&&sent<file.size){
    const end=Math.min(file.size,sent+512*1024);
    result=await request(path+'?offset='+sent,{method:'PUT',headers,body:file.slice(sent,end)});
    if(result.offset!==end)throw Error('Upload position changed. Send again to resume.');
    sent=end;
    progress(sent);
  }
  if(!result.complete)await request(path+'/finish',{method:'POST',headers});
  localStorage.removeItem(key);
}

import { safeRandomUuid } from '../lib/uuid';
export function TransferInbox({account}:{account:string}){
  const [entries,setEntries]=useState<Transfer[]>([]);
  const [contacts,setContacts]=useState<Contact[]>([]);
  const [recipient,setRecipient]=useState('');
  const [file,setFile]=useState<File>();
  const [pickerVersion,setPickerVersion]=useState(0);
  const [queue,setQueue]=useState<QueuedTransfer[]>([]);
  const [upload,setUpload]=useState<{id:string;sent:number}|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const refresh=useCallback(async()=>{
    const [transfers,people]=await Promise.all([request('/api/transfers'),request('/api/contacts')]);
    setEntries(transfers.entries);
    setContacts((people.contacts as Contact[]).filter(contact=>contact.status==='accepted'));
  },[]);
  useEffect(()=>{
    const sync=()=>void refresh().catch(e=>setError(e.message));
    sync();
    const timer=window.setInterval(sync,15000);
    return ()=>window.clearInterval(timer);
  },[refresh]);

  const refreshQueue=useCallback(async()=>setQueue(await readQueue(account)),[account]);
  useEffect(()=>{
    let live=true;
    void readQueue(account)
      .then(items=>{if(live)setQueue(items);})
      .catch(()=>{if(live)setError('Local transfer queue is unavailable.');});
    return ()=>{live=false;};
  },[account]);

  async function sendQueued(item:QueuedTransfer){
    setUpload({id:item.id,sent:0});
    try{
      await sendChunks(account,item.recipient,item.file,sent=>setUpload({id:item.id,sent}));
      await removeQueuedTransfer(item.id);
    }finally{
      setUpload(null);
      await refreshQueue();
    }
  }

  async function run(action:()=>Promise<unknown>){
    setError('');setBusy(true);
    try{await action();await refresh();}
    catch(e){setError(e instanceof Error?e.message:'Transfer request failed');}
    finally{setBusy(false);}
  }

  return <section className="space-y-4 rounded-2xl p-4 surface-card">
    <div className="flex items-center justify-between gap-2"><h2 className="font-semibold">Private transfers</h2><InfoTip title="Private transfers" body="Send up to 8 MiB to an accepted contact. Files are stored on this server so the recipient can download them." /></div>
    <form className="flex flex-wrap items-end gap-3" onSubmit={event=>{
      event.preventDefault();
      if(!file||!recipient)return;
      void run(async()=>{
        const item=await enqueueTransfer(account,recipient,file);
        if(!item)throw Error('The local queue holds up to four files. Resume or remove one first.');
        setFile(undefined);setPickerVersion(previous=>previous+1);
        await refreshQueue();
        await sendQueued(item);
      });
    }}>
      <label className="grid gap-1 text-sm">Recipient
        <select value={recipient} className="premium-select" onChange={event=>setRecipient(event.target.value)}>
          <option value="">{contacts.length?'Choose a contact':'Add an accepted contact first'}</option>
          {contacts.map(({user})=><option key={user.id} value={user.id}>{user.displayName}</option>)}
        </select>
      </label>
      <label className="grid gap-1 text-sm">File
        <input key={pickerVersion} type="file" onChange={event=>setFile(event.target.files?.[0])}/>
      </label>
      <Button type="submit" variant="primary" loading={busy} disabled={!recipient||!file||file.size===0||file.size>8388608}>Send privately</Button>
      <Button onClick={()=>void run(refresh)} disabled={busy}>Refresh inbox</Button>
    </form>
    {!!queue.length&&<section aria-label="Transfer queue" className="space-y-2">
      <h3 className="font-medium">Transfer queue</h3>
      <p className="text-xs text-ink-2">Queued files are kept in this app profile until sent or removed. Select Resume after a network interruption.</p>
      <ul className="space-y-2">{queue.map(item=><li key={item.id} className="flex flex-wrap items-center gap-2 rounded-lg bg-s3 p-3">
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{item.file.name}</p>
          <p className="text-xs text-ink-2">To {contacts.find(contact=>contact.user.id===item.recipient)?.user.displayName??'Contact unavailable'} · {upload?.id===item.id?formatBytes(upload.sent)+' of ':''}{formatBytes(item.file.size)}</p>
        </div>
        <Button size="sm" disabled={busy} onClick={()=>void run(()=>sendQueued(item))}>Resume</Button>
        <Button size="sm" disabled={busy} onClick={()=>void run(async()=>{await removeQueuedTransfer(item.id);await refreshQueue();})}>Remove from queue</Button>
      </li>)}</ul>
    </section>}
    {file&&file.size>8388608&&<p role="alert" className="text-sm text-warn">Choose a file up to 8 MiB.</p>}
    {error&&<p role="alert" className="text-sm text-danger">{error}</p>}
    {!entries.length&&<p className="text-sm text-ink-3">No transfers yet.</p>}
    <ul className="space-y-2">{entries.map(row=><li key={row.id} className="flex flex-wrap items-center gap-2 rounded-lg bg-s3 p-3">
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{row.name}</p>
        <p className="text-xs text-ink-2">{row.incoming?'From':'To'} {row.peer} · {formatBytes(row.size)} · {row.received?'Receipt confirmed':'Awaiting receipt'}</p>
      </div>
      {row.incoming&&<><Button size="sm" variant="secondary" disabled={busy} onClick={()=>void run(async()=>{
        const res=await fetch('/api/transfers/'+row.id+'/download',{credentials:'same-origin',cache:'no-store'});
        if(!res.ok){const d=await res.json().catch(()=>null);throw new Error(d?.error||'Download failed');}
        const blob=await res.blob();
        const url=URL.createObjectURL(blob);
        const link=document.createElement('a');
        link.href=url;link.download=row.name;document.body.appendChild(link);link.click();link.remove();
        setTimeout(()=>URL.revokeObjectURL(url),30000);
      })}>Download</Button>
      {!row.received&&<Button size="sm" disabled={busy} onClick={()=>void run(()=>request('/api/transfers/'+row.id+'/received',{method:'POST'}))}>Confirm receipt</Button>}</>}
      <Button size="sm" disabled={busy} onClick={()=>void run(()=>request('/api/transfers/'+row.id,{method:'DELETE'}))}>{row.incoming?'Delete transfer':'Withdraw'}</Button>
    </li>)}</ul>
  </section>;
}

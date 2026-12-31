import {useState} from 'react';
import {Link} from 'react-router';
import {Button,formatBytes} from '../ui';
import type {LocalMediaItem} from './localMediaStore';
import {accountRequest} from './accountRequest';

export function ServerMatches({account,q}:{account:string;q:string}){
  const [rows,setRows]=useState<{name:string;path:string}[]>([]);
  const [status,setStatus]=useState('');
  async function find(){
    setStatus('Checking…');
    try{
      const result=await accountRequest('/api/files?path=',account);
      const matches=(result.entries as {name:string;path:string}[]).filter(e=>e.name.toLowerCase().includes(q));
      setRows(matches.slice(0,50));
      setStatus(matches.length>50?'First 50 results':matches.length?'':'No matches at the top level.');
    }catch{setStatus('Server files unavailable.');}
  }
  return <section className="space-y-2">
    <Button size="sm" variant="secondary" disabled={status==='Checking…'} onClick={()=>void find()}>Search server file names · top level</Button>
    <p role="status" className="text-xs text-ink-3">{status}</p>
    {rows.map(row=><Link className="block truncate text-sm text-ember" key={row.path} to="/files">{row.name}</Link>)}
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

import {useCallback,useEffect,useRef,useState} from 'react';
import {Button,SearchField,Sheet} from '../ui';
import {accountRequest} from './accountRequest';
import {safeMediaUrl} from './mediaSource';
import type {LocalMediaItem} from './localMediaStore';

type Item={name:string;size:number};
type Session={id:string;revision:number;queue:Item[];playing:boolean;position:number;present:boolean};
type Contact={status:string;user:{displayName:string;id:string}};
type Props={account:string;kind:'video'|'audio';items:LocalMediaItem[];close:()=>void};
function Playback({file,s,control}:{file:LocalMediaItem;s:Session;control:(playing:boolean,position:number)=>void}){
 const ref=useRef<HTMLVideoElement>(null);
 const [enabled,enable]=useState(false),[error,warn]=useState('');
 useEffect(()=>{
  const media=ref.current!;
  const direct=safeMediaUrl(file);
  const url=direct||URL.createObjectURL(file.file);
  media.src=url;
  return ()=>{media.pause();media.removeAttribute('src');media.load();if(!direct)URL.revokeObjectURL(url);};
 },[file]);
 useEffect(()=>{
  const player=ref.current!;
  if(!enabled||!player.readyState)return;
  const position=Math.min(s.position,player.duration||s.position);
  if(Math.abs(player.currentTime-position)>0.8)player.currentTime=position;
  if(!s.playing)player.pause();
  else if(player.paused&&!player.ended)void player.play().catch(()=>{enable(false);warn('Tap to resume playback on this device.');});
 },[s,enabled]);
 return <div className="space-y-2">
  <video ref={ref} playsInline className={file.kind==='video'?'w-full max-h-60 rounded-xl bg-black':'hidden'} onError={()=>warn('This copy cannot play here. Choose another item.')} onEnded={()=>control(false,0)}/>
  <p className="text-xs text-ink-3">{Math.floor(s.position/60)}m {Math.floor(s.position%60)}s · {s.playing?'Playing':'Paused'}</p>
  {error&&<p role="status">{error}</p>}
  {!enabled?<Button onClick={()=>{
   const media=ref.current!;warn('');enable(true);
   if(s.playing){media.currentTime=s.position;void media.play().catch(()=>{enable(false);warn('Playback unavailable.');});}
  }}>Enable playback here</Button>:<div className="flex flex-wrap gap-2">
   <Button size="sm" variant="secondary" onClick={()=>control(s.playing,Math.max(0,s.position-10))}>−10 s</Button>
   <Button size="sm" onClick={()=>{
    const media=ref.current!;
    if(s.playing)media.pause();
    else void media.play().catch(()=>{enable(false);warn('Tap to resume playback on this device.');});
    control(!s.playing,s.position);
   }}>{s.playing?'Pause':'Play'}</Button>
   <Button size="sm" variant="secondary" onClick={()=>control(s.playing,s.position+10)}>+10 s</Button>
  </div>}
 </div>;
}

function Room({account,kind,items,peer,close}:Props&{peer:string}){
 const [s,set]=useState<Session>(),[error,warn]=useState(''),[query,search]=useState('');
 const state=useRef<Session|null>(null),writing=useRef(false);
 const run=useCallback(async(op:string,args:object={},signal?:AbortSignal)=>{
  const old=state.current;
  if(writing.current||(!old&&op!=='join'))return;
  const write=op!=='read';
  if(write)writing.current=true;
  try{
   const data=await accountRequest('/api/together',account,{kind,peer,op,id:old?.id,revision:old?.revision,...args},signal);
   if(signal?.aborted||(!write&&old!==state.current))return;
   if(data.conflict){warn('Queue changed. Try again after refresh.');return;}
   if(data.ended){close();return;}
   state.current=data;set(data);if(write)warn('');
  }catch(e){if(!signal?.aborted&&(write||old===state.current)){state.current=null;set(undefined);warn(e instanceof Error?e.message:'Session unavailable');}}
  finally{if(write)writing.current=false;}
 },[account,kind,peer,close]);
 useEffect(()=>{
  const ctrl=new AbortController();
  let timer=0;
  async function poll(){
   await run(state.current?'read':'join',{},ctrl.signal);
   if(!ctrl.signal.aborted&&state.current)timer=window.setTimeout(()=>void poll(),1500);
  }
  timer=window.setTimeout(()=>void poll(),0);
  return ()=>{ctrl.abort();clearTimeout(timer);};
 },[run]);
 const track=s?.queue[0];
 const local=items.filter(i=>i.kind===kind&&i.size>0);
 const matches=track?local.filter(i=>i.name===track.name&&i.size===track.size):[];
 const choices=local.filter(i=>i.name.toLowerCase().includes(query.toLowerCase())).slice(0,12);
 return <div className="space-y-3">
 {error&&<p role="alert">{error}</p>}
 {s&&<>
 <p className="text-xs text-ember">{s.present?'Both connected':'Waiting for your contact to join'}</p>
 {track&&<><h3 className="break-words font-semibold">{track.name}</h3>
 {matches.length===1?<Playback key={matches[0].id} file={matches[0]} s={s} control={(playing,position)=>void run('control',{playing,position})}/>:<p>Exactly one accessible copy with this name and size is needed on this device.</p>}
 <Button size="sm" variant="secondary" onClick={()=>void run('next')}>Remove current and advance</Button>
 {s.queue.slice(1).map((i,n)=><p className="truncate text-sm" key={n}>{n+2}. {i.name}</p>)}</>}
 <SearchField value={query} onChange={search} placeholder="Find a title to queue"/>
 {choices.map(i=><button className="block w-full truncate py-2 text-left text-sm text-ember" type="button" key={i.id} onClick={()=>void run('add',{item:{name:i.name,size:i.size}})}>+ {i.name}</button>)}
 <Button block variant="secondary" onClick={()=>void run('leave')}>End for both</Button>
 </>}
 </div>;
}

export function Together(props:Props){
 const {account,kind,close}=props;
 const [people,list]=useState<Contact[]>([]),[peer,select]=useState(''),[notice,show]=useState('Loading contacts…');
 useEffect(()=>{
  const ctrl=new AbortController();
  void accountRequest('/api/contacts',account,undefined,ctrl.signal).then(d=>{
   const rows=d.contacts.filter((c:Contact)=>c.status==='accepted');
   list(rows);show(rows.length?'Choose the same mode and each other on both devices.':'Add a contact to start.');
  }).catch(()=>{if(!ctrl.signal.aborted)show('Contacts unavailable.');});
  return ()=>ctrl.abort();
 },[account]);
 return <Sheet open onClose={close} title={kind==='video'?'Watch Together':'Listen Together'}>
 <div className="space-y-3">
 <p className="text-xs text-ink-3">Both people control playback. Only add titles you want to share. The server sees names, sizes and playback times. Each person uses their own copy. Inactive sessions expire after five minutes.</p>
 {peer?<><h3>{people.find(c=>c.user.id===peer)?.user.displayName}</h3><Room {...props} peer={peer}/></>:<>
 <p>{notice}</p>{people.map(c=><Button key={c.user.id} block variant="secondary" onClick={()=>select(c.user.id)}>{c.user.displayName}</Button>)}
 </>}
 </div></Sheet>;
}

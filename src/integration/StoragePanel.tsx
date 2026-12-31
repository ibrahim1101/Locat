import {useEffect,useState,useRef} from 'react';
import {Button,Sheet} from '../ui';
import {accountRequest} from './accountRequest';
import {DirectRoom} from './DirectRoom';

type Policy={mode:string;hours:number;policy:string;days:number;approved:number;count:number;mine:boolean;changes:{action:string;stamp:number}[]};
export function StoragePanel({account,room,peer,group=false,onDirect}:{account:string;room?:string;peer?:string;group?:boolean;onDirect?:(value:boolean)=>void}){
 const [s,set]=useState<Policy>(),[error,warn]=useState(''),[open,show]=useState(false);
 const generation=useRef(0);
 useEffect(()=>{
  let active=true;
  const refresh=async()=>{
   const turn=generation.current;
   try{
    const data=await accountRequest('/api/room-storage',account,{room,op:'read'});
    if(active&&turn===generation.current){set(data);warn('');onDirect?.(data.policy==='direct');}
   }catch{if(active)warn('Policy unavailable. Check the server version before sending.');}
  };
  void refresh();
  const tick=setInterval(()=>void refresh(),10000);
  return ()=>{active=false;clearInterval(tick);};
 },[account,room,onDirect]);
 async function change(op:string,extra:object={}){
  const turn=++generation.current;
  try{
   const next=await accountRequest('/api/room-storage',account,{op,room,...extra});
   if(turn===generation.current){set(next);onDirect?.(next.policy==='direct');warn('');}
  }catch(e){warn(e instanceof Error?e.message:'Change unavailable');}
 }
 let folder='';
 try{if(peer)folder=JSON.parse(localStorage.getItem('locat:folders:v1:'+account)||'{}')[peer]||'';}catch{/* no hint */}
 const hint=folder==='Family'||folder==='Personal'?'Consider persistent history with consent.':folder==='Work'?'Consider a 30-day agreement.':folder==='Private'?'Consider direct text.':folder==='Friends'?'Consider privacy mode.':'';
 const label=room?s?.policy:s?.mode;
 return <>
 <button type="button" className="text-xs font-semibold text-ember py-1" onClick={()=>show(true)}>{room?'Privacy & storage':'Messaging policy'} · {label??'Check policy'}</button>
 <Sheet title={room?'Privacy & storage':'Server messaging policy'} open={open} onClose={()=>show(false)}>
 <div className="space-y-3 text-sm">
 {error&&<p role="alert">{error}</p>}
 {s&&(!room?<><p>Current · {s.mode}. Dynamic starts private with chat-specific choices. Persistent recommends retention to each chat and still requires unanimous consent. Privacy disables new retention. Direct blocks all regular messages, including groups. Switching server modes clears approvals.</p>
 <div className="flex flex-wrap gap-2">{['dynamic','privacy','persistent','direct'].map(mode=><Button key={mode} disabled={s.mode===mode} variant="secondary" onClick={()=>void change('configure',{mode,hours:s.hours})}>{mode}</Button>)}</div>
 <p>Maximum queue time for future private messages</p>
 <div className="flex flex-wrap gap-2">{[1,24,72,168].map(hours=><Button key={hours} disabled={hours===s.hours} onClick={()=>void change('configure',{mode:s.mode,hours})}>{hours}h</Button>)}</div></>:<>
 <p className="font-bold">Server · {s.mode} / Chat · {s.policy}</p>
 {hint&&<p className="text-ember">{folder} · {hint} Moving folders never changes consent.</p>}
 <p>Privacy queues encrypted messages for up to {s.hours} hours. The relay removes them after one device per participant saves and acknowledges them. Open the chat to save. Clearing local data can lose history.</p>
 <p>Changes affect future messages. Older history and backups remain. Attachments and limited-view payloads can stay on the server for up to seven days independently.</p>
 {s.mode!=='direct'&&<Button variant="secondary" block onClick={()=>void change('privacy')}>{s.policy==='direct'?'End direct mode for both · resume temporary delivery':'Use privacy · withdraw my consent'}</Button>}
 {!group&&s.count===2&&s.policy!=='direct'&&<Button block variant="secondary" onClick={()=>void change('direct')}>Require peer-to-peer</Button>}
 {s.policy==='direct'?(group||s.count!==2?<p>Group delivery paused. Direct text requires two people.</p>:<DirectRoom account={account} room={room}/>):['dynamic','persistent'].includes(s.mode)&&<>
 {s.mode==='persistent'&&<p>Server preference · Keep encrypted history. Approval is optional.</p>}
 <p>Persistent history · {s.approved}/{s.count} approved. Everyone must choose the same period. Encrypted server backups may outlive it.</p>
 <div className="flex flex-wrap gap-2">{[1,7,30,90,0].filter(d=>!s.approved||d===s.days).map(days=><Button key={days} disabled={s.mine} onClick={()=>void change('approve',{days})}>Approve {days?days+' days':'forever'}</Button>)}</div>
 </>}
 {s.changes.map((c,i)=><p key={i} className="text-xs text-ink-3">{new Date(c.stamp).toLocaleString()} · {c.action}</p>)}
 </>)}
 </div></Sheet></>;
}

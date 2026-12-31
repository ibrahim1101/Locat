import {useEffect,useRef,useState} from 'react';
import {Button,TextField} from '../ui';
import {accountRequest} from './accountRequest';

export function DirectRoom({account,room}:{account:string;room:string}){
 const ref=useRef<RTCPeerConnection|null>(null),channel=useRef<RTCDataChannel|null>(null);
 const [active,setActive]=useState(false);
 const [status,show]=useState(''),[open,ready]=useState(false),[text,type]=useState(''),[messages,set]=useState<string[]>([]);
 const [code,display]=useState(''),[trusted,verify]=useState(false);
 useEffect(()=>()=>{ref.current?.close();ref.current=null;},[]);
 function end(){
  setActive(false);ref.current?.close();ref.current=null;channel.current=null;show('');ready(false);verify(false);display('');set([]);type('');
 }
 async function connect(host:boolean){
  end();show('Connecting…');
  const signal=(kind:string,sdp?:string)=>accountRequest('/api/room-storage',account,{op:'signal',room,kind,sdp});
  if(!window.RTCPeerConnection){show('WebRTC unavailable');return;}
  const pc=new RTCPeerConnection({iceServers:[]});ref.current=pc;setActive(true);
  function bind(c:RTCDataChannel){
   channel.current=c;
   c.onmessage=e=>{if(ref.current===pc&&typeof e.data==='string'&&e.data.length<=2000)set(old=>[...old.slice(-99),'Peer · '+e.data]);};
   c.onclose=()=>{if(ref.current===pc)end();};
   c.onopen=async()=>{
    const fingerprints=[pc.localDescription,pc.remoteDescription].map(d=>d?.sdp.match(/a=fingerprint:sha-256 ([0-9A-F:]+)/i)?.[1]);
    if(fingerprints.some(x=>!x)){pc.close();return;}
    const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(fingerprints.sort().join('/')));
    if(ref.current!==pc)return;
    display(Array.from(new Uint8Array(hash).slice(0,8),x=>x.toString(16).padStart(2,'0')).join(' '));ready(true);show('Compare the code on a trusted call before accepting.');
   };
  }
  const pause=()=>new Promise(resolve=>setTimeout(resolve,500));
  try{
   if(host)bind(pc.createDataChannel('locat'));
   else{
    pc.ondatachannel=e=>bind(e.channel);
    const {offer}=await signal('read');
    if(!offer)throw Error();
    await pc.setRemoteDescription({type:'offer',sdp:offer});
   }
   await pc.setLocalDescription(host?await pc.createOffer():await pc.createAnswer());
   for(let n=0;n<12&&pc.iceGatheringState!=='complete';n++)await pause();
   if(ref.current!==pc)return;
   if(!pc.localDescription?.sdp.includes('a=candidate:')){end();show('No direct network path available. Check local network access.');return;}
   await signal(host?'offer':'answer',pc.localDescription!.sdp);
   if(host){
    show('Waiting for the other person to join…');
    for(let n=0;n<40;n++){
     await pause();await pause();
     if(ref.current!==pc)return;
     const {answer}=await signal('read');
     if(answer){await pc.setRemoteDescription({type:'answer',sdp:answer});break;}
    }
   }
   for(let n=0;n<30&&pc.connectionState!=='connected';n++)await pause();
   if(pc.connectionState!=='connected')throw Error();
  }catch{if(ref.current===pc){end();show('Could not connect. Start first, then join on the same reachable network.');}}
 }
 return <div className="space-y-2 text-sm">
  <p>Experimental live text only. Both people need this panel open. Locat relays connection details for up to 90 seconds. Peers can see network addresses. Closing this panel erases this session.</p>
  {!active&&<><Button onClick={()=>void connect(true)}>Start</Button> <Button onClick={()=>void connect(false)}>Join</Button></>}
  {active&&<Button variant="ghost" onClick={end}>Disconnect</Button>}
  {!trusted&&<p role="status">{status}</p>}
  {open&&!trusted&&<><p className="font-mono">{code}</p><Button onClick={()=>verify(true)}>Codes match</Button></>}
  {trusted&&<><div className="max-h-52 overflow-auto">{messages.map((m,i)=><p className="break-words" key={i}>{m}</p>)}</div>
   <TextField label="Direct text" value={text} maxLength={2000} onChange={e=>type(e.target.value)}/>
   <Button disabled={!text.trim()} onClick={()=>{if(channel.current?.readyState==='open'){channel.current.send(text);set(old=>[...old.slice(-99),'Me · '+text]);type('');}}}>Send directly</Button></>}
 </div>;
}

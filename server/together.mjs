import {randomUUID} from 'node:crypto';

// Sessions are transient. No media bytes, paths or access credentials cross this endpoint.
export function togetherSessions(db,clock=Date.now){
 const rooms=new Map();
 function sweep(){
  const now=clock();
  for(const [key,s] of rooms)if(s.until<=now)rooms.delete(key);
 }
 const timer=setInterval(sweep,30000);
 timer.unref();
 function request(actor,input){
  const {peer,kind,op,id,revision,item,position,playing}=input??{};
  if(typeof peer!=='string'||!/^[a-f0-9]{32}$/.test(peer)||peer===actor||!['video','audio'].includes(kind))return null;
  const key=JSON.stringify([kind,...[actor,peer].sort()]);
  if(!db.acceptedContact(actor,peer)||db.blocked(actor,peer)){rooms.delete(key);return null;}
  const now=clock();
  let s=rooms.get(key);
  if(s&&s.until<=now){rooms.delete(key);s=null;}
  if(op==='join'){
   if(!s){
    if(rooms.size>=256)return null;
    s={id:randomUUID(),revision:0,queue:[],position:0,playing:false,at:now,seen:new Map()};
    rooms.set(key,s);
   }
  }else if(!s||s.id!==id||!s.seen.has(actor))return null;
  if(op==='leave'){rooms.delete(key);return {ended:true};}
  if(op!=='join'&&op!=='read'){
   if(revision!==s.revision)return {conflict:true};
   if(op==='add'){
    if(s.queue.length>=40||typeof item?.name!=='string'||!item.name.trim()||item.name.length>255||/[\/\\\x00-\x1f]/.test(item.name)||!Number.isSafeInteger(item.size)||item.size<=0)return null;
    s.queue.push({name:item.name,size:item.size});
   }else if(op==='next'&&s.queue.length){
    s.queue.shift();s.at=now;s.position=0;s.playing=false;
   }else if(op==='control'&&s.queue.length&&typeof playing==='boolean'&&Number.isFinite(position)&&position>=0&&position<=604800){
    s.position=position;s.at=now;s.playing=playing;
   }else return null;
   s.revision++;
  }
  s.seen.set(actor,now);
  s.until=now+300000;
  return {id:s.id,revision:s.revision,queue:s.queue.slice(),playing:s.playing,
   position:s.position+(s.playing?Math.max(0,now-s.at)/1000:0),
   present:s.seen.has(peer)&&now-s.seen.get(peer)<12000};
 }
 return {request,close(){clearInterval(timer);rooms.clear();}};
}

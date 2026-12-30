import {useEffect,useRef,useState,type RefObject} from 'react';
import type {MatrixHandle} from './matrixOwnerContext';
import type {ConversationSnapshot} from './matrixConversationSession';

export function useChatSignals(handle:MatrixHandle|null|undefined,state:ConversationSnapshot,log:RefObject<HTMLDivElement|null>,draft:string){
 const [signal,setSignal]=useState<Awaited<ReturnType<MatrixHandle['chatActivity']>>>();
 const messages=useRef(state.messages),lastTyped=useRef(0);
 useEffect(()=>{messages.current=state.messages;},[state.messages]);
 useEffect(()=>{lastTyped.current=draft?Date.now():0;},[draft]);
 const roomId=state.peer&&state.roomReady?state.roomId:undefined;
 useEffect(()=>{
  if(!roomId||!handle?.chatActivity)return;
  let disposed=false,busy=false;
  async function update(){
   if(!handle||!roomId||busy||disposed)return;
   if(document.hidden||!document.hasFocus()){setSignal(undefined);return;}
   busy=true;
   try{
    const box=log.current?.getBoundingClientRect();
    const incoming=messages.current.filter(m=>!m.mine&&!m.failed);
    const read=incoming.filter(m=>{
     const row=document.getElementById('msg-'+m.id)?.getBoundingClientRect();
     return row&&box&&row.height>0&&row.bottom>box.top&&row.top<box.bottom;
    }).slice(-32).map(m=>m.id);
    const next=await handle.chatActivity({roomId,typing:Date.now()-lastTyped.current<3500,delivered:incoming.slice(-32).map(m=>m.id),read});
    if(!disposed)setSignal(next);
   }catch{if(!disposed)setSignal(undefined);}finally{busy=false;}
  }
  void update();
  const timer=setInterval(update,2500);
  window.addEventListener('focus',update);
  return ()=>{disposed=true;clearInterval(timer);window.removeEventListener('focus',update);};
 },[roomId,handle,log]);
 return signal;
}

import {useEffect,useState} from 'react';
import type {BrowserRemoteSession} from './remoteSession';

const neutral=()=>new Uint8Array([1,0,0,0,0,0,0,0,0,0,0,0,0,8]);
function report(pad:Gamepad){
  const bytes=neutral();
  const view=new DataView(bytes.buffer);
  let buttons=0;
  for(const [position,index] of [0,1,2,3,4,5,8,9,10,11,16].entries()){
    if(pad.buttons[index]?.pressed)buttons|=1<<position;
  }
  view.setUint16(1,buttons,true);
  for(let index=0;index<4;index++){
    const raw=pad.axes[index]??0;
    const axis=Math.max(-1,Math.min(1,Number.isFinite(raw)?raw:0));
    view.setInt16(3+2*index,Math.round(axis*32767),true);
  }
  for(const [index,offset] of [[6,11],[7,12]]){
    bytes[offset]=Math.round(255*Math.max(0,Math.min(1,pad.buttons[index]?.value??0)));
  }
  const x=Number(!!pad.buttons[15]?.pressed)-Number(!!pad.buttons[14]?.pressed);
  const y=Number(!!pad.buttons[13]?.pressed)-Number(!!pad.buttons[12]?.pressed);
  if(x||y)bytes[13]=(Math.round(Math.atan2(x,-y)*4/Math.PI)+8)%8;
  return bytes;
}

export function VirtualGamepad({remote,playing,release}:{remote:BrowserRemoteSession;playing:boolean;release:()=>void}){
  const [name,setName]=useState('');
  useEffect(()=>{
    let lastTime=0;
    let previous='';
    const tick=()=>{
      const pad=Array.from(navigator.getGamepads?.()??[]).find(item=>item?.connected&&item.mapping==='standard');
      const bytes=playing&&document.hasFocus()&&!document.hidden&&pad?report(pad):neutral();
      const current=bytes.join(',');
      const now=performance.now();
      if(current!==previous||now-lastTime>=200){
        remote.sendGame(bytes.buffer);
        previous=current;lastTime=now;
      }
      setName(pad?.id??'');
    };
    const reset=()=>{
      remote.sendGame(neutral().buffer);
      release();
    };
    const key=(event:KeyboardEvent)=>{if(event.code==='F12')reset();};
    window.addEventListener('blur',reset);
    window.addEventListener('keydown',key);
    document.addEventListener('visibilitychange',tick);
    tick();
    const timer=window.setInterval(tick,16);
    return ()=>{
      window.clearInterval(timer);
      window.removeEventListener('blur',reset);
      window.removeEventListener('keydown',key);
      document.removeEventListener('visibilitychange',tick);
      remote.sendGame(neutral().buffer);
    };
  },[playing,remote,release]);
  return <p role="status" className="text-xs text-ink-2">{name||'Connect a standard controller and press a button to wake it.'} · Virtual HID gamepad</p>;
}

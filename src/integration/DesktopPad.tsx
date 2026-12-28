import {useEffect,useRef,type RefObject} from 'react';
import {Button} from '../ui';
import type {BrowserRemoteSession} from './remoteSession';

const codes=['ShiftLeft','ShiftRight','ControlLeft','ControlRight','AltLeft','AltRight','MetaLeft','MetaRight',
 ...Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ',c=>'Key'+c),...Array.from('0123456789',c=>'Digit'+c),
 'Space','Enter','Tab','Backspace','Escape','Delete','Insert','Home','End','PageUp','PageDown','ArrowLeft','ArrowUp','ArrowRight','ArrowDown',
 'Backquote','Minus','Equal','BracketLeft','BracketRight','Backslash','Semicolon','Quote','Comma','Period','Slash','CapsLock',
 ...Array.from({length:11},(_,i)=>'F'+(i+1)),...Array.from('0123456789',c=>'Numpad'+c),
 'NumpadMultiply','NumpadAdd','NumpadSubtract','NumpadDecimal','NumpadDivide','NumLock','NumpadEnter'];
const rows=['1234567890','QWERTYUIOP','ASDFGHJKL','ZXCVBNM'].map(row=>Array.from(row,c=>(/\d/.test(c)?'Digit':'Key')+c));
const labels:Record<string,string>={ShiftLeft:'Shift',ControlLeft:'Ctrl',AltLeft:'Alt',MetaLeft:'Win',ArrowLeft:'←',ArrowRight:'→',ArrowUp:'↑',ArrowDown:'↓',Backspace:'⌫',Backquote:'`',Minus:'-',Equal:'=',BracketLeft:'[',BracketRight:']',Backslash:'\\',Semicolon:';',Quote:"'",Comma:',',Period:'.',Slash:'/'};
export function DesktopPad({remote,video,cover,playing,release}:{remote:BrowserRemoteSession;video:RefObject<HTMLVideoElement|null>;cover:boolean;playing:boolean;release:()=>void}){
 const press=useRef<(key:string,down:boolean)=>void>(()=>{});
 const stop=useRef(release);
 useEffect(()=>{stop.current=release;},[release]);
 useEffect(()=>{
  const frame=new Uint8Array(22),view=new DataView(frame.buffer);
  const send=()=>{remote.sendGame(frame.buffer);frame[20]&=7;frame[21]=0;};
  const reset=()=>{frame.fill(0);send();stop.current();};
  const area=video.current?.parentElement;
  press.current=(key,down)=>{
   if(!playing)return;
   if(key==='Right click'||key==='Middle click'){
    const mask=key==='Right click'?2:4;
    if(down)frame[20]|=mask;else frame[20]&=~mask;
    send();return;
   }
   if(key.startsWith('Scroll')){if(down){frame[21]=key==='Scroll up'?1:-1;send();}return;}
   const i=codes.indexOf(key);
   if(i<0)return;
   if(down)frame[i>>3]|=1<<(i%8);else frame[i>>3]&=~(1<<(i%8));
   send();
  };
  const keyboard=(e:KeyboardEvent)=>{
   if(!playing)return;
   if(e.code==='F12'){reset();return;}
   if(!codes.includes(e.code))return;
   e.preventDefault();if(!e.repeat)press.current(e.code,e.type==='keydown');
  };
  const pointer=(e:PointerEvent)=>{
   const el=video.current;
   if(!playing||!area||!el?.videoWidth||!e.isPrimary)return;
   const rect=el.getBoundingClientRect();
   const scale=(cover?Math.max:Math.min)(rect.width/el.videoWidth,rect.height/el.videoHeight);
   const w=scale*el.videoWidth,h=scale*el.videoHeight;
   const x=(e.clientX-rect.left-(rect.width-w)/2)/w,y=(e.clientY-rect.top-(rect.height-h)/2)/h;
   if(!area.hasPointerCapture(e.pointerId)&&(x<0||x>1||y<0||y>1))return;
   if(e.type==='pointerdown')area.setPointerCapture(e.pointerId);
   e.preventDefault();
   view.setUint16(16,Math.round(Math.min(1,Math.max(0,x))*65535));
   view.setUint16(18,Math.round(Math.min(1,Math.max(0,y))*65535));
   frame[20]=e.type==='pointercancel'?0:8|(e.buttons&7);send();
  };
  const wheel=(e:WheelEvent)=>{if(playing){e.preventDefault();frame[21]=-Math.sign(e.deltaY);send();}};
  const suppress=(e:Event)=>{if(playing){e.preventDefault();e.stopPropagation();}};
  const events=['pointerdown','pointerup','pointermove','pointercancel'] as const;
  for(const name of events)area?.addEventListener(name,pointer,true);
  area?.addEventListener('wheel',wheel,{passive:false});
  area?.addEventListener('click',suppress,true);
  area?.addEventListener('contextmenu',suppress,true);
  window.addEventListener('keydown',keyboard,true);window.addEventListener('keyup',keyboard,true);
  window.addEventListener('blur',reset);
  send();const timer=setInterval(send,250);
  return ()=>{
   clearInterval(timer);remote.sendGame(new ArrayBuffer(22));press.current=()=>{};
   for(const name of events)area?.removeEventListener(name,pointer,true);
   area?.removeEventListener('wheel',wheel);
   area?.removeEventListener('click',suppress,true);area?.removeEventListener('contextmenu',suppress,true);
   window.removeEventListener('keydown',keyboard,true);window.removeEventListener('keyup',keyboard,true);
   window.removeEventListener('blur',reset);
  };
 },[playing,remote,cover,video]);
 return <><p className="text-xs text-ink-2">Tap or drag on the screen. Hold modifiers while pressing another key. F12 releases input. Your system may reserve some shortcuts.</p>
 {playing&&<details><summary>Mouse buttons and touch keyboard</summary>{[['Right click','Middle click','Scroll up','Scroll down'],...rows,Object.keys(labels),['Space','Enter','Tab','Escape','Delete','Home','End','PageUp','PageDown'],codes.slice(71,82)].map((row,i)=><div key={i} className="mt-2 flex flex-wrap gap-1">{row.map(key=><Button key={key} className="touch-none select-none" onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);press.current(key,true);}} onLostPointerCapture={()=>press.current(key,false)} onContextMenu={e=>e.preventDefault()}>{labels[key]??key.replace(/^(Key|Digit)/,'')}</Button>)}</div>)}</details>}</>;
}

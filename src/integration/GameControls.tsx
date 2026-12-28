import {useCallback,useEffect,useRef,useState,type RefObject} from 'react';
import type {BrowserRemoteSession} from './remoteSession';
import {VirtualGamepad} from './VirtualGamepad';
import {DesktopPad} from './DesktopPad';
import {Button,Slider,Switch} from '../ui';

type Native={invoke<T>(command:string,args:Record<string,unknown>):Promise<T>};
const bridge=(window as Window&{__TAURI_INTERNALS__?:Native}).__TAURI_INTERNALS__;
const trusted=['http://127.0.0.1:8787','http://localhost:18787'].includes(location.origin);
const keys=[...'WASDQERFZXCV'].map(k=>'Key'+k).concat('Digit1','Digit2','Digit3','Digit4','Space','ArrowLeft','ArrowUp','ArrowRight','ArrowDown','Escape','Enter','Tab');
const bit=(code:string)=>keys.includes(code)?1<<keys.indexOf(code):0;
type Input={keys:number;buttons:number;x:number;y:number};
const neutral=():Input=>({keys:0,buttons:0,x:32768,y:32768});
function gamepad(input:Input,step:number,deadZone:number){
 const pad=Array.from(navigator.getGamepads?.()??[]).find(p=>p?.connected&&p.mapping==='standard');
 if(!pad)return;
 const axis=(i:number)=>Math.abs(pad.axes[i]??0)>deadZone?pad.axes[i]:0;
 if(axis(0)<0)input.keys|=bit('KeyA');
 if(axis(0)>0)input.keys|=bit('KeyD');
 if(axis(1)<0)input.keys|=bit('KeyW');
 if(axis(1)>0)input.keys|=bit('KeyS');
 for(const [i,k] of ['Space','KeyC','KeyR','KeyE','KeyQ','KeyF','','','Tab','Escape','','','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].entries()){
  if(k&&pad.buttons[i]?.pressed)input.keys|=bit(k);
 }
 if(pad.buttons[7]?.pressed)input.buttons|=1;
 if(pad.buttons[6]?.pressed)input.buttons|=2;
 input.x=Math.round(Math.max(0,Math.min(65535,input.x+axis(2)*step)));
 input.y=Math.round(Math.max(0,Math.min(65535,input.y+axis(3)*step)));
}

export function GameControls({remote,local,video,cover}:{remote:BrowserRemoteSession;local:MediaStream|null;video:RefObject<HTMLVideoElement|null>;cover:boolean}){
 const [ready,setReady]=useState(false),[permitted,setPermitted]=useState(false);
 const [asking,setAsking]=useState(false),[playing,setPlaying]=useState(false);
 const [controller,setController]=useState(false),[error,setError]=useState('');
 const mode=useRef(1),[controlMode,setControlMode]=useState(1);
 const desktop=controlMode===2,virtualPad=controlMode===3;
 const releasePad=useCallback(()=>setPlaying(false),[]);
 const [deadZone,setDeadZone]=useState(20),[sensitivity,setSensitivity]=useState(58),[controllerName,setControllerName]=useState('');
 useEffect(()=>{
  if(local||!controller)return;
  const check=()=>{
   const pad=Array.from(navigator.getGamepads?.()??[]).find(value=>value?.connected&&value.mapping==='standard');
   setControllerName(pad?.id??'');
  };
  check();
  const timer=window.setInterval(check,500);
  return ()=>window.clearInterval(timer);
 },[controller,local]);
 const granted=useRef(false),version=useRef(0),pending=useRef(false);
 const input=useRef(neutral());
 const flush=useRef<()=>void>(()=>{});
 const touch=(key:string,pressed:boolean)=>{
  if(pressed)input.current.keys|=bit(key);
  else input.current.keys&=~bit(key);
  flush.current();
 };
 const id=remote.session?.id;
 const stopRef=useRef<()=>void>(()=>{});
 useEffect(()=>{
  if(!remote.watchGame)return;
  let live=true,lastSend=0;
  const waiting:ArrayBuffer[]=[];
  const stop=()=>{
   version.current++;granted.current=false;waiting.length=0;
   if(local){
    remote.sendGame(new Uint8Array([0]).buffer);
    void bridge?.invoke('desktop_stop',{}).catch(()=>{});
    void bridge?.invoke('pad_stop',{}).catch(()=>{});
    void bridge?.invoke('game_stop',{id}).catch(()=>{});
   }
   if(live){setPlaying(false);setPermitted(false);setAsking(false);}
  };
  stopRef.current=stop;
  function receive(frame:ArrayBuffer|null){
   if(!frame){stop();setReady(false);return;}
   if(!frame.byteLength){setReady(true);return;}
   const data=new DataView(frame);
   if(!local){
    const enabled=[1,2,3].includes(data.getUint8(0));setControlMode(data.getUint8(0));
    setPermitted(enabled);
    if(!enabled)setPlaying(false);
    return;
   }
   if(!granted.current||!bridge||frame.byteLength!==(mode.current===2?22:mode.current===3?14:9))return;
   const track=local.getVideoTracks()[0];if(!track?.enabled||track.readyState!=='live'||track.muted){stop();return;}
   if(pending.current){
    if(waiting.length>=8){stop();return;}
    waiting.push(frame);return;
   }
   const rev=version.current;
   pending.current=true;
   void bridge.invoke<boolean>(mode.current===2?'desktop_frame':mode.current===3?'pad_frame':'game_frame',mode.current!==1?{id,frame:Array.from(new Uint8Array(frame))}:{id,keys:data.getUint32(0),buttons:data.getUint8(4),x:data.getUint16(5),y:data.getUint16(7)})
    .then(ok=>{if(!ok&&live&&version.current===rev)stop();})
    .catch(()=>{if(live&&version.current===rev)stop();})
    .finally(()=>{pending.current=false;const next=waiting.shift();if(live&&next)receive(next);});
  }
  remote.watchGame(receive);
  const timer=setInterval(()=>{
   if(!local||!granted.current)return;
   if(!local.getVideoTracks()[0]?.enabled){stop();return;}
   if(performance.now()-lastSend>=400){remote.sendGame(new Uint8Array([mode.current]).buffer);lastSend=performance.now();}
  },100);
  return ()=>{live=false;remote.watchGame(null);clearInterval(timer);stop();};
 },[remote,local,id]);

 useEffect(()=>{
  if(local||desktop||virtualPad||!permitted)return;
  let previous='',sent=0,tick=performance.now();
  const send=()=>{
   const now=performance.now();
   const state=playing&&document.hasFocus()?{...input.current}:neutral();
   if(playing&&document.hasFocus()&&controller){
    gamepad(state,Math.min(50,now-tick)*sensitivity,deadZone/100);
    input.current.x=state.x;input.current.y=state.y;
   }
   tick=now;
   const key=[state.keys,state.buttons,state.x,state.y].join(',');
   if(key===previous&&now-sent<250)return;
   previous=key;sent=now;
   const view=new DataView(new ArrayBuffer(9));
   view.setUint32(0,state.keys);view.setUint8(4,state.buttons);view.setUint16(5,state.x);view.setUint16(7,state.y);
   remote.sendGame(view.buffer);
  };
  flush.current=send;
  const reset=()=>{input.current=neutral();setPlaying(false);};
  const keyboard=(e:KeyboardEvent)=>{
   if(!playing)return;
   if(e.code==='F12'){reset();return;}
   if(e.altKey||e.metaKey||e.ctrlKey){input.current.keys=0;return;}
   const mask=bit(e.code);
   if(!mask)return;
   e.preventDefault();
   if(e.type==='keydown')input.current.keys|=mask;
   else input.current.keys&=~mask;
   send();
  };
  const area=video.current?.parentElement;
  const mouse=(e:PointerEvent)=>{
   const el=video.current;
   if(!playing||!el?.videoWidth||!area)return;
   const box=el.getBoundingClientRect();
   const scale=(cover?Math.max:Math.min)(box.width/el.videoWidth,box.height/el.videoHeight);
   const w=el.videoWidth*scale,h=el.videoHeight*scale;
   const x=(e.clientX-box.left-(box.width-w)/2)/w,y=(e.clientY-box.top-(box.height-h)/2)/h;
   if(e.type==='pointerdown'&&(x<0||x>1||y<0||y>1))return;
   e.preventDefault();
   if(e.type==='pointerdown')area.setPointerCapture(e.pointerId);
   input.current.x=Math.round(65535*Math.min(1,Math.max(0,x)));
   input.current.y=Math.round(65535*Math.min(1,Math.max(0,y)));
   input.current.buttons=e.type==='pointercancel'?0:e.buttons&3;
   send();
  };
  const menu=(e:Event)=>{if(playing)e.preventDefault();};
  const events=['pointerdown','pointermove','pointerup','pointercancel'] as const;
  for(const name of events)area?.addEventListener(name,mouse,true);
  area?.addEventListener('contextmenu',menu);
  window.addEventListener('blur',reset);
  window.addEventListener('keydown',keyboard);window.addEventListener('keyup',keyboard);
  const timer=setInterval(send,playing?16:200);send();
  return ()=>{
   flush.current=()=>{};clearInterval(timer);input.current=neutral();
   remote.sendGame(new ArrayBuffer(9));
   window.removeEventListener('blur',reset);
   window.removeEventListener('keydown',keyboard);window.removeEventListener('keyup',keyboard);
   for(const name of events)area?.removeEventListener(name,mouse,true);
   area?.removeEventListener('contextmenu',menu);
  };
 },[desktop,virtualPad,controller,playing,permitted,local,remote,video,cover,deadZone,sensitivity]);

 async function allow(selected:1|2|3=1){
  const full=selected===2;
  if(!bridge||!local?.getVideoTracks()[0]?.enabled)return;
  const rev=++version.current;
  setAsking(true);setError('');
  try{
   mode.current=selected;setControlMode(selected);
   if(full){
    const {width,height,displaySurface}=local.getVideoTracks()[0].getSettings();
    if(displaySurface!=='monitor'||!width||!height)throw Error('Choose an entire monitor first.');
    await bridge.invoke('desktop_request',{id,width,height});
   }else await bridge.invoke(selected===3?'pad_request':'game_request',{id});
   if(version.current!==rev||!local.getVideoTracks()[0]?.enabled){stopRef.current();return;}
   granted.current=true;setPermitted(true);remote.sendGame(new Uint8Array([mode.current]).buffer);
  }catch(reason){if(version.current===rev)setError(selected!==1?(typeof reason==='string'?reason:reason instanceof Error?reason.message:'Use the updated Windows Client and approve the shared monitor locally.'):'No input granted. Use Locat Client for Windows and keep the selected game in focus.');}
  finally{if(version.current===rev)setAsking(false);}
 }
 if(!ready)return null;
 return <section className="mt-3 space-y-2 rounded-xl bg-s2 p-4">
  <h3 className="text-sm font-semibold">{desktop&&permitted?'Desktop':'Remote'} controls · {permitted?'Host approved':'View only'}</h3>
  {local?<><p className="text-xs text-ink-2">Share one entire monitor for desktop control. On a multi-monitor PC, move the host mouse onto the shared monitor and press F11 when asked. F12 or closing the stop panel ends desktop control. For game controls, share the game window first. Allow input only for that same window. Changing focus or pressing F12 on the host revokes control. Permission lasts up to ten minutes.</p>
  {permitted||asking?<Button onClick={()=>stopRef.current()}>Revoke controls</Button>:<div className="flex flex-wrap gap-2"><Button disabledReason={!bridge||!trusted?'Requires Locat Client for Windows on a trusted connection.':local.getVideoTracks()[0]?.getSettings().displaySurface!=='monitor'?'Share your entire monitor to enable desktop control.':null} onClick={()=>void allow(2)}>Allow desktop control</Button><Button disabledReason={!bridge||!trusted?'Requires the Windows client on its local PC or paired Pi connection.':null} onClick={()=>void allow()}>Allow game controls</Button><Button disabledReason={!bridge||!trusted?'Requires Locat Client for Windows on a trusted connection.':null} onClick={()=>void allow(3)}>Allow virtual gamepad</Button></div>}</>:permitted?<><div className="flex flex-wrap gap-2">
  <Button variant="primary" onClick={()=>setPlaying(!playing)}>{playing?'Release controls':'Take controls'}</Button></div>
  {virtualPad?<VirtualGamepad playing={playing} remote={remote} release={releasePad}/>:desktop?<DesktopPad playing={playing} remote={remote} cover={cover} video={video} release={()=>setPlaying(false)}/>:<>{playing&&<div className="grid grid-cols-4 gap-2 sm:grid-cols-8">{[['KeyA','Left'],['KeyW','Up'],['KeyS','Down'],['KeyD','Right'],['Space','Jump'],['KeyE','Use'],['KeyR','Reload'],['Escape','Menu']].map(([key,label])=><Button key={key} className="touch-none select-none" onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);touch(key,true);}} onLostPointerCapture={()=>touch(key,false)} onContextMenu={e=>e.preventDefault()}>{label}</Button>)}</div>}
  <Switch checked={controller} label="Map standard controller" onChange={setController} description="Left stick moves with WASD. Right stick moves the pointer. Triggers click. A jumps, B crouches, X reloads and Y interacts."/>
  {controller&&<div className="space-y-2">
   <p role="status" className="text-xs text-ink-2">{controllerName||'Press a button on a connected standard controller to wake it.'}</p>
   <Slider label="Stick dead zone" value={deadZone} min={5} max={40} onChange={setDeadZone} format={value=>value+'%'}/>
   <Slider label="Pointer sensitivity" value={sensitivity} min={15} max={120} onChange={setSensitivity}/>
  </div>}
  <p className="text-xs text-ink-2">Press F12 to release. Supported keys include WASD, QERF, ZXCV, 1–4, arrows, Space, Escape, Enter and Tab. Use the video for left and right clicks. Games requiring raw input or a virtual controller may ignore these controls.</p></>}</>:<p className="text-xs text-ink-2">The host can separately approve desktop or game input from Locat Client for Windows.</p>}
  {error&&<p role="alert" className="text-sm text-warn">{error}</p>}
 </section>;
}

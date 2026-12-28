import {useCallback,useEffect,useRef,useState} from 'react';import {useSession} from '../app/session';import {Screen} from '../layouts/Screen';import {Badge,Button,InfoTip,StateView,Switch} from '../ui';import {BrowserLinkClient} from './linkClient';import {BrowserRemoteSession,type RemoteSession} from './remoteSession';import type {LinkDevice,LinkPair} from './LiveDevices';
import {RemoteInvite} from './RemoteInvite';
import {invitationKey} from './remoteInviteKey';
import {GameControls} from './GameControls';
import {RemoteToolbar} from './RemoteToolbar';
const qualityProfiles = {
  Auto: true,
  "Save bandwidth": {width:{ideal:1280},height:{ideal:720},frameRate:{ideal:10,max:15}},
  "Sharp text": {width:{ideal:1920},height:{ideal:1080},frameRate:{ideal:15,max:20}},
  "Game video · 60 fps target": {width:{ideal:1920},height:{ideal:1080},frameRate:{ideal:60,max:60}},
  Motion: {width:{ideal:1920},height:{ideal:1080},frameRate:{ideal:30,max:30}},
} as const;
const profileBitrates:Partial<Record<keyof typeof qualityProfiles,number>>={
 'Save bandwidth':2500000,'Sharp text':5000000,'Game video · 60 fps target':16000000,Motion:8000000,
};

export function LiveRemote(){const {user}=useSession();const isAdmin=Boolean((user as {isAdmin?:boolean;role?:string}|null)?.isAdmin||(user as {role?:string}|null)?.role==='admin');return user?<OwnedRemote key={user.id} accountId={user.id} isAdmin={isAdmin}/>:<Screen title="Remote" subtitle="Consented browser screen viewing"><StateView kind="offline" title="Sign in and pair devices first" body="Local mode cannot authorize remote access."/></Screen>;}
function OwnedRemote({accountId,isAdmin}:{accountId:string;isAdmin:boolean}){const busyRef=useRef(false);const [networkTraversal,setNetworkTraversal]=useState(false),[relayOnly,setRelayOnly]=useState(false);const [wolTargets,setWolTargets]=useState<{id:string;name:string}[]>([]);const [hostNote,setHostNote]=useState('');const [powerOpen,setPowerOpen]=useState(false);
 useEffect(()=>{if(!isAdmin)return;void fetch('/api/control/wol',{credentials:'same-origin'}).then(r=>r.ok?r.json() as Promise<{targets?:{id:string;name:string}[]}>:null).then(d=>{if(d?.targets)setWolTargets(d.targets);}).catch(()=>{});},[isAdmin]);
 async function hostControl(action:'lock'|'mute'|'vol-up'|'vol-down'|'sleep'){setHostNote('');try{const r=await fetch('/api/admin/host-control',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({action})});if(!r.ok)throw new Error('Action failed');setHostNote(`Host command sent: ${action}`);}catch(err){setError(err instanceof Error?err.message:'Host control failed');}}const [snapshot,setSnapshot]=useState<{devices:LinkDevice[];pairs:LinkPair[];currentDeviceId:number}|null>(null),[sessions,setSessions]=useState<RemoteSession[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState(''),[state,setState]=useState('idle'),[activeId,setActiveId]=useState<string|null>(null);const [linkClient,setLinkClient]=useState<BrowserLinkClient|null>(null);const client=useRef<BrowserLinkClient|null>(null),active=useRef<BrowserRemoteSession|null>(null),video=useRef<HTMLVideoElement|null>(null),capture=useRef<MediaStream|null>(null),epoch=useRef(0);
 const guestKeys=useRef(new Map<string,CryptoKey>());
 const rememberGuest=(id:string,key:CryptoKey)=>{
  if(guestKeys.current.size>=16)guestKeys.current.delete(guestKeys.current.keys().next().value!);
  guestKeys.current.set(id,key);
 };
 const [currentSession,setCurrentSession]=useState<{remote:BrowserRemoteSession;stream:MediaStream|null}|null>(null);
 const [pointerReady,setPointerReady]=useState(false);
 const [point,setPoint]=useState<{x:number;y:number}|null>(null);
 useEffect(()=>{if(!point)return;const timer=setTimeout(()=>setPoint(null),2500);return()=>clearTimeout(timer);},[point]);
 const [switchingDisplay,setSwitchingDisplay]=useState(false);
 const [cover,setCover]=useState(false);
 const [shareAudio,setShareAudio]=useState(false);
 const [surface,setSurface]=useState<'any'|'monitor'|'window'|'browser'>('any');
 const [profile,setProfile]=useState<keyof typeof qualityProfiles>('Auto');
 const invalidate=useCallback(()=>{epoch.current++;},[]);
 const clearLocal=useCallback(()=>{active.current?.dispose();active.current=null;setCurrentSession(null);setCover(false);setPoint(null);setPointerReady(false);capture.current?.getTracks().forEach(track=>track.stop());capture.current=null;if(video.current){const stream=video.current.srcObject as MediaStream|null;stream?.getTracks().forEach(track=>track.stop());video.current.srcObject=null;}},[]);
 useEffect(()=>{const current=new BrowserLinkClient(accountId);client.current=current;let live=true,pending=false;const poll=async()=>{if(pending)return;pending=true;try{const [devices,remote]=await Promise.all([current.request('devices'),current.request('remote/sessions')]);if(live){setLinkClient(current);setSnapshot(devices);setSessions(remote.sessions);setError('');}}catch(error){if(live){invalidate();clearLocal();setBusy(false);setActiveId(null);setState('disconnected');setError(error instanceof Error?error.message:'Remote connection failed');}}finally{pending=false;}};void poll();const timer=setInterval(()=>void poll(),5000);return()=>{live=false;clearInterval(timer);invalidate();const session=active.current?.session;if(session)void current.request('remote/close',{id:session.id}).catch(()=>{}).finally(()=>current.close());else current.close();clearLocal();client.current=null;setLinkClient(null);};},[accountId,clearLocal,invalidate]);
 async function run(task:()=>Promise<void>){if(busyRef.current)return;busyRef.current=true;const version=epoch.current;setBusy(true);setError('');try{await task();}catch(error){if(version===epoch.current)setError(error instanceof Error?error.message:'Remote operation failed');}finally{busyRef.current=false;if(version===epoch.current)setBusy(false);}}
 async function refresh(){if(!client.current)return;const value=await client.current.request('remote/sessions');setSessions(value.sessions);}
 async function connect(session:RemoteSession,stream?:MediaStream){if(!client.current||!snapshot)throw new Error('Device identity unavailable');clearLocal();capture.current=stream??null;const version=epoch.current;const guestKey=session.guest?await invitationKey(guestKeys.current.get(session.pairId),session.pairId):undefined;
 if(version!==epoch.current){stream?.getTracks().forEach(t=>t.stop());return;}
 const remote=new BrowserRemoteSession(client.current,session,snapshot.currentDeviceId,{
 pointerReady:ready=>{if(version===epoch.current)setPointerReady(ready);},
 point:(x,y)=>{if(version===epoch.current)setPoint({x,y});},
 stream:stream=>{if(version===epoch.current&&video.current){video.current.srcObject=stream;void video.current.play().catch(error=>setError(error.message));}},state:value=>{if(version===epoch.current){setState(value);if(['closed','expired','denied'].includes(value)){clearLocal();setActiveId(null);}}},error:message=>{if(version===epoch.current){clearLocal();setActiveId(null);setState('failed');setError(message);}}},{networkTraversal,relayOnly,shareAudio,guestKey,videoBitrate:profileBitrates[profile]});active.current=remote;setCurrentSession({remote,stream:stream??null});setActiveId(session.id);
 if(stream&&video.current)video.current.srcObject=stream;
 try{await remote.start(stream);if(stream&&video.current?.play)void video.current.play()?.catch(()=>{});}
 catch(error){if(active.current===remote){clearLocal();setActiveId(null);setState('failed');}throw error;}}
 function chooseAnotherDisplay(){
  const remote=active.current;
  if(!remote||!capture.current)return;
  void run(async()=>{
   setSwitchingDisplay(true);
   let next:MediaStream|undefined;
   try{
    const baseVideo=qualityProfiles[profile];
    const videoConstraint=surface==='any'?baseVideo:{...(typeof baseVideo==='object'?baseVideo:{}),displaySurface:surface};
    next=await navigator.mediaDevices.getDisplayMedia({video:videoConstraint,audio:false});
    const track=next.getVideoTracks()[0];
    if(track&&profile.startsWith('Game'))track.contentHint='motion';
    if(active.current!==remote)return;
    await remote.switchDisplay(next);
    if(active.current!==remote)return;
    capture.current=next;
    setCurrentSession({remote,stream:next});
    setPoint(null);
    if(video.current){video.current.srcObject=next;void video.current.play().catch(()=>{});}
    next=undefined;
   }finally{
    next?.getTracks().forEach(track=>track.stop());
    setSwitchingDisplay(false);
   }
  });
 }
 const stop=useCallback(()=>{
   const remote=active.current;
   invalidate();clearLocal();setActiveId(null);setBusy(false);setState('closed');
   if(remote)void remote.stop().catch(()=>setError('Sharing stopped locally. The server could not confirm closure.'));
 },[clearLocal,invalidate,setBusy,setError]);
 useEffect(()=>{
    const end=()=>{if(active.current||capture.current||busyRef.current)stop();};
    const key=(event:KeyboardEvent)=>{if(event.ctrlKey&&event.shiftKey&&event.code==='KeyX')end();};
    window.addEventListener('pagehide',end);window.addEventListener('keydown',key);
    return ()=>{window.removeEventListener('pagehide',end);window.removeEventListener('keydown',key);};
 },[stop]);
 const capable=typeof RTCPeerConnection!=='undefined';const canCapture=typeof navigator.mediaDevices?.getDisplayMedia==='function';return <Screen title="Remote" subtitle="Screen sharing &amp; remote play" actions={<div className="flex items-center gap-1.5"><InfoTip title="Remote Screen Sharing" body="PC and Linux browsers support sharing your entire screen, a single window, or a tab. Android WebView can view PC screens, while Android OS blocks browser-based screen capture." /><Button size="sm" disabled={busy} onClick={()=>void run(refresh)}>Refresh</Button></div>}><div className="mx-auto max-w-6xl space-y-4">{error&&<p role="alert" className="text-danger">{error}</p>}{!capable?<StateView kind="error" title="WebRTC is unavailable in this browser"/>:!snapshot?<p role="status">Checking this device…</p>:<>
 {isAdmin&&(
  <div className="rounded-2xl px-4 py-2.5 surface-card">
   <div className="flex items-center justify-between gap-2">
    <button type="button" onClick={()=>setPowerOpen(o=>!o)} className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-ink-2 hover:text-ink">
     <span>PC Power &amp; Volume</span>
     <span className="text-[10px] text-ink-3">{powerOpen?'▲':'▼'}</span>
    </button>
    <div className="flex items-center gap-1.5">
     {hostNote&&<span className="text-xs font-semibold text-ember">{hostNote}</span>}
     {wolTargets.slice(0,1).map(t=><Button key={t.id} size="sm" variant="primary" onClick={()=>{void fetch('/api/control/wol',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:t.id})}).then(()=>setHostNote(`Wake sent to ${t.name}`)).catch(()=>setError('Wake failed'));}}>Wake {t.name}</Button>)}
    </div>
   </div>
   {powerOpen&&(
    <div className="mt-2.5 flex flex-wrap gap-2 border-t border-line/60 pt-2.5">
     {wolTargets.slice(1).map(t=><Button key={t.id} size="sm" variant="primary" onClick={()=>{void fetch('/api/control/wol',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:t.id})}).then(()=>setHostNote(`Wake sent to ${t.name}`)).catch(()=>setError('Wake failed'));}}>Wake {t.name}</Button>)}
     <Button size="sm" variant="secondary" onClick={()=>void hostControl('sleep')}>Sleep PC</Button>
     <Button size="sm" variant="secondary" onClick={()=>void hostControl('lock')}>Lock PC</Button>
     <Button size="sm" variant="ghost" onClick={()=>void hostControl('mute')}>Mute</Button>
     <Button size="sm" variant="ghost" onClick={()=>void hostControl('vol-down')}>Vol -</Button>
     <Button size="sm" variant="ghost" onClick={()=>void hostControl('vol-up')}>Vol +</Button>
    </div>
   )}
  </div>
 )}
 {linkClient&&<RemoteInvite client={linkClient} sessions={sessions} remember={rememberGuest} refresh={refresh} disabled={busy||!!activeId} host={canCapture}/>}
 <div className="space-y-3 rounded-2xl p-4 surface-card">
 <div className="grid gap-3 sm:grid-cols-2">
 <label className="block text-sm font-semibold">Share mode
  <select className="premium-select mt-1.5 w-full" value={surface} disabled={!!activeId||busy||!canCapture} onChange={e=>setSurface(e.target.value as 'any'|'monitor'|'window'|'browser')}>
   <option value="any">System picker (any)</option>
   <option value="monitor">Entire screen</option>
   <option value="window">Single app window</option>
   <option value="browser">Single browser tab</option>
  </select>
 </label>
 <label className="block text-sm font-semibold">Capture quality
  <select className="premium-select mt-1.5 w-full" value={profile} disabled={!!activeId||busy} onChange={e=>setProfile(e.target.value as keyof typeof qualityProfiles)}>
   {Object.keys(qualityProfiles).map(name=><option key={name}>{name}</option>)}
  </select>
 </label>
 </div>
 <Switch label="Include game or tab audio" checked={shareAudio} disabledReason={activeId||busy?"Stop sharing to change audio.":null} onChange={setShareAudio}/>
 <Switch label="Allow server-configured STUN/TURN" checked={networkTraversal} disabledReason={activeId||busy?"Stop the active session first":null} onChange={value=>{setNetworkTraversal(value);if(!value)setRelayOnly(false);}}/><Switch label="Use TURN relay only" checked={relayOnly} disabledReason={!networkTraversal?"Enable STUN/TURN first":activeId||busy?"Stop the active session first":null} onChange={setRelayOnly}/></div>
<div className="flex flex-wrap gap-3">{snapshot.pairs.filter(pair=>pair.status==='verified').map(pair=>{const peer=snapshot.devices.find(row=>row.id===(pair.deviceA===snapshot.currentDeviceId?pair.deviceB:pair.deviceA));return peer&&!peer.revokedAt?<Button key={pair.id} disabled={busy||!!activeId} onClick={()=>void run(async()=>{await client.current!.sharedKey(pair.id,peer.id);await client.current!.request('remote/create',{pairId:pair.id,host:peer.id});await refresh();})}>Request screen from {peer.name}</Button>:null;})}</div>
 <div className="rounded-2xl p-5 surface-card"><div className="mb-3 flex items-center gap-3"><h2 className="flex-1 text-base font-bold tracking-tight">Session · {state}</h2><Button disabled={!activeId} onClick={stop}>Stop session</Button></div><div className="relative overflow-hidden rounded-xl touch-none"><video ref={video} style={{objectFit:cover?"cover":"contain"}} playsInline muted className="aspect-video w-full rounded-xl bg-black object-contain ring-1 ring-white/10" aria-label="Remote screen view"/>
 {pointerReady&&currentSession&&!currentSession.stream&&<button type="button" className="absolute inset-0 cursor-crosshair" aria-label="Point on host preview" onClick={event=>{
  const element=video.current;
  if(!element?.videoWidth)return;
  const rect=element.getBoundingClientRect();
  const scale=(cover?Math.max:Math.min)(rect.width/element.videoWidth,rect.height/element.videoHeight);
  const w=element.videoWidth*scale,h=element.videoHeight*scale;
  const x=event.detail?(event.clientX-rect.left-(rect.width-w)/2)/w:0.5;
  const y=event.detail?(event.clientY-rect.top-(rect.height-h)/2)/h:0.5;
  if(x<0||x>1||y<0||y>1)return;
  currentSession.remote.point(x,y);setPoint({x,y});
 }}/>}
 {point&&<RemotePoint point={point} video={video} cover={cover}/>}
 </div>
 {pointerReady&&<p className="mt-2 text-xs text-ink-2">{currentSession?.stream?'Pointer hints appear on this preview. Game input needs separate permission.':'Without game controls, clicking the picture only highlights the host preview.'}</p>}
 {currentSession?.stream&&<div className="mt-3 flex flex-wrap items-center gap-2">
 <Button disabled={busy} onClick={chooseAnotherDisplay}>Share another display</Button>
 <span className="text-xs text-ink-2">Choose a monitor or window in the system picker. Switching ends input permission and stops sharing audio.</span>
 </div>}
 {activeId&&currentSession&&!switchingDisplay&&<GameControls key={'game'+activeId} remote={currentSession.remote} local={currentSession.stream} video={video} cover={cover}/>}
 {activeId&&currentSession&&<RemoteToolbar key={activeId} cover={cover} toggleFit={()=>setCover(!cover)} session={currentSession.remote} local={currentSession.stream} video={video} stop={stop}
 peer={currentSession.remote.session.peerName??snapshot.devices.find(d=>d.id===(currentSession.stream?currentSession.remote.session.viewer:currentSession.remote.session.host))?.name??'Paired device'}/>}
 <p className="mt-2 text-xs text-ink-3">Ctrl + Shift + X stops sharing immediately.</p></div>
 <h2 className="pt-2 text-xs font-bold uppercase tracking-[0.14em] text-ink-3">Remote requests and sessions</h2>{sessions.length?sessions.map(session=><article key={session.id} className="space-y-3 rounded-2xl p-4 surface-card"><div className="flex flex-wrap items-center gap-3"><p className="flex-1">{session.host===snapshot.currentDeviceId?'Incoming viewing request':'Requested screen'} · {session.peerName??snapshot.devices.find(row=>row.id===(session.host===snapshot.currentDeviceId?session.viewer:session.host))?.name??'Unavailable peer'}</p><Badge>{session.status}</Badge></div><div className="flex flex-wrap gap-2">{session.status==='pending'&&session.host===snapshot.currentDeviceId&&<><Button disabled={busy||!!activeId||!canCapture} onClick={()=>{const version=epoch.current;void run(async()=>{let stream:MediaStream|undefined;try{stream=await navigator.mediaDevices.getDisplayMedia({video:surface==='any'?qualityProfiles[profile]:{...(typeof qualityProfiles[profile]==='object'?qualityProfiles[profile]:{}),displaySurface:surface},audio:shareAudio});if(profile.startsWith('Game'))for(const track of stream.getVideoTracks())track.contentHint='motion';if(version!==epoch.current){stream.getTracks().forEach(track=>track.stop());return;}if(stream.getVideoTracks().length!==1 || stream.getVideoTracks()[0].readyState==='ended')throw new Error('Select one active display.');
 const source=stream;
 const device=client.current!;
 capture.current=source;setState('authorizing');setActiveId(session.id);
 if(session.guest)await invitationKey(guestKeys.current.get(session.pairId),session.pairId);else await device.sharedKey(session.pairId,session.viewer);
 if(version!==epoch.current || source.getVideoTracks()[0].readyState==='ended')return;
 await device.request('remote/decide',{id:session.id,approved:true});
 if(version!==epoch.current || source.getVideoTracks()[0].readyState==='ended'){
   await device.request('remote/close',{id:session.id});return;
 }
 capture.current=null;
 await connect({...session,status:'active',expiresAt:Date.now()+1200000},source);stream=undefined;await refresh();}finally{if(stream){stream.getTracks().forEach(track=>track.stop());if(capture.current===stream){capture.current=null;setActiveId(null);setState('closed');}}}});}}>Choose screen and approve</Button><Button variant="ghost" disabled={busy} onClick={()=>void run(async()=>{await client.current!.request('remote/decide',{id:session.id,approved:false});await refresh();})}>Deny request</Button></>}{session.status==='active'&&session.viewer===snapshot.currentDeviceId&&<Button disabled={busy||!!activeId} onClick={()=>void run(()=>connect(session))}>Connect as viewer</Button>}{['pending','active'].includes(session.status)&&<Button variant="ghost" disabled={busy} onClick={()=>void run(async()=>{if(activeId===session.id){clearLocal();setActiveId(null);setState('closed');}await client.current!.request('remote/close',{id:session.id});await refresh();})}>Close request</Button>}</div></article>):<StateView kind="empty" title="No remote sessions" body="Use a guest code or pair your own devices in Devices."/>}
 {!canCapture&&<p className="text-sm text-ink-3">This device cannot share a display. It may view an approved peer if WebRTC connectivity is available.</p>}</>}
 </div></Screen>;
}

function RemotePoint({point,video,cover}:{point:{x:number;y:number};video:React.RefObject<HTMLVideoElement|null>;cover:boolean}){
 const [pos,setPos]=useState<{left:number;top:number}|null>(null);
 useEffect(()=>{
  const element=video.current;if(!element)return;
  const place=()=>{
   if(!element.videoWidth)return;
   const w=element.clientWidth,h=element.clientHeight;
   const scale=(cover?Math.max:Math.min)(w/element.videoWidth,h/element.videoHeight);
   setPos({left:w/2+(point.x-.5)*element.videoWidth*scale,top:h/2+(point.y-.5)*element.videoHeight*scale});
  };
  const observer=new ResizeObserver(place);observer.observe(element);element.addEventListener("resize",place);
  return()=>{observer.disconnect();element.removeEventListener("resize",place);};
 },[point,video,cover]);
 return pos?<span data-testid="remote-pointer" style={pos} className="pointer-events-none absolute size-6 -translate-x-1/2 -translate-y-1/2 rounded-full bg-ember/70 ring-2 ring-white shadow-lg"/>:null;
}

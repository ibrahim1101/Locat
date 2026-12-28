import { useEffect, useState, type RefObject } from "react";
import { Button, Badge } from "../ui";
import type { BrowserRemoteSession } from "./remoteSession";

function toggleVideoSound(element:HTMLVideoElement){
 element.muted=!element.muted;
 return element.muted;
}
type Stats = Awaited<ReturnType<BrowserRemoteSession["metrics"]>>;
export function RemoteToolbar({session, video, local, peer, stop, cover, toggleFit}:{
  session: BrowserRemoteSession; video: RefObject<HTMLVideoElement|null>; local: MediaStream|null;
  peer: string; stop():void; cover:boolean; toggleFit():void;
}){
  const [stats,setStats]=useState<Stats>(null);
  const [muted,setMuted]=useState(true);
  const [paused,setPaused]=useState(false);
  const [lowLatency,setLowLatency]=useState(false);

  const [error,setError]=useState("");
  const [remaining,setRemaining]=useState(1200);
  useEffect(()=>{
    let live=true,requesting=false;
    const sample=async()=>{
      const left=Math.max(0,Math.ceil((session.session.expiresAt-Date.now())/1000));
      setRemaining(Math.min(left,1200));
      if(requesting||!session.metrics)return;
      requesting=true;
      try{const next=await session.metrics();if(live)setStats(next);}
      catch{if(live)setStats(null);}
      finally{requesting=false;}
    };
    void sample();
    const timer=window.setInterval(()=>void sample(),1000);
    return ()=>{live=false;clearInterval(timer);};
  },[session]);

  async function expand(mode:"fullscreen"|"pip"){
    const element=video.current;if(!element)return;
    try{
      setError("");
      if(mode==="pip"){
        if(document.pictureInPictureElement)await document.exitPictureInPicture();
        else await element.requestPictureInPicture();
      }else if(document.fullscreenElement)await document.exitFullscreen();
      else await element.parentElement?.parentElement?.requestFullscreen();
    }catch{setError("This display mode is unavailable. Keep the session in this window.");}
  }
  return <div className="mt-3 space-y-3">
    {!local&&<Button size="sm" disabledReason={!session.supportsLowLatencyPlayback()?'The stream or browser does not offer adjustable buffering.':null} onClick={()=>{
      if(session.setLowLatencyPlayback(!lowLatency)){setError('');setLowLatency(!lowLatency);}
      else setError('Could not change playback buffering on this device.');
    }}>{lowLatency?'Use automatic buffering':'Prefer lower latency'}</Button>}

    <div className="flex flex-wrap items-center gap-2 text-sm">
      <Badge>{local?(paused?"Sharing paused":"Sharing with"):"Viewing"}</Badge>
      <strong>{peer}</strong>
      <span className="ml-auto font-mono text-xs text-ink-2">{Math.floor(remaining/60)}m {remaining%60}s left</span>
    </div>
    <div className="flex flex-wrap gap-2">
      {local && <Button size="sm" onClick={()=>{
        for(const track of local.getTracks())track.enabled=paused;
        setPaused(!paused);
      }}>{paused?"Resume sharing":"Pause sharing"}</Button>}
      {!local&&<Button size="sm" onClick={()=>{
        const el=video.current;
        if(!el||!(el.srcObject instanceof MediaStream)||!el.srcObject.getAudioTracks().length){setError("The host is not sending audio.");return;}
        setMuted(toggleVideoSound(el));setError("");
      }}>{muted?"Enable sound":"Mute sound"}</Button>}
      <Button size="sm" onClick={toggleFit}>{cover?"Fit screen":"Fill screen"}</Button>
      {document.fullscreenEnabled && <Button size="sm" onClick={()=>void expand("fullscreen")}>Full screen</Button>}
      {!local && document.pictureInPictureEnabled && <Button size="sm" onClick={()=>void expand("pip")}>Picture in picture</Button>}
      <Button size="sm" variant="ghost" onClick={stop}>End now</Button>
    </div>
    {paused && <p className="text-sm text-ink-2">The viewer receives black frames. End the session to release capture.</p>}
    {stats && <div className="flex flex-wrap gap-3 font-mono text-xs text-ink-3">
      {stats.width>0 && <span>{stats.width} × {stats.height}</span>}
      {stats.fps>0 && <span>{Math.round(stats.fps)} fps</span>}
      {stats.kbps!==null && <span>{stats.kbps} kb/s</span>}
      {stats.rtt!==null && <span>{stats.rtt} ms round trip</span>}
      {stats.rtt!==null && <span>{stats.relayed?"Relay":"Direct"}</span>}
    </div>}
    {error && <p role="alert" className="text-sm text-danger">{error}</p>}
  </div>;
}

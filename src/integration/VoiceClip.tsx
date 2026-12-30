import {useEffect,useState} from 'react';

export function VoiceClip({url}:{url:string}){
 const [peaks,setPeaks]=useState<number[]>([]);
 useEffect(()=>{
  const abort=new AbortController();
  async function decode(){
   const bytes=await (await fetch(url,{signal:abort.signal})).arrayBuffer();
   if(bytes.byteLength>2*1024*1024||abort.signal.aborted)return;
   const ctx=new OfflineAudioContext(1,1,16000);
   const buffer=await ctx.decodeAudioData(bytes);
   const data=buffer.getChannelData(0);
   const levels=Array.from({length:48},(_,i)=>{
    let max=0;
    for(let j=Math.floor(i*data.length/48);j<(i+1)*data.length/48;j+=4)max=Math.max(max,Math.abs(data[j]));
    return max;
   });
   const peak=Math.max(.01,...levels);
   if(!abort.signal.aborted)setPeaks(levels.map(level=>Math.max(2,Math.round(level/peak*30))));
  }
  void decode().catch(()=>{});
  return ()=>abort.abort();
 },[url]);
 return <div className="w-60 max-w-full rounded-2xl bg-s2 p-2">
  {peaks.length>0&&<div aria-hidden className="flex h-9 items-center justify-center gap-0.5">
   {peaks.map((height,i)=><span key={i} className="w-0.5 rounded-full bg-ember" style={{height}}/>)}
  </div>}
  <audio controls src={url} className="h-9 w-full"/>
 </div>;
}

import {useRef,useState,useEffect,type RefObject} from 'react';
import {Button} from '../ui';
export function Spectrum({audio}:{audio:RefObject<HTMLAudioElement|null>}){
 const graph=useRef<{ctx:AudioContext;meter:AnalyserNode}|null>(null);
 const [active,set]=useState(false),[error,warn]=useState('');
 const ref=useRef<HTMLCanvasElement>(null);
 useEffect(()=>()=>{void graph.current?.ctx.close();graph.current=null;},[]);
 useEffect(()=>{
  if(!active||!graph.current)return;
  const {meter}=graph.current;
  const bins=new Uint8Array(meter.frequencyBinCount);
  let frame=0;
  function draw(){
   const canvas=ref.current,ctx=canvas?.getContext('2d');
   if(!canvas||!ctx)return;
   meter.getByteFrequencyData(bins);
   ctx.clearRect(0,0,480,84);ctx.fillStyle=getComputedStyle(canvas).color;
   for(let i=0;i<60;i++){const h=2+bins[Math.floor(Math.pow(i/60,2)*240)]*.31;ctx.fillRect(i*8,42-h/2,5,h);}
   frame=requestAnimationFrame(draw);
  }
  draw();return()=>cancelAnimationFrame(frame);
 },[active]);
 async function toggle(){
  if(!audio.current)return;
  try{
   if(!graph.current){
    const ctx=new AudioContext(),meter=ctx.createAnalyser();meter.fftSize=512;
    await ctx.resume();if(!audio.current){void ctx.close();return;}
    ctx.createMediaElementSource(audio.current).connect(meter).connect(ctx.destination);graph.current={ctx,meter};
   }
   await graph.current.ctx.resume();set(!active);
  }catch{warn('Visualizer unavailable for this player.');}
 }
 return <div className="text-center">{active&&<canvas width="480" height="84" className="w-full text-ember" ref={ref}/>}<Button size="sm" variant="ghost" onClick={()=>void toggle()}>{active?'Hide visualizer':'Visualizer'}</Button>{error}</div>;
}

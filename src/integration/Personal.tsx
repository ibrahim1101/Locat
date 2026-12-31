import {useEffect,useState} from 'react';
import {usePersonal} from './usePersonal';
import {Button} from '../ui';
export function PersonalSettings({peer}:{peer?:string}={}){
 const {style,save}=usePersonal(peer);
 const [error,warn]=useState('');
 const files=[['wall','Chat wallpaper','image/png,image/jpeg,image/webp,image/gif'],['banner','Incoming call image','image/png,image/jpeg,image/webp,image/gif'],['tone','In-app ringtone','audio/*'],['font','Custom font','.woff2,.ttf,.otf']] as const;
 return <details className="space-y-4 rounded-2xl p-5 surface-card"><summary className="cursor-pointer font-semibold">{peer?'Wallpaper & ringtone':'Personalise this device'}</summary>
 {!peer&&<>
 <label className="flex justify-between">Accent<input type="color" value={style.accent||'#ee702e'} onChange={e=>save({accent:e.target.value})}/></label>
 <label className="block"><input type="checkbox" checked={!!style.motion} onChange={e=>save({motion:e.target.checked})}/> Animated chat background</label>
 <label className="block"><input type="checkbox" checked={!!style.click} onChange={e=>save({click:e.target.checked})}/> Button sounds</label>
 </>}{files.filter(([k])=>!peer||k==="wall"||k==="tone").map(([key,label,accept])=><div key={key}><label className="text-sm font-semibold">{label}<input type="file" className="block w-full text-xs" accept={accept} onChange={e=>{
 const file=e.target.files?.[0];e.target.value='';if(!file)return;warn('');
 if(file.size>800000||!file.size){warn('Choose a file smaller than 800 KB.');return;}
 if(key==='font'?!/\.(woff2|ttf|otf)$/i.test(file.name):key==='tone'?!file.type.startsWith('audio/'):!accept.split(',').includes(file.type)){warn('Unsupported file type.');return;}
 const reader=new FileReader();reader.onload=()=>{try{save({[key]:reader.result});}catch{warn('Storage full. Choose a smaller file.');}};reader.readAsDataURL(file);
 }}/></label>{style[key]&&<Button size="sm" onClick={()=>save({[key]:undefined})}>Remove {label}</Button>}</div>)}
 {!peer&&<Button size="sm" onClick={()=>save({accent:undefined})}>Reset accent</Button>}
 <p className="text-xs text-ink-2">Up to 800 KB per file. Stored locally outside Vault. Use a short audio clip for calls.</p>{error&&<p role="alert">{error}</p>}</details>;
}
export function PersonalEffects(){
 const {style:{accent,font,click}}=usePersonal();
 useEffect(()=>{
  const root=document.documentElement;
  if(accent&&/^#[a-f0-9]{6}$/i.test(accent)){
   const [r,g,b]=[1,3,5].map(i=>parseInt(accent.slice(i,i+2),16));
   root.style.setProperty('--ember',[r,g,b].join(' '));root.style.setProperty('--ember-ink',r*.299+g*.587+b*.114>147?'10 10 15':'255 255 255');
  }
  let active=true;let face:FontFace|undefined;
  if(font&&window.FontFace){
   face=new FontFace('Personal', 'url('+JSON.stringify(font)+')');
   void face.load().then(f=>{if(active){document.fonts.add(f);document.body.style.fontFamily='Personal, sans-serif';}}).catch(()=>{});
  }
  let ctx:AudioContext|undefined;
  const tap=(e:MouseEvent)=>{if(!(e.target as Element)?.closest?.('button,a')||!window.AudioContext)return;
   ctx??=new AudioContext();const o=ctx.createOscillator(),g=ctx.createGain();o.frequency.value=680;g.gain.value=.025;g.gain.exponentialRampToValueAtTime(.0001,ctx.currentTime+.04);o.connect(g).connect(ctx.destination);o.start();o.stop(ctx.currentTime+.05);};
  if(click)document.addEventListener('click',tap);
  return()=>{active=false;root.style.removeProperty('--ember');root.style.removeProperty('--ember-ink');document.body.style.removeProperty('font-family');if(face)document.fonts.delete(face);document.removeEventListener('click',tap);void ctx?.close();};
 },[accent,font,click]);
 return null;
}
export function IncomingStyle({peer}:{peer?:string}={}){
 const {style:{banner,tone:globalTone}}=usePersonal();
 const tone=usePersonal(peer).style.tone||globalTone;
 useEffect(()=>{
  if(!tone)return;
  const src=URL.createObjectURL(new Blob([Uint8Array.from(atob(tone.split(',')[1]),c=>c.charCodeAt(0))],{type:tone.slice(5,tone.indexOf(';'))}));
  const audio=new Audio(src);audio.loop=true;void audio.play().catch(()=>{});
  const stop=()=>audio.pause();const timer=setTimeout(stop,30000);document.addEventListener('visibilitychange',stop);
  return()=>{clearTimeout(timer);stop();URL.revokeObjectURL(src);document.removeEventListener('visibilitychange',stop);};
 },[tone]);
 return banner?<img src={banner} alt="" className="size-10 rounded-full object-cover"/>:null;
}

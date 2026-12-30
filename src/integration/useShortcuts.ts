import {useState,useEffect,useRef,useCallback} from 'react';
export function useShortcuts(account?:string){
 const key='locat.shortcuts.'+(account||'local');
 const read=useCallback(():Record<string,string>=>{try{return JSON.parse(localStorage.getItem(key)||'{}')||{};}catch{return {};}},[key]);
 const [prefs,set]=useState(read);
 useEffect(()=>{const sync=()=>set(read());sync();window.addEventListener('locat-shortcuts',sync);return()=>window.removeEventListener('locat-shortcuts',sync);},[read]);
 function change(id:string,value:string){const next={...read(),[id]:value};localStorage.setItem(key,JSON.stringify(next));window.dispatchEvent(new Event('locat-shortcuts'));}
 const timer=useRef(0),held=useRef(false),start=useRef([0,0]);
 function stop(){clearTimeout(timer.current);}
 useEffect(()=>stop,[]);
 function hold(open:()=>void){
  return {onPointerDown:(e:React.PointerEvent)=>{stop();held.current=false;start.current=[e.clientX,e.clientY];timer.current=window.setTimeout(()=>{held.current=true;open();},500);},
  onPointerMove:(e:React.PointerEvent)=>{if(Math.hypot(e.clientX-start.current[0],e.clientY-start.current[1])>6){stop();held.current=true;}},
  onPointerCancel:stop,onPointerLeave:stop,onPointerUp:stop,onContextMenu:(e:React.MouseEvent)=>{e.preventDefault();stop();held.current=true;open();},
  onClickCapture:(e:React.MouseEvent)=>{if(held.current&&e.detail){e.preventDefault();e.stopPropagation();}held.current=false;}};
 }
 return {prefs,change,hold};
}

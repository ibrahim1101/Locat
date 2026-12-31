import {useEffect,useState} from 'react';
import {useSession} from '../app/session';
type Style={accent?:string;wall?:string;banner?:string;tone?:string;font?:string;motion?:boolean;click?:boolean};
export function usePersonal(peer?:string){
 const {user}=useSession(),key='locat.style.'+(user?.id||'local')+(peer?'.peer.'+peer:'');
 const read=():Style=>{try{return JSON.parse(localStorage.getItem(key)||'{}')||{};}catch{return {};}};
 const [revision,refresh]=useState(0);
 useEffect(()=>{const update=()=>refresh(v=>v+1);window.addEventListener('locat-style',update);return()=>window.removeEventListener('locat-style',update);},[]);
 const [cached]=useState(()=>new Map<string,Style>());
 const cacheKey=key+':'+revision;
 if(!cached.has(cacheKey)){cached.clear();cached.set(cacheKey,read());}
 const style=cached.get(cacheKey)!;
 return {style,save:(patch:Style)=>{localStorage.setItem(key,JSON.stringify({...style,...patch}));window.dispatchEvent(new Event('locat-style'));}};
}

import {encodeBase64} from './privateStoreCrypto';

export function download(bytes:Uint8Array<ArrayBuffer>|string,name:string,type:string){
 const safe=name.replace(/[^\p{L}\p{N} ._-]/gu,'_').slice(-120);
 if(/LocatAndroid\//.test(navigator.userAgent)){
  const id=crypto.randomUUID();
  const data=typeof bytes==='string'?new TextEncoder().encode(bytes):bytes;
  const encoded=encodeBase64(data);
  const clear=()=>{Reflect.deleteProperty(window,id);window.removeEventListener('pagehide',clear);};
  Object.defineProperty(window,id,{configurable:true,value:(start:number)=>{
   if(start<0){clear();return '';}
   return encoded.slice(start,start+65536);
  }});
  window.addEventListener('pagehide',clear,{once:true});
  setTimeout(clear,120000);
  window.location.href='locat-action://save?'+new URLSearchParams({id,name:safe,size:String(data.length)});
  return;
 }
 const url=URL.createObjectURL(new Blob([bytes],{type}));
 const anchor=document.createElement('a');
 anchor.href=url;anchor.download=safe;anchor.click();
 setTimeout(()=>URL.revokeObjectURL(url),30000);
}

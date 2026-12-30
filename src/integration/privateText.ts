import {accountRequest} from './accountRequest';
import {encodeBase64} from './privateStoreCrypto';
export const covered=/^🔒 Locat · (\d{1,2}) · ([0-9a-f]{48}) · ([a-zA-Z0-9+/]{43}=)$/;
export async function cover(text:string,views:number,owner:string,peer:string){
 const bytes=new TextEncoder().encode(text);
 if(!bytes.length||bytes.length>10000||!Number.isInteger(views)||views<1||views>99)throw Error('Choose 1–99 views and up to 10 KB of text.');
 const iv=crypto.getRandomValues(new Uint8Array(12)),raw=crypto.getRandomValues(new Uint8Array(32));
 const key=await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt']);
 const sealed=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,bytes);
 const payload=encodeBase64(new Uint8Array([...iv,...new Uint8Array(sealed)]));
 const {id}=await accountRequest('/api/covered',owner,{op:'cover',peer,payload,views});
 return '🔒 Locat · '+views+' · '+id+' · '+encodeBase64(raw);
}

import {expect,it} from 'vitest';
import type {MatrixEvent} from 'matrix-js-sdk';
import {countMatches} from './sessionSearch';
function event(id:string,body:string,ts=10,action?:object){
 return {getId:()=>'$'+id,getSender:()=>'owner',getTs:()=>ts,getWireType:()=>'m.room.encrypted',getType:()=>'m.room.message',isDecryptionFailure:()=>false,getContent:()=>({msgtype:'m.text',body,'app.locat.action':action})} as unknown as MatrixEvent;
}
it('does not match covered, removed, expired or superseded text',()=>{
 const visible=event('v','HELLO');
 const events=[visible,event('h','🔒 Locat · hello'),event('e','hello',1),event('r','hello'),event('d','',10,{kind:'remove',target:'$r',value:''}),event('a','hello'),event('b','',10,{kind:'edit',target:'$a',value:'new'})];
 expect(countMatches(events,'hello',5)).toBe(1);
 expect(countMatches(events,'new',5)).toBe(1);
});

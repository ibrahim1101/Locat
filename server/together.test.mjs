import {test} from 'node:test';
import assert from 'node:assert/strict';
import {togetherSessions} from './together.mjs';
test('shared playback isolates contacts and libraries, rejects stale writes and expires',()=>{
 let time=0,blocked=false;
 const a='a'.repeat(32),b='b'.repeat(32),c='c'.repeat(32);
 const r=togetherSessions({acceptedContact:(x,y)=>x!==c&&y!==c,blocked:()=>blocked},()=>time);
 try{
  const call=(actor,op,extra={})=>r.request(actor,{kind:'audio',peer:actor===a?b:a,op,...extra});
  assert.equal(call(c,'join'),null);
  const {id}=call(a,'join');
  assert.equal(call(b,'read',{id}),null);
  assert.equal(call(b,'join').present,true);
  assert.notEqual(call(a,'join',{kind:'video'}).id,id);
  const item={name:'Song',size:42,url:'private'};
  assert.deepEqual(call(a,'add',{id,revision:0,item}).queue,[{name:'Song',size:42}]);
  assert.equal(call(b,'add',{id,revision:0,item}).conflict,true);
  assert.equal(call(b,'add',{id,revision:1,item:{...item,name:'other'}}).queue.length,2);
  call(a,'control',{id,revision:2,playing:true,position:12});
  time=2500;
  assert.equal(call(b,'read',{id}).position,14.5);
  assert.equal(call(b,'next',{id,revision:3}).queue[0].name,'other');
  time+=310000;
  assert.equal(call(a,'read',{id}),null);
  const fresh=call(a,'join');
  blocked=true;
  assert.equal(call(b,'join'),null);
  blocked=false;
  assert.equal(call(a,'read',{id:fresh.id}),null);
 }finally{r.close();}
});

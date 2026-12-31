import {test} from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {roomStorage} from './roomStorage.mjs';

test('dynamic group approvals, expiry, server ceilings and direct signaling isolation',()=>{
 const sql=new DatabaseSync(':memory:');
 try{
  sql.exec("CREATE TABLE mx_room_members(roomId,userId,membership);CREATE TABLE mx_events(eventId,roomId);INSERT INTO mx_room_members VALUES('f','a','join'),('f','b','join'),('f','c','join'),('d','a','join'),('d','b','join')");
  const store=roomStorage(sql);
  const vote=actor=>store.request(actor,false,{room:'f',op:'approve',days:1});
  assert.equal(vote('a').policy,'privacy');
  assert.equal(vote('b').policy,'privacy');
  assert.equal(vote('c').policy,'persistent');
  assert.equal(store.status('d').policy,'privacy');
  assert.throws(()=>store.request('a',false,{room:'f',op:'direct'}));
  sql.exec("INSERT INTO mx_events VALUES('expired','f'),('fresh','d'),('legacy','d')");
  store.record('f','expired',0);
  store.record('d','fresh',Date.now());
  store.purge();
  assert.deepEqual(sql.prepare('SELECT eventId FROM mx_events ORDER BY eventId').all().map(e=>e.eventId),['fresh','legacy']);
  const configure=mode=>store.request('admin',true,{op:'configure',mode,hours:24});
  configure('privacy');
  assert.throws(()=>vote('a'));
  configure('dynamic');
  assert.equal(store.status('f').approved,0);
  const signal=(actor,kind)=>store.request(actor,false,{room:'d',op:'signal',kind,sdp:'m=application test'});
  assert.throws(()=>signal('b','read'));
  store.request('a',false,{room:'d',op:'direct'});
  signal('a','offer');
  assert.throws(()=>signal('c','read'));
  assert.ok(signal('b','read').offer);
  signal('b','answer');
  assert.ok(signal('a','read').answer);
 }finally{sql.close();}
});

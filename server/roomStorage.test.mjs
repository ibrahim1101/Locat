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


test('temporary encrypted delivery requires each room member acknowledgement and rejects cross-room acknowledgements',()=>{
 const sql=new DatabaseSync(':memory:');
 try{
  sql.exec("CREATE TABLE mx_room_members(roomId,userId,membership);CREATE TABLE mx_events(eventId,roomId);INSERT INTO mx_room_members VALUES('family','alice','join'),('family','bob','join'),('friends','alice','join'),('friends','carol','join');INSERT INTO mx_events VALUES('family-event','family'),('friend-event','friends')");
  const store=roomStorage(sql);
  store.record('family','family-event',Date.now());
  store.record('friends','friend-event',Date.now());
  assert.throws(()=>store.request('alice',false,{room:'family',op:'ack',ids:['x'.repeat(256)]}),'Oversized event IDs must be rejected');
  assert.throws(()=>store.request('alice',false,{room:'family',op:'ack',ids:['']}),'Empty event IDs must be rejected');
  store.request('alice',false,{room:'family',op:'ack',ids:['friend-event']});
  assert.equal(sql.prepare("SELECT count(*) AS count FROM mx_events WHERE eventId='friend-event'").get().count,1,'Cross-room ACK cannot delete a different room event');
  store.request('alice',false,{room:'family',op:'ack',ids:['family-event']});
  assert.equal(sql.prepare("SELECT count(*) AS count FROM mx_events WHERE eventId='family-event'").get().count,1,'One ACK cannot prematurely erase undelivered ciphertext');
  store.request('bob',false,{room:'family',op:'ack',ids:['family-event']});
  assert.equal(sql.prepare("SELECT count(*) AS count FROM mx_events WHERE eventId='family-event'").get().count,0,'Last ACK removes temporary ciphertext');
  assert.equal(sql.prepare("SELECT count(*) AS count FROM storageExpiry WHERE event='family-event'").get().count,0);
  assert.equal(sql.prepare("SELECT count(*) AS count FROM mx_events WHERE eventId='friend-event'").get().count,1);
 }finally{sql.close();}
});


test('a participant cannot silently replace their own storage-retention approval',()=>{
 const sql=new DatabaseSync(':memory:');
 try{
  sql.exec("CREATE TABLE mx_room_members(roomId,userId,membership);CREATE TABLE mx_events(eventId,roomId);INSERT INTO mx_room_members VALUES('family','alice','join'),('family','bob','join')");
  const store=roomStorage(sql);
  store.request('alice',false,{room:'family',op:'approve',days:7});
  assert.throws(()=>store.request('alice',false,{room:'family',op:'approve',days:30}),/Withdraw the existing storage approval/);
  assert.equal(sql.prepare("SELECT days FROM storageVotes WHERE room='family' AND actor='alice'").get().days,7);
  assert.equal(store.status('family').policy,'privacy');
  store.request('bob',false,{room:'family',op:'approve',days:7});
  assert.equal(store.status('family').policy,'persistent');
  store.request('alice',false,{room:'family',op:'privacy'});
  assert.equal(store.status('family').policy,'privacy','Consent withdrawal must disable persistence');
 }finally{sql.close();}
});


test('either participant can exit direct mode and restore privacy delivery for the room',()=>{
 const sql=new DatabaseSync(':memory:');
 try{
  sql.exec("CREATE TABLE mx_room_members(roomId,userId,membership);CREATE TABLE mx_events(eventId,roomId);INSERT INTO mx_room_members VALUES('room','alice','join'),('room','bob','join')");
  const store=roomStorage(sql);
  assert.equal(store.request('alice',false,{room:'room',op:'direct'}).policy,'direct');
  assert.equal(store.status('room').policy,'direct');
  assert.equal(store.request('bob',false,{room:'room',op:'privacy'}).policy,'privacy');
  assert.equal(store.status('room').policy,'privacy','Other participant must not remain trapped in direct mode');
  assert.equal(sql.prepare("SELECT count(*) AS count FROM storageDirect WHERE room='room'").get().count,0);
  sql.exec("INSERT INTO mx_events VALUES('encrypted','room')");
  store.record('room','encrypted',Date.now());
  assert.equal(sql.prepare("SELECT count(*) AS count FROM storageWaiting WHERE event='encrypted'").get().count,2);
 }finally{sql.close();}
});

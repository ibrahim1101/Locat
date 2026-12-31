import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {startLocalMatrixHomeserver} from './matrixLocalHomeserver.mjs';

test('encrypted schedule survives restart, enforces cancellation, policy and revocation, releases exactly once',async()=>{
 const root=mkdtempSync(join(tmpdir(),'locat-delivery-'));
 const dbFile=join(root,'mx.sqlite');
 const start=()=>startLocalMatrixHomeserver({dbFile,serviceToken:'a'.repeat(64)});
 let host=await start();
 const db=new DatabaseSync(dbFile);
 try{
  db.exec("INSERT INTO mx_room_members VALUES('room','alice','join'),('room','bob','join')");
  const due=Date.now()+30000;
  const access=()=>({sender:'alice',recipient:'bob',devices:['phone']});
  const binding={matrixUserId:'alice',matrixDeviceId:'phone',publicKeys:'{"curve25519":"aGVsbG8"}'};
  const wire={algorithm:'m.megolm.v1.aes-sha2',device_id:'phone',sender_key:'aGVsbG8',ciphertext:'Y2lwaGVy',session_id:'c2Vzc2lvbg'};
  const call=(op,options={},actor=1)=>host.delivery.request('a',actor,binding,{op,room:'room',due,wire,...options},access);
  const count=()=>db.prepare("SELECT count(*) n FROM mx_events WHERE type='m.room.encrypted'").get().n;
  assert.throws(()=>call('add',{wire:{...wire,body:'clear'}}));
  assert.throws(()=>call('add',{wire:{...wire,device_id:'other'}}));
  assert.throws(()=>call('add',{due:1}));
  assert.throws(()=>call('add',{due:Date.now()+73*3600000}),/temporary/);
  call('add');host.delivery.flush(access,()=>{},due+72*3600000);assert.equal(count(),0);
  const id=call('add').rows[0].id;
  assert.throws(()=>call('cancel',{id},2));
  call('cancel',{id});
  assert.equal(call('list').rows.length,0);
  call('add');host.delivery.flush(()=>null,()=>{},due);assert.equal(count(),0);
  call('add');host.delivery.flush(()=>({...access(),devices:['new']}),()=>{},due);assert.equal(count(),0);
  call('add');host.storage.request('alice',false,{op:'direct',room:'room'});
  assert.equal(call('list').rows.length,0);assert.throws(()=>call('add'));
  host.storage.request('alice',false,{op:'privacy',room:'room'});
  call('add');
  const expiry=db.prepare('SELECT expires FROM pendingDelivery').get().expires;
  host.close();host=await start();
  let alerts=0;
  const flush=time=>host.delivery.flush(access,()=>{alerts++;throw Error('unavailable');},time);
  flush(due-1);assert.equal(count(),0);
  flush(due);flush(due+1);assert.equal(count(),1);assert.equal(alerts,1);
  assert.equal(db.prepare('SELECT until FROM storageExpiry').get().until,expiry);
  assert.equal(call('list').rows.length,0);
  assert.equal(db.prepare('SELECT count(*) n FROM storageWaiting').get().n,2);
 }finally{db.close();host.close();rmSync(root,{force:true,recursive:true});}
});

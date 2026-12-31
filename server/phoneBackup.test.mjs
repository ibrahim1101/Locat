import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {openDatabase} from './database.mjs';
import {startLocalMatrixHomeserver} from './matrixLocalHomeserver.mjs';
import {phoneBackup} from './phoneBackup.mjs';
import {mkdtempSync,mkdirSync,rmSync,existsSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
test('phone snapshot requires the right password and authenticated bytes and refuses replacement',async()=>{
 const root=mkdtempSync(join(tmpdir(),'phone-backup-')),source=join(root,'db'),target=join(root,'new'),file=join(root,'save'),pw='synthetic-test-password';
 try{
  mkdirSync(source);
  const db=openDatabase(join(source,'locat.sqlite'));
  const id=db.serverId;
  const server=await startLocalMatrixHomeserver({dbFile:join(source,'matrix-local.sqlite'),serverName:'locat.local',serviceToken:'a'.repeat(64)});
  const matrix=new DatabaseSync(join(source,'matrix-local.sqlite'));
  for(const room of ['friends','family']){
   for(const user of ['a','b'])matrix.prepare("INSERT INTO mx_room_members VALUES(?,?,'join')").run(room,user);
   if(room==='family')for(const user of ['a','b'])server.storage.request(user,false,{room,op:'approve',days:7});
   matrix.prepare("INSERT INTO mx_events(eventId,roomId,sender,type,content,originServerTs) VALUES(?,?,'a','m.room.encrypted',?,?)").run(room,room,'encrypted-'+room,Date.now());
   server.storage.record(room,room,Date.now());
  }
  matrix.exec("INSERT INTO pendingDelivery VALUES('x','y',1,'a','friends',123,'meta','privacy','pending-secret',NULL)");
  matrix.close();
  try{await phoneBackup('export',source,file,pw);}finally{server.close();db.close();}
  await assert.rejects(phoneBackup('restore',target,file,pw+'wrong'));
  assert.equal(existsSync(target),false);
  await phoneBackup('restore',target,file,pw);
  const snapshot=readFileSync(join(target,'matrix-local.sqlite'));
  assert.ok(snapshot.includes('encrypted-family'));
  assert.ok(!snapshot.includes('encrypted-friends'));
  assert.ok(!snapshot.includes('pending-secret'));
  const restored=openDatabase(join(target,'locat.sqlite'));assert.equal(restored.serverId,id);restored.close();
  await assert.rejects(phoneBackup('restore',target,file,pw));
  const bytes=readFileSync(file);bytes[50]^=1;writeFileSync(file,bytes);
  await assert.rejects(phoneBackup('restore',join(root,'tampered'),file,pw));
 }finally{rmSync(root,{recursive:true,force:true});}
});

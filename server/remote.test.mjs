import {test} from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';import {randomUUID} from 'node:crypto';import {DatabaseSync} from 'node:sqlite';import {openDatabase} from './database.mjs';
test('Remote requires paired actors, source consent, directional signaling, expiration and revocation purge',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'locat-remote-'));const file=join(dir,'db.sqlite');let db;
 try{db=openDatabase(file);for(const id of ['a','b'])db.addUser({id,username:id,displayName:id,salt:'s',hash:'h'});const viewer=db.link.register('a','Viewer','web','key-1').id,host=db.link.register('a','Host','web','key-2').id,foreign=db.link.register('b','Other','web','key-3').id;
 const pair=db.link.startPair('a',viewer,host);assert.throws(()=>db.link.remote.create('a',viewer,pair.id,host),/Verified/);db.link.confirm('a',viewer,pair.id,true);db.link.confirm('a',host,pair.id,true);
 const {session}=db.link.remote.create('a',viewer,pair.id,host);assert.equal(session.status,'pending');
 assert.throws(()=>db.link.remote.create('a',viewer,pair.id,host),/already/);
 assert.throws(()=>db.link.remote.create('a',host,pair.id,viewer),/already/);const envelope={v:1,iv:Buffer.alloc(12).toString('base64'),data:Buffer.alloc(48).toString('base64')};
 assert.throws(()=>db.link.remote.signal('a',host,session.id,randomUUID(),'offer',envelope),/approved/);assert.throws(()=>db.link.remote.decide('a',viewer,session.id,true),/source/);assert.throws(()=>db.link.remote.decide('b',foreign,session.id,true),/not found/);
 db.link.remote.decide('a',host,session.id,true);assert.throws(()=>db.link.remote.signal('a',viewer,session.id,randomUUID(),'offer',envelope),/direction/);assert.throws(()=>db.link.remote.signal('a',host,session.id,randomUUID(),'answer',envelope),/direction/);
 const signalId=randomUUID();db.link.remote.signal('a',host,session.id,signalId,'offer',envelope);db.link.remote.signal('a',host,session.id,signalId,'offer',envelope);
 assert.throws(()=>db.link.remote.signal('a',host,session.id,randomUUID(),'offer',envelope),/already/);
 const received=db.link.remote.receive('a',viewer,session.id,0);assert.equal(received.signals.length,1);assert.equal(received.signals[0].fromDevice,host);assert.equal(db.link.remote.receive('a',host,session.id,0).signals.length,0);assert.equal(db.link.remote.receive('a',viewer,session.id,received.signals[0].sequence).signals.length,0);
 db.link.remote.close('a',viewer,session.id);assert.equal(db.link.remote.receive('a',host,session.id,0).signals.length,0);assert.throws(()=>db.link.remote.signal('a',host,session.id,randomUUID(),'offer',envelope),/active/);
 const expired=db.link.remote.create('a',viewer,pair.id,host).session;const raw=new DatabaseSync(file);raw.prepare('UPDATE remoteSessions SET expiresAt=0 WHERE id=?').run(expired.id);raw.close();assert.throws(()=>db.link.remote.decide('a',host,expired.id,true),/expired/);assert.equal(db.link.remote.receive('a',viewer,expired.id,0).session.status,'expired');
 const revoked=db.link.remote.create('a',viewer,pair.id,host).session;db.link.remote.decide('a',host,revoked.id,true);db.link.remote.signal('a',host,revoked.id,randomUUID(),'offer',envelope);db.link.revoke('a',viewer,host);assert.equal(db.link.remote.list('a',viewer).find(row=>row.id===revoked.id).status,'closed');assert.throws(()=>db.link.remote.receive('a',viewer,revoked.id,0),/revoked/);
 }finally{db?.close();await rm(dir,{recursive:true,force:true});}
});

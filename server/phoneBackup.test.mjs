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
  try{await phoneBackup('export',source,file,pw);}finally{server.close();db.close();}
  await assert.rejects(phoneBackup('restore',target,file,pw+'wrong'));
  assert.equal(existsSync(target),false);
  await phoneBackup('restore',target,file,pw);
  const restored=openDatabase(join(target,'locat.sqlite'));assert.equal(restored.serverId,id);restored.close();
  await assert.rejects(phoneBackup('restore',target,file,pw));
  const bytes=readFileSync(file);bytes[50]^=1;writeFileSync(file,bytes);
  await assert.rejects(phoneBackup('restore',join(root,'tampered'),file,pw));
 }finally{rmSync(root,{recursive:true,force:true});}
});

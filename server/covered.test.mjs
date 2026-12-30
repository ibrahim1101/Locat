import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {openDatabase} from './database.mjs';
test('private text views are recipient-specific and survive restarts',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'locat-views-')),file=join(dir,'db.sqlite');let db;
 try{
  db=openDatabase(file);
  for(const id of ['owner','friend','other'])db.addUser({id,username:id,displayName:id,salt:'salt',hash:'hash'});
  const id=db.cover('owner','friend','ciphertext',2);
  assert.equal(db.reveal(id,'owner','other'),undefined);
  assert.equal(db.reveal(id,'other','friend'),undefined);
  assert.equal(db.reveal(id,'owner','friend').remaining,1);
  db.close();db=openDatabase(file);
  assert.equal(db.reveal(id,'owner','friend').remaining,0);
  assert.equal(db.reveal(id,'owner','friend'),undefined);
 }finally{db?.close();await rm(dir,{recursive:true,force:true});}
});

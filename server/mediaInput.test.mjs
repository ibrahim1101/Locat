import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,open,writeFile,rm,rename} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openMediaInput} from './mediaInput.mjs';
import {get} from 'node:http';

test('private seekable input serves only its authorized handle, validates requests and closes without closing the file',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'locat-input-'));let fd,source;
 try{
  const file=join(dir,'source');await writeFile(file,'0123456789');fd=await open(file,'r');source=await openMediaInput(fd,{mode:'http'});
  await rename(file,join(dir,'original'));await writeFile(file,'replacement-secret');
  const range=await fetch(source.url,{headers:{Range:'bytes=4-7'}});assert.equal(range.status,206);assert.equal(range.headers.get('content-range'),'bytes 4-7/10');assert.equal(await range.text(),'4567');
  assert.equal(await (await fetch(source.url,{headers:{Range:'bytes=-2'}})).text(),'89');
  assert.equal((await fetch(source.url,{method:'HEAD'})).headers.get('content-length'),'10');
  for(const options of [{method:'POST'},{headers:{Origin:'https://foreign.invalid'}}]){
   const denied=await fetch(source.url,options);assert.equal(denied.status,404);assert.equal(await denied.text(),'');
  }
  const foreignHost=await new Promise((resolve,reject)=>{get(source.url,{headers:{Host:'foreign.invalid'}},response=>{response.resume();resolve(response.statusCode);}).on('error',reject);});assert.equal(foreignHost,404);
  assert.equal((await fetch(new URL('/wrong',source.url))).status,404);
  const invalid=await fetch(source.url,{headers:{Range:'bytes=100-'}});assert.equal(invalid.status,416);assert.equal(invalid.headers.get('content-range'),'bytes */10');
  assert.equal(await (await fetch(source.url)).text(),'0123456789');
  await source.close();await source.close();await assert.rejects(fetch(source.url));
  assert.equal((await fd.stat()).size,10,'relay cleanup must leave caller handle open');
 }finally{await source?.close();await fd?.close();await rm(dir,{recursive:true,force:true});}
});

test('aborting a range reader preserves the original handle and an independent relay',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'locat-input-abort-'));let fd,first,second;
 try{
  const file=join(dir,'source');await writeFile(file,Buffer.alloc(8*1024*1024,42));fd=await open(file,'r');
  first=await openMediaInput(fd,{mode:'http'});second=await openMediaInput(fd,{mode:'http'});
  const response=await fetch(first.url);await response.body.cancel();await first.close();
  const replacement=await fetch(second.url,{headers:{Range:'bytes=4096-4100'}});assert.deepEqual(Buffer.from(await replacement.arrayBuffer()),Buffer.alloc(5,42));
  await second.close();assert.equal((await fd.stat()).size,8*1024*1024);
 }finally{await first?.close();await second?.close();await fd?.close();await rm(dir,{recursive:true,force:true});}
});

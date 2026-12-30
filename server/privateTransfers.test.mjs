import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {privateTransferHandler} from './privateTransfers.mjs';

const file={sender:'me',recipient:'friend',name:'photo.jpg',size:4};
async function request(method,suffix,complete=true,offset=0){
  const origin='https://localhost';
  const req=Readable.from([Buffer.from('ab')]);
  req.method=method;
  req.headers={origin,'x-locat-account':'me','content-length':'2'};
  const db={
    transferMeta:()=>complete?file:null,
    transferUpload:()=>({...file,offset,updated:Date.now()}),
    userById:()=>({status:'active'}),acceptedContact:()=>true,blocked:()=>false,
    appendTransferUpload:(_user,_id,start,bytes)=>start+bytes.length,
  };
  const res={};
  const handle=privateTransferHandler({db,sessionUser:()=>({id:'me'}),limit:()=>false,
    json:(out,status,data)=>Object.assign(out,{status,data})});
  await handle(req,res,new URL('/api/transfers/upload/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'+suffix,origin),origin);
  return res;
}

for(const [key,value] of Object.entries({recipient:'other',name:'other.jpg',size:3})){
  test('completed upload rejects changed '+key,async()=>{
    const params=new URLSearchParams({...file,[key]:value});
    assert.equal((await request('POST','?'+params)).status,409);
  });
}
test('matching begin and finish retries remain idempotent',async()=>{
  for(const suffix of ['?'+new URLSearchParams(file),'/finish']){
    assert.deepEqual(await request('POST',suffix),{status:200,data:{complete:true,offset:4}});
  }
});
test('unsupported method cannot report success on a completed upload',async()=>{
  assert.equal((await request('DELETE','')).status,405);
});
test('chunk requires a decimal offset',async()=>{
  for(const suffix of ['','?offset=','?offset=-1','?offset=0.5','?offset=abc','?offset=0&offset=2']){
    assert.equal((await request('PUT',suffix,false)).status,400,suffix);
  }
});
test('initial and resumed chunks advance, stale chunks conflict',async()=>{
  for(const start of [0,2]){
    assert.deepEqual(await request('PUT','?offset='+start,false,start),{status:200,data:{offset:start+2}});
  }
  assert.equal((await request('PUT','?offset=0',false,2)).status,409);
});

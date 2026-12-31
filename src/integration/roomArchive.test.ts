import 'fake-indexeddb/auto';
import {it,expect,vi} from 'vitest';
import {MatrixEvent} from 'matrix-js-sdk';
import {roomArchive} from './roomArchive';
import {accountRequest} from './accountRequest';
vi.mock('./accountRequest',()=>({accountRequest:vi.fn(async()=>({ok:true}))}));
it('archives only ciphertext and acknowledges after saving a decrypted event',async()=>{
 const a=roomArchive('owner','phone','room');
 const wire=new MatrixEvent({room_id:'room',sender:'@alice:test',event_id:'$message',type:'m.room.encrypted',content:{ciphertext:'sealed',body:'should never be saved',algorithm:'m.megolm.v1.aes-sha2'},origin_server_ts:123});
 await a.save([wire]);expect(accountRequest).not.toHaveBeenCalled();
 vi.spyOn(wire,'getType').mockReturnValue('m.room.message');
 vi.spyOn(wire,'getContent').mockReturnValue({body:'secret'});
 await a.save([wire]);
 const immediate=a.merge([]);
 expect(immediate).toHaveLength(1);
 expect(immediate[0].getWireType()).toBe('m.room.encrypted');
 expect(immediate[0].getContent().body).toBeUndefined();
 expect(immediate[0].getWireContent()).toEqual({ciphertext:'sealed',algorithm:'m.megolm.v1.aes-sha2'});
 expect(accountRequest).toHaveBeenCalledWith('/api/room-storage','owner',{op:'ack',room:'room',ids:['$message']});
 a.close();
 const restored=roomArchive('owner','phone','room'),other=roomArchive('stranger','phone','room');
 await vi.waitFor(()=>expect(restored.merge([])).toHaveLength(1));
 expect(restored.merge([])[0].getWireContent()).toEqual({ciphertext:'sealed',algorithm:'m.megolm.v1.aes-sha2'});
 expect(restored.merge([])[0].getContent().body).toBeUndefined();
 expect(other.merge([])).toHaveLength(0);
 const db=await new Promise<IDBDatabase>((resolve,reject)=>{
  const request=indexedDB.open(JSON.stringify(['locat-wire-v1','owner','phone']),1);
  request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
 });
 const persisted=await new Promise<unknown>((resolve,reject)=>{
  const request=db.transaction('events').objectStore('events').get(['room','$message']);
  request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
 });
 expect((persisted as {content:Record<string,unknown>}).content).toEqual({ciphertext:'sealed',algorithm:'m.megolm.v1.aes-sha2'});
 db.close();restored.close();other.close();
});

it('ignores plaintext and malformed archive records when loading local history',async()=>{
 const name=JSON.stringify(['locat-wire-v1','archive-filter','phone']);
 const db=await new Promise<IDBDatabase>((resolve,reject)=>{
  const request=indexedDB.open(name,1);
  request.onupgradeneeded=()=>request.result.createObjectStore('events',{keyPath:['room_id','event_id']}).createIndex('room','room_id');
  request.onsuccess=()=>resolve(request.result);
  request.onerror=()=>reject(request.error);
 });
 await new Promise<void>((resolve,reject)=>{
  const tx=db.transaction('events','readwrite');
  const store=tx.objectStore('events');
  store.put({room_id:'room',event_id:'$valid',type:'m.room.encrypted',content:{ciphertext:'safe',body:'injected plaintext',nestedSecret:'do not persist'},origin_server_ts:1});
  store.put({room_id:'room',event_id:'$plaintext',type:'m.room.message',content:{body:'do not restore'},origin_server_ts:2});
  store.put({room_id:'room',event_id:'$broken',type:'m.room.encrypted',content:{body:'not ciphertext'},origin_server_ts:3});
  tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);
 });
 db.close();
 const archive=roomArchive('archive-filter','phone','room');
 await vi.waitFor(()=>expect(archive.merge([])).toHaveLength(1));
 expect(archive.merge([])[0].getId()).toBe('$valid');
 expect(archive.merge([])[0].getWireContent()).toEqual({ciphertext:'safe'});
 archive.close();
});

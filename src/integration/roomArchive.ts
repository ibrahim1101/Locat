import {MatrixEvent} from 'matrix-js-sdk';
import {accountRequest} from './accountRequest.ts';

// Only the original encrypted wire event is persisted. Never serialize SDK clearEvent.
export function roomArchive(account:string,device:string,room:string){
 const name=JSON.stringify(['locat-wire-v1',account,device]);
 const stored=new Map<string,MatrixEvent>(),done=new Set<string>();
 let busy=false,failedUntil=0;
 const database=new Promise<IDBDatabase>((resolve,reject)=>{
   const req=indexedDB.open(name,1);
   req.onupgradeneeded=()=>req.result.createObjectStore('events',{keyPath:['room_id','event_id']}).createIndex('room','room_id');
   req.onsuccess=()=>resolve(req.result);
   req.onerror=()=>reject(req.error);
 });
 const loaded=database.then(db=>new Promise<void>((resolve,reject)=>{
   const read=db.transaction('events').objectStore('events').index('room').getAll(room);
   read.onsuccess=()=>{for(const wire of read.result){
    if(wire?.room_id!==room||typeof wire.event_id!=='string'||!wire.event_id.startsWith('
   read.onerror=()=>reject(read.error);
 }));
 void loaded.catch(()=>{});
 return {
  close(){void database.then(db=>db.close()).catch(()=>{});},
  merge(events:MatrixEvent[]){
   const merged=new Map(stored);
   for(const e of events)if(e.getId())merged.set(e.getId()!,e);
   return [...merged.values()].sort((a,b)=>a.getTs()-b.getTs()).slice(-200);
  },
  async save(events:MatrixEvent[]){
   if(busy||Date.now()<failedUntil)return;
   const batch=events.filter(e=>!done.has(e.getId()!)&&e.getId()?.startsWith('$')&&e.getWireType()==='m.room.encrypted'&&e.getType()==='m.room.message'&&!e.isDecryptionFailure()&&typeof e.getWireContent().ciphertext==='string').slice(0,200);
   if(!batch.length)return;
   busy=true;
   try{
    await loaded;
    const db=await database;
    await new Promise<void>((resolve,reject)=>{
     const tx=db.transaction('events','readwrite');
     tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error);
     for(const e of batch)tx.objectStore('events').put({room_id:room,event_id:e.getId(),sender:e.getSender(),origin_server_ts:e.getTs(),type:'m.room.encrypted',content:e.getWireContent()});
    });
    for(const e of batch)stored.set(e.getId()!,new MatrixEvent({room_id:room,event_id:e.getId(),sender:e.getSender(),origin_server_ts:e.getTs(),type:'m.room.encrypted',content:e.getWireContent()}));
    await accountRequest('/api/room-storage',account,{op:'ack',room,ids:batch.map(e=>e.getId())});
    for(const e of batch)done.add(e.getId()!);
   }catch{failedUntil=Date.now()+30000;}finally{busy=false;}
  }
 };
}
)||wire.type!=='m.room.encrypted'||typeof wire.content?.ciphertext!=='string')continue;
    stored.set(wire.event_id,new MatrixEvent({room_id:room,event_id:wire.event_id,sender:wire.sender,origin_server_ts:wire.origin_server_ts,type:'m.room.encrypted',content:wire.content}));
   }resolve();};
   read.onerror=()=>reject(read.error);
 }));
 void loaded.catch(()=>{});
 return {
  close(){void database.then(db=>db.close()).catch(()=>{});},
  merge(events:MatrixEvent[]){
   const merged=new Map(stored);
   for(const e of events)if(e.getId())merged.set(e.getId()!,e);
   return [...merged.values()].sort((a,b)=>a.getTs()-b.getTs()).slice(-200);
  },
  async save(events:MatrixEvent[]){
   if(busy||Date.now()<failedUntil)return;
   const batch=events.filter(e=>!done.has(e.getId()!)&&e.getId()?.startsWith('$')&&e.getWireType()==='m.room.encrypted'&&e.getType()==='m.room.message'&&!e.isDecryptionFailure()&&typeof e.getWireContent().ciphertext==='string').slice(0,200);
   if(!batch.length)return;
   busy=true;
   try{
    await loaded;
    const db=await database;
    await new Promise<void>((resolve,reject)=>{
     const tx=db.transaction('events','readwrite');
     tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error);
     for(const e of batch)tx.objectStore('events').put({room_id:room,event_id:e.getId(),sender:e.getSender(),origin_server_ts:e.getTs(),type:'m.room.encrypted',content:e.getWireContent()});
    });
    for(const e of batch)stored.set(e.getId()!,new MatrixEvent({room_id:room,event_id:e.getId(),sender:e.getSender(),origin_server_ts:e.getTs(),type:'m.room.encrypted',content:e.getWireContent()}));
    await accountRequest('/api/room-storage',account,{op:'ack',room,ids:batch.map(e=>e.getId())});
    for(const e of batch)done.add(e.getId()!);
   }catch{failedUntil=Date.now()+30000;}finally{busy=false;}
  }
 };
}

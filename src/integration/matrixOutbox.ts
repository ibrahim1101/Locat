/** One uncertain transaction per exclusively owned account/device store. Never stores SDK events or drafts. */
export type PendingMatrixSend={peerId:string;roomId:string;transaction:string;devices:string;createdAt:number;attempts:number;body?:string};
export type MatrixOutbox=ReturnType<typeof createMatrixOutbox>;
export function createMatrixOutbox(scope:string,deviceId:string,senderKey:string){
 const name='locat-ui3-matrix-outbox:'+scope;
 function validate(row:PendingMatrixSend){
  if(!row||Object.keys(row).some(key=>!['peerId','roomId','transaction','devices','createdAt','attempts','body'].includes(key))||!/^[a-f0-9]{32}$/.test(row.peerId)||!/^![^\s/]{1,510}$/.test(row.roomId)||!/^locat_[a-f0-9-]{36}$/.test(row.transaction)||typeof row.devices!=='string'||row.devices.length>16384||!Number.isSafeInteger(row.createdAt)||row.createdAt<=0||!Number.isInteger(row.attempts)||row.attempts<0||row.attempts>3)throw new Error('Invalid encrypted retry record.');
  const devices:unknown=JSON.parse(row.devices);if(!Array.isArray(devices)||!devices.length||devices.length>100||devices.some(id=>typeof id!=='string'||!id||id.length>255))throw new Error('Invalid encrypted retry device scope.');
  if(row.body!==undefined)validateBody(row.body);
  return row;
 }
 function validateBody(body:string){
  if(typeof body!=='string'||body.length>70000)throw new Error('Invalid encrypted retry payload.');const value=JSON.parse(body);
  if(!value||Array.isArray(value)||Object.keys(value).some(key=>!['algorithm','sender_key','ciphertext','session_id','device_id'].includes(key))||value.algorithm!=='m.megolm.v1.aes-sha2'||value.device_id!==deviceId||value.sender_key!==senderKey)throw new Error('Only this device’s Megolm ciphertext can be stored for retry.');
  for(const key of ['sender_key','session_id','ciphertext'])if(typeof value[key]!=='string'||!value[key]||value[key].length>(key==='ciphertext'?65536:255)||!/^[A-Za-z0-9+/]+={0,2}$/.test(value[key]))throw new Error('Invalid encrypted retry encoding.');
 }
 async function access<T>(write:boolean,operation:(current:PendingMatrixSend|undefined,store:IDBObjectStore)=>T):Promise<T>{
  const db=await new Promise<IDBDatabase>((resolve,reject)=>{const request=indexedDB.open(name,1);request.onupgradeneeded=()=>request.result.createObjectStore('pending');request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);request.onblocked=()=>reject(new Error('Close other Locat tabs before opening encrypted retry storage.'));});
  try{return await new Promise<T>((resolve,reject)=>{const tx=db.transaction('pending',write?'readwrite':'readonly',write?{durability:'strict'}:undefined),store=tx.objectStore('pending'),request=store.get('current');let result:T,reason:unknown;request.onsuccess=()=>{try{result=operation(request.result===undefined?undefined:validate(request.result),store);}catch(error){reason=error;tx.abort();}};tx.oncomplete=()=>resolve(result);tx.onabort=()=>reject(reason??tx.error??new Error('Encrypted retry storage failed.'));tx.onerror=()=>reject(reason??tx.error);});}finally{db.close();}
 }
 function current(row:PendingMatrixSend|undefined,transaction:string){if(!row||row.transaction!==transaction)throw new Error('Encrypted retry transaction changed.');return row;}
 function replayable(row:PendingMatrixSend){if(Date.now()<row.createdAt||Date.now()-row.createdAt>300000||row.attempts>=3)throw new Error('Encrypted retry expired or reached its three-attempt limit. Inspect history before forgetting it.');}
 type Draft={peerId:string;roomId:string;transaction:string;devices:string;createdAt:number};
 type Sealed=Draft&{key:CryptoKey;iv:Uint8Array<ArrayBuffer>;bytes:ArrayBuffer};
 const aad=(d:Draft)=>new TextEncoder().encode(JSON.stringify([scope,senderKey,d.roomId,d.peerId,d.devices,d.transaction,d.createdAt]));
 async function queued(roomId:string,peerId:string){
  const req=await access(false,(_,store)=>({request:store.getAll(IDBKeyRange.bound('q:','q;'))}));
  return (req.request.result as Sealed[]).filter(d=>d.roomId===roomId&&d.peerId===peerId).sort((a,b)=>a.createdAt-b.createdAt);
 }
 return {
  async enqueue(draft:Draft,text:string){
   validate({...draft,attempts:0});
   const plain=new TextEncoder().encode(text);
   if(!text.trim()||plain.length>16384)throw Error('Enter a message of at most 16 KiB.');
   const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
   const iv=crypto.getRandomValues(new Uint8Array(12));
   const bytes=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad(draft)},key,plain);
   await access(true,(_,store)=>{
    const count=store.count(IDBKeyRange.bound('q:','q;'));
    count.onsuccess=()=>{if(count.result>=32)store.transaction.abort();else store.add({...draft,iv,key,bytes},'q:'+draft.transaction);};
   });
  },
  async scheduled(roomId:string,peerId:string){return (await queued(roomId,peerId)).filter(d=>d.createdAt>Date.now()).map(d=>({id:d.transaction,due:d.createdAt}));},
  async queueIds(roomId:string,peerId:string){return (await queued(roomId,peerId)).filter(d=>d.createdAt<=Date.now()).map(d=>d.transaction);},
  async unseal(roomId:string,peerId:string,transaction:string){
   const first=(await queued(roomId,peerId))[0];
   if(!first||first.createdAt>Date.now()||first.transaction!==transaction)throw Error('Offline queue changed.');
   const bytes=await crypto.subtle.decrypt({name:'AES-GCM',iv:first.iv,additionalData:aad(first)},first.key,first.bytes);
   return {text:new TextDecoder().decode(bytes),devices:first.devices};
  },
  discard:(id:string)=>access(true,(_,store)=>{store.delete('q:'+id);}),
  load:()=>access(false,row=>row),
  prepare:(value:Omit<PendingMatrixSend,'attempts'|'body'>)=>access(true,(row,store)=>{if(row)throw new Error('An uncertain encrypted send is pending. Review its original conversation first.');const fresh=validate({...value,attempts:0});store.put(fresh,'current');}),
  beforeSend:(roomId:string,transaction:string,body:string)=>access(true,(row,store)=>{const pending=current(row,transaction);if(pending.roomId!==roomId)throw new Error('Encrypted retry room changed.');replayable(pending);validateBody(body);if(pending.body!==undefined&&pending.body!==body)throw new Error('Encrypted retry ciphertext changed.');store.put({...pending,body,attempts:pending.attempts+1},'current');store.delete('q:'+transaction);}),
  complete:(transaction:string)=>access(true,(row,store)=>{current(row,transaction);store.delete('current');}),
  check:replayable,
 };
}

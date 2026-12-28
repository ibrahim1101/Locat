import { safeRandomUuid } from '../lib/uuid';
export type QueuedTransfer={id:string;account:string;recipient:string;file:File;created:number};

function openQueue(){
  return new Promise<IDBDatabase>((resolve,reject)=>{
    const request=indexedDB.open('locat-transfer-queue',1);
    request.onupgradeneeded=()=>{
      const store=request.result.createObjectStore('queue',{keyPath:'id'});
      store.createIndex('account','account');
    };
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
}

async function transaction<T>(mode:IDBTransactionMode,action:(store:IDBObjectStore,setResult:(value:T)=>void,tx:IDBTransaction)=>void){
  const db=await openQueue();
  try{
    return await new Promise<T>((resolve,reject)=>{
      const tx=db.transaction('queue',mode);
      let result:T;
      tx.oncomplete=()=>resolve(result);
      tx.onabort=()=>reject(tx.error??new Error('The local transfer queue could not be updated.'));
      action(tx.objectStore('queue'),value=>{result=value;},tx);
    });
  }finally{db.close();}
}

export function readQueue(account:string){
  return transaction<QueuedTransfer[]>('readonly',(store,done)=>{
    const query=store.index('account').getAll(account);
    query.onsuccess=()=>done(query.result.sort((a,b)=>b.created-a.created));
  });
}

export function enqueueTransfer(account:string,recipient:string,file:File){
  return transaction<QueuedTransfer|null>('readwrite',(store,done)=>{
    const count=store.index('account').count(account);
    count.onsuccess=()=>{
      if(count.result>=4){done(null);return;}
      const item={id:safeRandomUuid(),account,recipient,file,created:Date.now()};
      store.add(item);
      done(item);
    };
  });
}

export function removeQueuedTransfer(id:string){
  return transaction<void>('readwrite',(store,done)=>{
    store.delete(id);
    done(undefined);
  });
}

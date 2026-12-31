import {validateBackup,type PrivateBackup} from '../../shared/privateStore.mjs';

export type Space={version:string,backup:PrivateBackup};

// Compare inside the write transaction so stale tabs cannot overwrite a newer vault.
export async function spaceStore(owner:string,change?:{expected?:string,next:PrivateBackup}){
 const db=await new Promise<IDBDatabase>((resolve,reject)=>{
  const req=indexedDB.open('locat-private-spaces',1);
  req.onupgradeneeded=()=>req.result.createObjectStore('spaces');
  req.onsuccess=()=>resolve(req.result);
  req.onerror=()=>reject(req.error);
 });
 try{
  return await new Promise<Space|undefined>((resolve,reject)=>{
   const tx=db.transaction('spaces',change?'readwrite':'readonly');
   const table=tx.objectStore('spaces');
   const req=table.get(owner);
   let row:Space|undefined;
   tx.onabort=()=>reject(Error('Storage full, damaged, or changed in another window. Reopen the space.'));
   tx.oncomplete=()=>resolve(row);
   req.onsuccess=()=>{
    try{
     row=req.result;
     if(row)validateBackup(row.backup,owner,'vault');
     if(!change)return;
     if(row?.version!==change.expected){tx.abort();return;}
     row={version:crypto.randomUUID(),backup:validateBackup(change.next,owner,'vault')};
     table.put(row,owner);
    }catch{tx.abort();}
   };
  });
 }finally{db.close();}
}

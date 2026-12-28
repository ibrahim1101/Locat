// Persist only structured-cloneable directory handles. Never store File or Blob data here.
export type Folder=FileSystemDirectoryHandle & {
 values():AsyncIterable<FileSystemHandle>;
 queryPermission(options:{mode:'read'}):Promise<PermissionState>;
 requestPermission(options:{mode:'read'}):Promise<PermissionState>;
};
export type Grants={folders:Folder[];resume:boolean;label:string};
export async function folderGrants(account:string,write?:Grants):Promise<Grants|undefined>{
 const db=await new Promise<IDBDatabase>((resolve,reject)=>{
  const req=indexedDB.open('locat-directory-permissions',1);
  req.onupgradeneeded=()=>req.result.createObjectStore('accounts');
  req.onsuccess=()=>resolve(req.result);
  req.onerror=()=>reject(req.error);
 });
 try{
  return await new Promise((resolve,reject)=>{
   const tx=db.transaction('accounts',write?'readwrite':'readonly');
   const store=tx.objectStore('accounts');
   const read=write?null:store.get(account);
   tx.oncomplete=()=>resolve(read?.result);
   tx.onabort=()=>reject(tx.error);
   if(write){
    if(write.folders.length)store.put(write,account);
    else store.delete(account);
   }
  });
 }finally{db.close();}
}

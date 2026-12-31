import {DatabaseSync,backup} from 'node:sqlite';
import {createCipheriv,createDecipheriv,randomBytes,scryptSync} from 'node:crypto';
import {existsSync,readFileSync,writeFileSync,mkdtempSync,rmSync,renameSync,statSync} from 'node:fs';
import {join,dirname,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {verifyServerBackup} from './verifyBackup.mjs';

const magic=Buffer.from('LOCATDB1'),max=64*1024*1024;
const names=['locat.sqlite','matrix-local.sqlite'];
function key(password,salt){
 if(typeof password!=='string'||password.length<12||password.length>256)throw Error('Enter a 12–256 character backup password.');
 return scryptSync(password,salt,32,{N:32768,r:8,p:1,maxmem:64*1024*1024});
}
function sanitize(file,matrix){
 const db=new DatabaseSync(file);
 try{
  db.exec('PRAGMA trusted_schema=OFF;PRAGMA secure_delete=ON;PRAGMA journal_mode=DELETE');
  if(db.prepare('PRAGMA integrity_check').get().integrity_check!=='ok')throw Error('Damaged database');
  if(matrix){
    db.exec('DELETE FROM mx_tokens');
    if(db.prepare("SELECT 1 FROM sqlite_master WHERE name='pendingDelivery'").get())db.exec('DELETE FROM pendingDelivery');
    if(db.prepare("SELECT 1 FROM sqlite_master WHERE name='storageExpiry'").get()){
      db.exec('DELETE FROM mx_events WHERE eventId IN (SELECT event FROM storageExpiry WHERE private=1 OR until<=unixepoch()*1000);DELETE FROM storageWaiting;DELETE FROM storageExpiry WHERE private=1 OR until<=unixepoch()*1000;DELETE FROM mx_media WHERE expires IS NOT NULL;VACUUM');
    }
  }
  else db.exec("DELETE FROM coveredMessages;DELETE FROM sessions;UPDATE matrixBindings SET expiresAt=0;DELETE FROM serverMetadata WHERE key='hostSetup'");
 }finally{db.close();}
}
// SQLite online backup copies each database independently. Restore requires an empty stopped host.
export async function phoneBackup(mode,data,file,password){
 const stage=mkdtempSync(join(dirname(data),'.snapshot-'));
 try{
  const [core,matrix]=names.map(n=>join(stage,n));
  if(mode==='export'){
   for(const name of names){
    const source=join(data,name);
    if(statSync(source).size>max)throw Error('Backup too large');
    const db=new DatabaseSync(source,{readOnly:true});
    try{await backup(db,join(stage,name));}finally{db.close();}
   }
   if(statSync(core).size+statSync(matrix).size>max)throw Error('Backup too large');
   await verifyServerBackup(core);
   sanitize(core,false);sanitize(matrix,true);
   const salt=randomBytes(16),iv=randomBytes(12);
   const header=Buffer.concat([magic,salt,iv,Buffer.alloc(4)]);
   header.writeUInt32BE(statSync(core).size,36);
   const cipher=createCipheriv('aes-256-gcm',key(password,salt),iv);
   cipher.setAAD(header);
   writeFileSync(file,Buffer.concat([header,cipher.update(readFileSync(core)),cipher.update(readFileSync(matrix)),cipher.final(),cipher.getAuthTag()]),{flag:'wx',mode:0o600});
  }else if(mode==='restore'){
   if(existsSync(data)||statSync(file).size>max+56)throw Error('Use an empty installation and a valid backup');
   const bytes=readFileSync(file);
   if(bytes.length<56||!bytes.subarray(0,8).equals(magic))throw Error('Invalid archive');
   const cipher=createDecipheriv('aes-256-gcm',key(password,bytes.subarray(8,24)),bytes.subarray(24,36));
   cipher.setAAD(bytes.subarray(0,40));cipher.setAuthTag(bytes.subarray(-16));
   const plain=Buffer.concat([cipher.update(bytes.subarray(40,-16)),cipher.final()]);
   const split=bytes.readUInt32BE(36);
   if(!split||split>=plain.length)throw Error('Invalid archive');
   writeFileSync(core,plain.subarray(0,split),{mode:0o600});
   writeFileSync(matrix,plain.subarray(split),{mode:0o600});
   await verifyServerBackup(core);sanitize(core,false);sanitize(matrix,true);
   if(existsSync(data))throw Error('Installation changed');
   renameSync(stage,data);
  }else throw Error('Unknown operation');
 }finally{rmSync(stage,{recursive:true,force:true});}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const password=JSON.parse(readFileSync(0,'utf8'));
 await phoneBackup(process.argv[2],process.argv[3],process.argv[4],password);
}

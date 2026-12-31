import {randomUUID} from 'node:crypto';
import {validateConversationRequest} from './matrixConversationTransport.mjs';

const deny=message=>{throw Object.assign(Error(message),{status:409});};
export function scheduledDelivery(sql,storage,insertEvent){
 sql.exec(`CREATE TABLE IF NOT EXISTS pendingDelivery(
   id TEXT PRIMARY KEY,account TEXT,actor INTEGER,sender TEXT,room TEXT,due INTEGER,
   participants TEXT,policy TEXT,envelope TEXT,expires INTEGER);
 CREATE INDEX IF NOT EXISTS deliveryDue ON pendingDelivery(due);
 CREATE TRIGGER IF NOT EXISTS cancelOnDirect AFTER INSERT ON storageDirect
 BEGIN DELETE FROM pendingDelivery WHERE room=NEW.room; END;
 CREATE TRIGGER IF NOT EXISTS cancelOnDirectServer AFTER UPDATE OF mode ON storageConfig WHEN NEW.mode='direct'
 BEGIN DELETE FROM pendingDelivery; END;
 CREATE TRIGGER IF NOT EXISTS cancelOnPolicyChange AFTER UPDATE OF mode,hours ON storageConfig
 WHEN OLD.mode<>NEW.mode OR OLD.hours<>NEW.hours
 BEGIN DELETE FROM pendingDelivery; END;
 CREATE TRIGGER IF NOT EXISTS cancelOnMember AFTER UPDATE OF membership ON mx_room_members WHEN OLD.membership<>NEW.membership
 BEGIN DELETE FROM pendingDelivery WHERE room=NEW.roomId; END;
 CREATE TRIGGER IF NOT EXISTS cancelOnInvite AFTER INSERT ON mx_room_members
 BEGIN DELETE FROM pendingDelivery WHERE room=NEW.roomId; END;`);
 const remove=sql.prepare('DELETE FROM pendingDelivery WHERE id=?');
 const members=sql.prepare("SELECT userId FROM mx_room_members WHERE roomId=? AND membership='join' ORDER BY userId");
 function snapshot(account,actor,room,access){
  const allowed=access(account,actor,room);
  const s=storage.status(room);
  if(!allowed||s.policy==='direct'||s.count!==2)return null;
  const users=members.all(room).map(m=>m.userId);
  if(!users.includes(allowed.sender)||!users.includes(allowed.recipient))return null;
  return {participants:JSON.stringify(allowed),policy:JSON.stringify([s.policy,s.policy==='persistent'?s.days:s.hours])};
 }
 function request(account,actor,binding,input,access){
  const {op,room,due,wire,id}=input??{};
  if(typeof room!=='string'||room.length>512)deny('Invalid conversation');
  const sender=binding.matrixUserId;
  if(op==='add'){
   const now=Date.now();
   if(!Number.isSafeInteger(due)||due<now+5000||due>now+7*86400000)deny('Choose a time from five seconds to seven days ahead.');
   if(!wire||typeof wire!=='object'||Array.isArray(wire))deny('Encrypted text required');
   validateConversationRequest({action:'send/m.room.encrypted'},wire,new URLSearchParams());
   if(wire.device_id!==binding.matrixDeviceId||wire.sender_key.replace(/=+$/,'')!==JSON.parse(binding.publicKeys).curve25519)deny('Device changed');
   const current=snapshot(account,actor,room,access);
   if(!current)deny('Both contacts must be active in a relay-enabled chat.');
   if(sql.prepare('SELECT count(*) n FROM pendingDelivery WHERE account=?').get(account).n>=32||
      sql.prepare('SELECT count(*) n FROM pendingDelivery').get().n>=512)deny('Scheduled queue is full');
   const s=storage.status(room);
   const expires=s.policy==='privacy'?now+s.hours*3600000:null;
   if(expires!==null&&due>=expires)deny('Choose a time within the temporary delivery window.');
   sql.prepare('INSERT INTO pendingDelivery VALUES(?,?,?,?,?,?,?,?,?,?)').run(randomUUID(),account,actor,sender,room,due,current.participants,current.policy,JSON.stringify(wire),expires);
  }else if(op==='cancel'&&typeof id==='string'){
   if(!sql.prepare('DELETE FROM pendingDelivery WHERE id=? AND room=? AND account=? AND actor=?').run(id,room,account,actor).changes)deny('No longer queued. Check the conversation.');
  }else if(op!=='list')deny('Unknown operation');
  return {rows:sql.prepare('SELECT id,due FROM pendingDelivery WHERE account=? AND actor=? AND room=? ORDER BY due').all(account,actor,room)};
 }
 function flush(access,notify,now=Date.now()){
  for(const row of sql.prepare('SELECT * FROM pendingDelivery WHERE due<=? ORDER BY due LIMIT 32').all(now)){
   const current=snapshot(row.account,row.actor,row.room,access);
   if((row.expires!==null&&now>=row.expires)||!current||current.policy!==row.policy||current.participants!==row.participants||now-row.due>86400000){
    remove.run(row.id);continue;
   }
   const event=insertEvent({roomId:row.room,sender:row.sender,type:'m.room.encrypted',content:JSON.parse(row.envelope),txnId:'scheduled_'+row.id,deliveryId:row.id,deliveryExpiry:row.expires});
   try{notify(row.account,row.room,event);}catch{/* A notification failure cannot replay a send. */}
  }
 }
 // Cancel before breaking the relationship. A later reconnect must not revive
 // scheduled sends or consent, even when both devices still have the same keys.
 function detach(room){
  if(!room)return;
  sql.exec('BEGIN IMMEDIATE');
  try{
   sql.prepare('DELETE FROM pendingDelivery WHERE room=?').run(room);
   storage.clear(room);
   sql.exec('COMMIT');
  }catch(error){sql.exec('ROLLBACK');throw error;}
 }
 return {request,flush,detach};
}

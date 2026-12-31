// Decisions apply at insertion. Existing room events are never reclassified.
export function roomStorage(sql){
 sql.exec(`PRAGMA secure_delete=ON;
 CREATE TABLE IF NOT EXISTS storageConfig(id INTEGER PRIMARY KEY,mode TEXT,hours INTEGER);
 INSERT OR IGNORE INTO storageConfig VALUES(1,'dynamic',72);
 CREATE TABLE IF NOT EXISTS storageVotes(room TEXT,actor TEXT,days INTEGER,PRIMARY KEY(room,actor));
 CREATE TABLE IF NOT EXISTS storageDirect(room TEXT,actor TEXT,PRIMARY KEY(room,actor));
 CREATE TABLE IF NOT EXISTS storageExpiry(event TEXT PRIMARY KEY,room TEXT,private INTEGER,until INTEGER);
 CREATE INDEX IF NOT EXISTS storageDue ON storageExpiry(until);
 CREATE TABLE IF NOT EXISTS storageWaiting(event TEXT,actor TEXT,PRIMARY KEY(event,actor));
 CREATE TABLE IF NOT EXISTS storageLog(room TEXT,stamp INTEGER,action TEXT);`);
 const signals=new Map();
 const config=()=>sql.prepare('SELECT mode,hours FROM storageConfig').get();
 const members=room=>sql.prepare("SELECT userId FROM mx_room_members WHERE roomId=? AND membership='join' ORDER BY userId").all(room).map(x=>x.userId);
 function status(room){
  const {mode,hours}=config(),people=members(room);
  const votes=sql.prepare('SELECT actor,days FROM storageVotes WHERE room=?').all(room).filter(v=>people.includes(v.actor));
  const days=votes[0]?.days??30;
  const direct=mode==='direct'||!!sql.prepare('SELECT 1 FROM storageDirect WHERE room=?').get(room);
  const approved=votes.filter(v=>v.days===days).length;
  const persistent=people.length>=2&&approved===people.length&&['dynamic','persistent'].includes(mode);
  return {mode,hours,policy:direct?'direct':persistent?'persistent':'privacy',days,approved,count:people.length};
 }
 function clear(room){signals.delete(room);sql.prepare('DELETE FROM storageVotes WHERE room=?').run(room);}
 function log(room,action){
  sql.prepare('INSERT INTO storageLog VALUES(?,?,?)').run(room,Date.now(),action);
  sql.prepare('DELETE FROM storageLog WHERE room=? AND rowid NOT IN(SELECT rowid FROM storageLog WHERE room=? ORDER BY rowid DESC LIMIT 10)').run(room,room);
 }
 function purge(){
  for(const [key,s] of signals)if(s.expires<=Date.now())signals.delete(key);
  sql.exec(`DELETE FROM mx_events WHERE eventId IN(SELECT event FROM storageExpiry WHERE until<=unixepoch()*1000);
  DELETE FROM storageWaiting WHERE event IN(SELECT event FROM storageExpiry WHERE until<=unixepoch()*1000);
  DELETE FROM storageExpiry WHERE until<=unixepoch()*1000;`);
 }
 function request(actor,admin,input){
  const {room,op,mode,hours,days,ids}=input;
  if(room===undefined){
   if(!admin)throw Error();
   if(op==='configure'){
    if(!['dynamic','privacy','persistent','direct'].includes(mode)||![1,24,72,168].includes(hours))throw Error();
    if(config().mode!==mode){signals.clear();sql.exec('DELETE FROM storageVotes');}
    sql.prepare('UPDATE storageConfig SET mode=?,hours=? WHERE id=1').run(mode,hours);
   }
   return config();
  }
  if(typeof room!=='string'||!members(room).includes(actor))throw Error();
  if(op==='signal'){
   const people=members(room);
   if(people.length!==2||status(room).policy!=='direct')throw Error();
   let s=signals.get(room);
   if(s?.expires<=Date.now()||s?.people!==JSON.stringify(people))s=null;
   const {kind,sdp}=input;
   if(kind==='offer'||kind==='answer'){
    if(typeof sdp!=='string'||sdp.length>24000||!sdp.includes('m=application')||/m=(audio|video)/.test(sdp))throw Error();
    if(kind==='offer'){
     if(s&&s.owner!==actor)throw Error();
     s={owner:actor,offer:sdp,people:JSON.stringify(people),expires:Date.now()+90000};
     signals.set(room,s);
    }else{
     if(!s||s.owner===actor||s.answer)throw Error();
     s.answer=sdp;
    }
   }
   return s?.owner===actor?{answer:s.answer}:{offer:s?.offer};
  }
  if(op==='ack'){
   if(!Array.isArray(ids)||ids.length>200||ids.some(id=>typeof id!=='string'||id.length===0||id.length>255))throw Error();
   const ack=sql.prepare('DELETE FROM storageWaiting WHERE event=? AND actor=? AND EXISTS(SELECT 1 FROM storageExpiry WHERE event=? AND room=?)');
   for(const id of ids)if(ack.run(id,actor,id,room).changes){
    if(!sql.prepare('SELECT 1 FROM storageWaiting WHERE event=?').get(id)){
     sql.prepare('DELETE FROM mx_events WHERE eventId=? AND roomId=?').run(id,room);
     sql.prepare('DELETE FROM storageExpiry WHERE event=?').run(id);
    }
   }
   return {ok:true};
  }
  if(op==='privacy'||op==='direct'){
   if(op==='direct'&&members(room).length!==2)throw Error();
   signals.delete(room);clear(room);
   if(op==='direct')sql.prepare('INSERT OR IGNORE INTO storageDirect VALUES(?,?)').run(room,actor);
   else sql.prepare('DELETE FROM storageDirect WHERE room=?').run(room);
   log(room,status(room).policy);
  }else if(op==='approve'){
   const s=status(room);
   if(![1,7,30,90,0].includes(days)||s.policy==='direct'||!['dynamic','persistent'].includes(s.mode))throw Error();
   const previous=sql.prepare('SELECT days FROM storageVotes WHERE room=? AND actor=?').get(room,actor);
   if(previous&&previous.days!==days)throw Error('Withdraw the existing storage approval before changing retention');
   if(s.approved&&s.days!==days)throw Error();
   sql.prepare('INSERT OR IGNORE INTO storageVotes VALUES(?,?,?)').run(room,actor,days);
   log(room,status(room).policy==='persistent'?'Storage enabled':'Storage requested');
  }
  return {...status(room),mine:!!sql.prepare('SELECT 1 FROM storageVotes WHERE room=? AND actor=?').get(room,actor),
    changes:sql.prepare('SELECT stamp,action FROM storageLog WHERE room=? ORDER BY rowid DESC LIMIT 3').all(room)};
 }
 function record(room,event,now){
  const s=status(room);
  if(s.policy==='direct')throw Error('Direct only');
  if(s.policy==='persistent'&&!s.days)return;
  const temporary=s.policy==='privacy';
  sql.prepare('INSERT INTO storageExpiry VALUES(?,?,?,?)').run(event,room,+temporary,now+3600000*(temporary?s.hours:24*s.days));
  if(temporary)for(const person of members(room))sql.prepare('INSERT INTO storageWaiting VALUES(?,?)').run(event,person);
 }
 return {request,status,record,purge,clear};
}

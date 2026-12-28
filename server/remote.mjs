import {randomUUID} from 'node:crypto';import {validateEnvelope} from '../shared/privateStore.mjs';
const fail=(status,message)=>{throw Object.assign(new Error(message),{status});};
export function remoteStore(sql,devices){
 const expire=()=>{const now=Date.now();sql.exec('BEGIN IMMEDIATE');try{sql.prepare("DELETE FROM remoteSignals WHERE sessionId IN (SELECT id FROM remoteSessions WHERE expiresAt<=? AND status IN ('pending','active'))").run(now);sql.prepare("UPDATE remoteSessions SET status='expired' WHERE expiresAt<=? AND status IN ('pending','active')").run(now);sql.exec('COMMIT');}catch(error){sql.exec('ROLLBACK');throw error;}};
 const invites=new Map();
 function cleanup(){
  for(const [digest,invite] of invites)if(invite.expiresAt<=Date.now())invites.delete(digest);
 }
 const participant=sql.prepare("SELECT u.id,u.displayName,u.lcCode,d.name FROM linkDevices d JOIN users u ON d.userId=u.id WHERE d.id=? AND d.revokedAt IS NULL AND u.status='active' AND u.mustChangePassword=0");
 const blocked=sql.prepare('SELECT 1 FROM blocks WHERE (blockerId=? AND blockedId=?) OR (blockedId=? AND blockerId=?)');
 function guests(host,viewer){
  const h=participant.get(host),v=participant.get(viewer);
  if(!h||!v||h.id===v.id||blocked.get(h.id,v.id,h.id,v.id))return null;
  return {h,v};
 }
 function describe(value,actor){
  if(!value.pairId.startsWith('guest:'))return value;
  const peer=participant.get(actor===value.host?value.viewer:value.host);
  return {...value,guest:true,peerName:peer?'LC-'+peer.lcCode+' · '+peer.displayName+' · '+peer.name:'Unavailable guest'};
 }
 function session(userId,actor,id){
  expire();devices.owned(userId,actor);
  const value=sql.prepare('SELECT * FROM remoteSessions WHERE id=? AND (viewer=? OR host=?)').get(id,actor,actor);
  if(!value)fail(404,'Remote session not found');
  if(value.pairId.startsWith('guest:')){
   const members=guests(value.host,value.viewer);
   if(!members||members.h.id!==value.userId)fail(403,'Guest session is no longer authorized');
   return describe(value,actor);
  }
  if(value.userId!==userId)fail(404,'Remote session not found');
  const pair=devices.pair(userId,actor,value.pairId);
  if(pair.status!=='verified')fail(403,'Verified pairing required');
  return value;
 }
 return {
 list(userId,actor){
  expire();devices.owned(userId,actor);
  return sql.prepare("SELECT * FROM remoteSessions WHERE (viewer=? OR host=?) AND (userId=? OR pairId LIKE 'guest:%') ORDER BY CASE WHEN status IN ('pending','active') THEN 0 ELSE 1 END,createdAt DESC LIMIT 50").all(actor,actor,userId).filter(row=>!row.pairId.startsWith('guest:')||guests(row.host,row.viewer)).map(row=>describe(row,actor));
 },
 invite(userId,actor,digest){
  cleanup();devices.owned(userId,actor);
  if(!participant.get(actor))fail(403,'An active account is required');
  if(invites.has(digest)||invites.size>=512)fail(409,'Cannot issue this invitation');
  for(const [key,row] of invites)if(row.host===actor)invites.delete(key);
  const row={host:actor,userId,pairId:'guest:'+randomUUID(),expiresAt:Date.now()+180000};
  invites.set(digest,row);
  setTimeout(()=>{if(invites.get(digest)===row)invites.delete(digest);},180000).unref();
  return {pairId:row.pairId,expiresAt:row.expiresAt};
 },
 cancelInvite(userId,actor,pairId){
  for(const [key,row] of invites)if(row.host===actor&&row.userId===userId&&row.pairId===pairId)invites.delete(key);
  return {ok:true};
 },
 redeem(userId,actor,digest){
  cleanup();expire();devices.owned(userId,actor);
  const row=invites.get(digest),members=row&&guests(row.host,actor);
  if(!members||members.v.id!==userId||members.h.id!==row.userId)fail(404,'Code unavailable, expired or already used');
  if(sql.prepare("SELECT 1 FROM remoteSessions WHERE status IN ('pending','active') AND (viewer IN (?,?) OR host IN (?,?))").get(actor,row.host,actor,row.host))fail(409,'Finish the existing request first');
  const id=randomUUID(),now=Date.now();
  sql.prepare("INSERT INTO remoteSessions VALUES (?,?,?,?,?,'pending',?,?)").run(id,row.userId,row.pairId,actor,row.host,now,now+90000);
  invites.delete(digest);
  return {session:session(userId,actor,id)};
 },
 create(userId,actor,pairId,host){expire();const pair=devices.pair(userId,actor,pairId);if(pair.status!=='verified'||host===actor||![pair.deviceA,pair.deviceB].includes(host))fail(403,'Verified peer required');if(sql.prepare("SELECT 1 FROM remoteSessions WHERE userId=? AND pairId=? AND status IN ('pending','active')").get(userId,pairId))fail(409,'This pair already has a session or pending request');if(sql.prepare("SELECT COUNT(*) AS n FROM remoteSessions WHERE userId=? AND status IN ('pending','active')").get(userId).n>=8)fail(409,'Close existing remote sessions before requesting another');const id=randomUUID(),now=Date.now();sql.prepare("INSERT INTO remoteSessions VALUES (?,?,?,?,?,'pending',?,?)").run(id,userId,pairId,actor,host,now,now+60000);return {session:sql.prepare('SELECT * FROM remoteSessions WHERE id=?').get(id)};},
 decide(userId,actor,id,approved){const value=session(userId,actor,id);if(actor!==value.host)fail(403,'Only the source device can approve screen sharing');if(value.status!=='pending')fail(409,'Request expired or already decided');if(approved&&sql.prepare("SELECT 1 FROM remoteSessions WHERE status='active' AND (viewer IN (?,?) OR host IN (?,?))").get(value.viewer,value.host,value.viewer,value.host))fail(409,'A device is already in a screen session');sql.prepare('UPDATE remoteSessions SET status=?,expiresAt=? WHERE id=?').run(approved?'active':'denied',Date.now()+20*60000,id);return {ok:true};},
 signal(userId,actor,id,signalId,kind,input){const value=session(userId,actor,id);if(value.status!=='active')fail(409,'Screen sharing is not approved and active');if(kind==='offer'&&actor!==value.host||kind==='answer'&&actor!==value.viewer)fail(403,'Wrong signaling direction');const envelope=validateEnvelope(input);if(envelope.data.length>90000)fail(413,'Remote signal too large');const encoded=JSON.stringify(envelope);const existing=sql.prepare('SELECT * FROM remoteSignals WHERE signalId=?').get(signalId);if(existing){if(existing.sessionId!==id||existing.fromDevice!==actor||existing.kind!==kind||existing.envelope!==encoded)fail(409,'Remote signal already published');return {ok:true};}if(kind!=='candidate'&&sql.prepare('SELECT 1 FROM remoteSignals WHERE sessionId=? AND kind=?').get(id,kind))fail(409,'Description already exchanged');if(sql.prepare('SELECT COUNT(*) AS n FROM remoteSignals WHERE sessionId=?').get(id).n>=512)fail(429,'Remote signaling budget exceeded');sql.prepare('INSERT INTO remoteSignals(sessionId,signalId,fromDevice,kind,envelope) VALUES (?,?,?,?,?)').run(id,signalId,actor,kind,encoded);return {ok:true};},
 receive(userId,actor,id,cursor){const value=session(userId,actor,id);const signals=value.status==='active'?sql.prepare('SELECT sequence,signalId,fromDevice,kind,envelope FROM remoteSignals WHERE sessionId=? AND fromDevice!=? AND sequence>? ORDER BY sequence LIMIT 100').all(id,actor,cursor).map(row=>({...row,envelope:JSON.parse(row.envelope)})):[];return {session:value,signals};},
 close(userId,actor,id){const value=session(userId,actor,id);if(!['pending','active'].includes(value.status))return {ok:true};sql.exec('BEGIN IMMEDIATE');try{sql.prepare("UPDATE remoteSessions SET status='closed' WHERE id=?").run(id);sql.prepare('DELETE FROM remoteSignals WHERE sessionId=?').run(id);sql.exec('COMMIT');return {ok:true};}catch(error){sql.exec('ROLLBACK');throw error;}},
 };
}
export async function handleRemote({req,res,url,store,userId,actor,body,json}){
 const action=url.pathname.slice('/api/link/'.length);if(req.method==='GET'){
 if(action==='remote/sessions'){json(res,200,{sessions:store.list(userId,actor)});return true;}
 if(action==='remote/signals'){const id=url.searchParams.get('id'),cursor=url.searchParams.get('cursor')??'0';if(typeof id!=='string'||id.length>50||!/^\d{1,15}$/.test(cursor)||!Number.isSafeInteger(Number(cursor)))fail(400,'Invalid signal cursor');json(res,200,store.receive(userId,actor,id,Number(cursor)));return true;}
 }
 if(req.method!=='POST')fail(404,'Not found');const input=await body(req,100000);if(!input||typeof input!=='object'||Array.isArray(input))fail(400,'Invalid remote command');const only=keys=>{if(Object.keys(input).some(key=>!keys.includes(key)))fail(400,'Invalid remote command fields');};
 if(['remote/invite','remote/redeem','remote/cancel-invite'].includes(action)){
  if(!req.socket.encrypted&&!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress))fail(403,'Use HTTPS or the local host connection');
  if(action==='remote/cancel-invite'){only(['pairId']);json(res,200,store.cancelInvite(userId,actor,input.pairId));return true;}
  only(['digest']);
  if(typeof input.digest!=='string'||!/^[a-f0-9]{64}$/.test(input.digest))fail(400,'Invalid invitation');
  json(res,201,action==='remote/invite'?store.invite(userId,actor,input.digest):store.redeem(userId,actor,input.digest));
  return true;
 }
 if(action==='remote/create'){only(['pairId','host']);if(typeof input.pairId!=='string'||input.pairId.length>50||!Number.isSafeInteger(input.host)||input.host<1)fail(400,'Invalid remote request');json(res,201,store.create(userId,actor,input.pairId,input.host));}
 else if(action==='remote/decide'){only(['id','approved']);if(typeof input.id!=='string'||input.id.length>50||typeof input.approved!=='boolean')fail(400,'Invalid decision');json(res,200,store.decide(userId,actor,input.id,input.approved));}
 else if(action==='remote/signal'){only(['id','signalId','kind','envelope']);if(typeof input.id!=='string'||input.id.length>50||typeof input.signalId!=='string'||!/^[-a-f0-9]{36}$/i.test(input.signalId)||!['offer','answer','candidate'].includes(input.kind))fail(400,'Invalid remote signal');json(res,200,store.signal(userId,actor,input.id,input.signalId,input.kind,input.envelope));}
 else if(action==='remote/close'){only(['id']);if(typeof input.id!=='string'||input.id.length>50)fail(400,'Invalid remote session');json(res,200,store.close(userId,actor,input.id));}
 else fail(404,'Not found');return true;
}

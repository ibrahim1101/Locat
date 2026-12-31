import {mediaShareStore} from './mediaShares.mjs';
import {matrixConversationStore} from './matrixConversations.mjs';
import {auditEventPage} from './auditEvents.mjs';
import {managedMatrixDeviceStore} from './matrixManagedDevices.mjs';
import {matrixRevocationStore} from './matrixRevocation.mjs';
import { matrixBindingStore } from './matrixBinding.mjs';
import { linkStore } from './link.mjs';
import { privateStore } from './privateStore.mjs';
import { randomInt, randomUUID, randomBytes, createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import {writeServerSnapshot} from './backupSnapshot.mjs';
import { mkdirSync, chmodSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

export const DATABASE_SCHEMA_VERSION=27;

/** Versioned relational store. Each write is durable before the API responds. */
export function openDatabase(filename) {
  const file = resolve(filename);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const sql = new DatabaseSync(file);
  chmodSync(file, 0o600);
  sql.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000;');
  const version = sql.prepare('PRAGMA user_version').get().user_version;
  if (version > DATABASE_SCHEMA_VERSION) { sql.close(); throw new Error('Database schema is newer than this application'); }
  if (version === 0) {
    sql.exec(`BEGIN IMMEDIATE;
      CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE,
        displayName TEXT NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL);
      CREATE TABLE sessions (hash TEXT PRIMARY KEY, userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        expiresAt INTEGER NOT NULL);
      CREATE INDEX sessions_expiry ON sessions(expiresAt);
      CREATE TABLE envelopes (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
        senderId TEXT NOT NULL REFERENCES users(id), recipientId TEXT NOT NULL REFERENCES users(id),
        ciphertext TEXT NOT NULL, nonce TEXT NOT NULL, algorithm TEXT NOT NULL, createdAt INTEGER NOT NULL);
      CREATE INDEX envelopes_inbox ON envelopes(recipientId, sequence);
      PRAGMA user_version = 1;
      COMMIT;`);
  }
  if (version < 2) {
    sql.exec(`BEGIN IMMEDIATE;
      CREATE TABLE preferences (userId TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, value TEXT NOT NULL);
      CREATE TABLE audit (id INTEGER PRIMARY KEY AUTOINCREMENT, userId TEXT REFERENCES users(id), event TEXT NOT NULL, severity TEXT NOT NULL, createdAt INTEGER NOT NULL);
      CREATE INDEX audit_user ON audit(userId, id);
      PRAGMA user_version = 2;
      COMMIT;`);
  }
  if (version < 3) {
    sql.exec(`BEGIN IMMEDIATE;
      CREATE TABLE contacts (lowId TEXT NOT NULL REFERENCES users(id), highId TEXT NOT NULL REFERENCES users(id), requesterId TEXT NOT NULL REFERENCES users(id), status TEXT NOT NULL CHECK(status IN ('pending','accepted')), PRIMARY KEY(lowId,highId), CHECK(lowId < highId));
      CREATE TABLE blocks (blockerId TEXT NOT NULL REFERENCES users(id), blockedId TEXT NOT NULL REFERENCES users(id), PRIMARY KEY(blockerId,blockedId), CHECK(blockerId != blockedId));
      PRAGMA user_version = 3;
      COMMIT;`);
  }
  function allocateCode() {
    const used = new Set(sql.prepare('SELECT lcCode FROM users').all().map(row => row.lcCode));
    const start = randomInt(9000);
    for (let i = 0; i < 9000; i++) {
      const code = String(1000 + (start + i) % 9000);
      if (!used.has(code)) return code;
    }
    throw Object.assign(new Error('This server has reached its 9000 LC identity capacity'), { status: 503 });
  }
  if (version < 4) {
    sql.exec('BEGIN IMMEDIATE');
    try {
      sql.exec("ALTER TABLE users ADD COLUMN lcCode TEXT; ALTER TABLE users ADD COLUMN bio TEXT NOT NULL DEFAULT ''; CREATE UNIQUE INDEX users_code ON users(lcCode);");
      for (const user of sql.prepare('SELECT id FROM users').all()) sql.prepare('UPDATE users SET lcCode = ? WHERE id = ?').run(allocateCode(), user.id);
      sql.exec('PRAGMA user_version = 4; COMMIT;');
    } catch (error) { sql.exec('ROLLBACK'); throw error; }
  }
  if (version < 5) sql.exec(`BEGIN IMMEDIATE;
    PRAGMA user_version = 5; COMMIT;`);
  if (version < 6) sql.exec(`BEGIN IMMEDIATE;
    CREATE TABLE privateStores (userId TEXT NOT NULL REFERENCES users(id), module TEXT NOT NULL CHECK(module IN ('vault','secrets')), config TEXT NOT NULL, PRIMARY KEY(userId,module));
    CREATE TABLE privateObjects (userId TEXT NOT NULL, module TEXT NOT NULL, id TEXT NOT NULL, revision INTEGER NOT NULL, envelope TEXT NOT NULL, bytes INTEGER NOT NULL, updatedAt INTEGER NOT NULL, PRIMARY KEY(userId,module,id), FOREIGN KEY(userId,module) REFERENCES privateStores(userId,module));
    PRAGMA user_version = 6; COMMIT;`);
  if (version < 7) sql.exec(`BEGIN IMMEDIATE;
    CREATE TABLE linkDevices (id INTEGER PRIMARY KEY AUTOINCREMENT, userId TEXT NOT NULL REFERENCES users(id), name TEXT NOT NULL, platform TEXT NOT NULL, publicKey TEXT NOT NULL, createdAt INTEGER NOT NULL, lastSeenAt INTEGER, revokedAt INTEGER, UNIQUE(userId,publicKey));
    CREATE TABLE linkPairs (id TEXT PRIMARY KEY, userId TEXT NOT NULL REFERENCES users(id), deviceA INTEGER NOT NULL REFERENCES linkDevices(id), deviceB INTEGER NOT NULL REFERENCES linkDevices(id), status TEXT NOT NULL CHECK(status IN ('pending','verified','rejected')), confirmedA INTEGER NOT NULL, confirmedB INTEGER NOT NULL, updatedAt INTEGER NOT NULL, UNIQUE(userId,deviceA,deviceB),CHECK(deviceA<deviceB));
    PRAGMA user_version = 7; COMMIT;`);
  if (version < 8) sql.exec(`BEGIN IMMEDIATE;
    CREATE TABLE linkPayloads (id TEXT PRIMARY KEY, userId TEXT NOT NULL REFERENCES users(id), pairId TEXT NOT NULL, fromDevice INTEGER NOT NULL REFERENCES linkDevices(id), toDevice INTEGER NOT NULL REFERENCES linkDevices(id), kind TEXT NOT NULL CHECK(kind IN ('file','text','url','clipboard')), name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, chunkCount INTEGER NOT NULL, status TEXT NOT NULL CHECK(status IN ('uploading','queued','complete','cancelled')), createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL,CHECK(fromDevice!=toDevice));
    CREATE INDEX link_payload_owner ON linkPayloads(userId,createdAt);
    CREATE TABLE linkPayloadChunks (payloadId TEXT NOT NULL REFERENCES linkPayloads(id), seq INTEGER NOT NULL, envelope TEXT NOT NULL, PRIMARY KEY(payloadId,seq));
    PRAGMA user_version = 8; COMMIT;`);
  if (version < 9) sql.exec(`BEGIN IMMEDIATE;
    CREATE TABLE remoteSessions (id TEXT PRIMARY KEY,userId TEXT NOT NULL REFERENCES users(id),pairId TEXT NOT NULL,viewer INTEGER NOT NULL REFERENCES linkDevices(id),host INTEGER NOT NULL REFERENCES linkDevices(id),status TEXT NOT NULL CHECK(status IN ('pending','active','denied','closed','expired')),createdAt INTEGER NOT NULL,expiresAt INTEGER NOT NULL,CHECK(viewer!=host));
    CREATE INDEX remote_sessions_owner ON remoteSessions(userId,createdAt);
    CREATE TABLE remoteSignals (sequence INTEGER PRIMARY KEY AUTOINCREMENT,sessionId TEXT NOT NULL REFERENCES remoteSessions(id),signalId TEXT NOT NULL UNIQUE,fromDevice INTEGER NOT NULL REFERENCES linkDevices(id),kind TEXT NOT NULL CHECK(kind IN ('offer','answer','candidate')),envelope TEXT NOT NULL);
    CREATE INDEX remote_signals_session ON remoteSignals(sessionId,sequence);
    PRAGMA user_version = 9; COMMIT;`);
  if (version < 10) sql.exec(`BEGIN IMMEDIATE;
    ALTER TABLE users ADD COLUMN profileVisibility TEXT NOT NULL DEFAULT 'everyone';
    ALTER TABLE users ADD COLUMN usernameVisibility TEXT NOT NULL DEFAULT 'everyone';
    ALTER TABLE users ADD COLUMN allowContactRequests INTEGER NOT NULL DEFAULT 1;
    PRAGMA user_version = 10; COMMIT;`);
  if (version < 11) {
    sql.exec('BEGIN IMMEDIATE; CREATE TABLE serverMetadata (key TEXT PRIMARY KEY,value TEXT NOT NULL);');
    try { sql.prepare('INSERT INTO serverMetadata VALUES (?,?)').run('serverId',randomUUID()); sql.exec('PRAGMA user_version = 11; COMMIT;'); }
    catch(error) { sql.exec('ROLLBACK'); throw error; }
  }
  if(version<12)sql.exec(`BEGIN IMMEDIATE;
    CREATE TABLE matrixAccounts(userId TEXT PRIMARY KEY REFERENCES users(id),matrixUserId TEXT NOT NULL UNIQUE,createdAt INTEGER NOT NULL);
    CREATE TABLE matrixBindings(userId TEXT NOT NULL REFERENCES matrixAccounts(userId),linkDeviceId INTEGER NOT NULL REFERENCES linkDevices(id),matrixUserId TEXT NOT NULL,matrixDeviceId TEXT NOT NULL,publicKeys TEXT NOT NULL,tokenHash TEXT NOT NULL UNIQUE,sessionHash TEXT NOT NULL,expiresAt INTEGER NOT NULL,PRIMARY KEY(userId,linkDeviceId),UNIQUE(matrixUserId,matrixDeviceId));
    PRAGMA user_version=12;COMMIT;`);
  if(version<13)sql.exec(`BEGIN IMMEDIATE;
    CREATE TABLE matrixRevocations(userId TEXT NOT NULL REFERENCES users(id),linkDeviceId INTEGER NOT NULL REFERENCES linkDevices(id),matrixUserId TEXT NOT NULL,matrixDeviceId TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('pending','confirmed','manual')),attempts INTEGER NOT NULL DEFAULT 0,nextAttemptAt INTEGER NOT NULL,leaseUntil INTEGER NOT NULL DEFAULT 0,leaseToken TEXT,createdAt INTEGER NOT NULL,updatedAt INTEGER NOT NULL,PRIMARY KEY(userId,linkDeviceId));
    CREATE INDEX matrix_revocations_due ON matrixRevocations(status,nextAttemptAt,leaseUntil);
    INSERT INTO matrixRevocations(userId,linkDeviceId,matrixUserId,matrixDeviceId,status,attempts,nextAttemptAt,leaseUntil,createdAt,updatedAt)
      SELECT b.userId,b.linkDeviceId,b.matrixUserId,b.matrixDeviceId,'pending',0,0,0,d.revokedAt,d.revokedAt FROM matrixBindings b JOIN linkDevices d ON d.userId=b.userId AND d.id=b.linkDeviceId WHERE d.revokedAt IS NOT NULL;
    UPDATE matrixBindings SET expiresAt=0 WHERE linkDeviceId IN (SELECT linkDeviceId FROM matrixRevocations);
    PRAGMA user_version=13;COMMIT;`);
  if(version<14)sql.exec(`BEGIN IMMEDIATE;
    CREATE TABLE matrixManagedDevices(userId TEXT NOT NULL REFERENCES matrixAccounts(userId),linkDeviceId INTEGER NOT NULL REFERENCES linkDevices(id),matrixUserId TEXT NOT NULL,matrixDeviceId TEXT NOT NULL,operationToken TEXT,operationUntil INTEGER NOT NULL DEFAULT 0,createdAt INTEGER NOT NULL,updatedAt INTEGER NOT NULL,PRIMARY KEY(userId,linkDeviceId),UNIQUE(matrixUserId,matrixDeviceId));
    PRAGMA user_version=14;COMMIT;`);
  if(version<15)sql.exec(`BEGIN IMMEDIATE;
    CREATE TABLE matrixConversations(lowId TEXT NOT NULL REFERENCES users(id),highId TEXT NOT NULL REFERENCES users(id),operationId TEXT NOT NULL UNIQUE,status TEXT NOT NULL CHECK(status IN ('pending','ready')),roomId TEXT UNIQUE,createdAt INTEGER NOT NULL,PRIMARY KEY(lowId,highId),CHECK(lowId<highId));
    PRAGMA user_version=15;COMMIT;`);
  if(version<16)sql.exec(`BEGIN IMMEDIATE;
    CREATE TABLE mediaShareOverrides(libraryId TEXT NOT NULL,ownerId TEXT NOT NULL REFERENCES users(id),friendId TEXT NOT NULL REFERENCES users(id),allowed INTEGER NOT NULL CHECK(allowed IN (0,1)),updatedAt INTEGER NOT NULL,PRIMARY KEY(libraryId,ownerId,friendId),CHECK(ownerId!=friendId));
    PRAGMA user_version=16;COMMIT;`);
  if(version<17){
    sql.exec('BEGIN IMMEDIATE');
    try{
      sql.exec("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user' CHECK(role IN ('user','admin'));");
      sql.exec("ALTER TABLE users ADD COLUMN status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','pending','disabled'));");
      sql.exec("ALTER TABLE users ADD COLUMN createdAt INTEGER NOT NULL DEFAULT 0;");
      sql.exec("ALTER TABLE users ADD COLUMN lastLoginAt INTEGER;");
      sql.prepare('UPDATE users SET createdAt=? WHERE createdAt=0').run(Date.now());
      sql.exec("CREATE TABLE IF NOT EXISTS inviteCodes (codeHash TEXT PRIMARY KEY, label TEXT NOT NULL, createdBy TEXT REFERENCES users(id) ON DELETE SET NULL, maxUses INTEGER NOT NULL DEFAULT 1 CHECK(maxUses>=1), uses INTEGER NOT NULL DEFAULT 0 CHECK(uses>=0), expiresAt INTEGER NOT NULL, revokedAt INTEGER, createdAt INTEGER NOT NULL);");
      sql.exec('PRAGMA user_version=17; COMMIT;');
    }catch(error){sql.exec('ROLLBACK');throw error;}
  }
  if(version<18){
    sql.exec('BEGIN IMMEDIATE');
    try{
      sql.exec('ALTER TABLE users ADD COLUMN mustChangePassword INTEGER NOT NULL DEFAULT 0;');
      sql.exec('PRAGMA user_version=18; COMMIT;');
    }catch(error){sql.exec('ROLLBACK');throw error;}
  }
  if(version<19){
    sql.exec(`BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS calendarEvents (id TEXT PRIMARY KEY, userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', startsAt INTEGER NOT NULL, category TEXT NOT NULL DEFAULT 'reminder', completed INTEGER NOT NULL DEFAULT 0, createdAt INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS calendar_user ON calendarEvents(userId, startsAt);
      CREATE TABLE IF NOT EXISTS workspaceItems (id TEXT PRIMARY KEY, userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, kind TEXT NOT NULL CHECK(kind IN ('task','note')), title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', status TEXT NOT NULL CHECK(status IN ('todo','doing','done')), createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS workspace_user ON workspaceItems(userId, updatedAt);
      CREATE TABLE IF NOT EXISTS webhooks (id TEXT PRIMARY KEY, userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, label TEXT NOT NULL, url TEXT NOT NULL, events TEXT NOT NULL, secret TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, lastStatus TEXT, lastTriggeredAt INTEGER, createdAt INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS shareLinks (id TEXT PRIMARY KEY, tokenHash TEXT NOT NULL UNIQUE, userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, mediaId TEXT NOT NULL, label TEXT NOT NULL, maxDownloads INTEGER NOT NULL DEFAULT 5, downloads INTEGER NOT NULL DEFAULT 0, expiresAt INTEGER NOT NULL, revokedAt INTEGER, createdAt INTEGER NOT NULL);
      PRAGMA user_version=19; COMMIT;`);
  }
  if(version<20)sql.exec(`BEGIN IMMEDIATE;
    CREATE TABLE deviceCatalog (owner TEXT REFERENCES users(id) ON DELETE CASCADE, source TEXT, label TEXT NOT NULL, files TEXT NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY(owner,source));
    CREATE TABLE playbackResume (owner TEXT REFERENCES users(id) ON DELETE CASCADE, item TEXT, seconds REAL NOT NULL, PRIMARY KEY(owner,item));
    PRAGMA user_version=20; COMMIT;`);
  if(version<21)sql.exec(`BEGIN IMMEDIATE;
    CREATE TABLE privateTransfers (id TEXT PRIMARY KEY, sender TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, recipient TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, size INTEGER NOT NULL, created INTEGER NOT NULL, received INTEGER, bytes BLOB NOT NULL);
    CREATE INDEX privateTransfers_sender ON privateTransfers(sender,created);
    CREATE INDEX privateTransfers_recipient ON privateTransfers(recipient,created);
    PRAGMA user_version=21; COMMIT;`);
  if(version<22)sql.exec(`BEGIN IMMEDIATE;
    CREATE TABLE transferUploads (id TEXT PRIMARY KEY,sender TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,recipient TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,name TEXT NOT NULL,size INTEGER NOT NULL,offset INTEGER NOT NULL DEFAULT 0,updated INTEGER NOT NULL);
    CREATE TABLE transferUploadChunks (upload TEXT NOT NULL REFERENCES transferUploads(id) ON DELETE CASCADE,offset INTEGER NOT NULL,bytes BLOB NOT NULL,PRIMARY KEY(upload,offset));
    PRAGMA user_version=22; COMMIT;`);
  const matrixRevocations=matrixRevocationStore(sql);
  const matrixManagedDevices=managedMatrixDeviceStore(sql,matrixRevocations);
  const link=linkStore(sql,matrixRevocations);
  const matrixBindings=matrixBindingStore(sql,link,matrixManagedDevices);
  if (version < 23) sql.exec(`BEGIN IMMEDIATE;
    ALTER TABLE users ADD COLUMN avatarDataUrl TEXT NOT NULL DEFAULT '';
    CREATE TABLE userMfa (userId TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, secret TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 0, createdAt INTEGER NOT NULL, verifiedAt INTEGER);
    PRAGMA user_version = 23; COMMIT;`);
  if (version < 24) sql.exec(`BEGIN IMMEDIATE;
    CREATE TABLE passkeys (id TEXT PRIMARY KEY, userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, label TEXT NOT NULL, publicKeySpki TEXT NOT NULL, alg INTEGER NOT NULL, signCount INTEGER NOT NULL DEFAULT 0, createdAt INTEGER NOT NULL, lastUsedAt INTEGER);
    CREATE INDEX passkeys_user ON passkeys(userId);
    PRAGMA user_version = 24; COMMIT;`);
  if (version < 25) sql.exec(`BEGIN IMMEDIATE;
    CREATE TABLE callLogs (id TEXT PRIMARY KEY, callerId TEXT NOT NULL REFERENCES users(id), calleeId TEXT NOT NULL REFERENCES users(id), kind TEXT NOT NULL CHECK(kind IN ('audio','video')), status TEXT NOT NULL, createdAt INTEGER NOT NULL, endedAt INTEGER);
    CREATE INDEX callLogs_users ON callLogs(callerId, calleeId, createdAt);
    PRAGMA user_version = 25; COMMIT;`);
  if (version < 26) sql.exec(`BEGIN IMMEDIATE;
    CREATE TABLE matrixGroups (roomId TEXT PRIMARY KEY, name TEXT NOT NULL, creatorId TEXT NOT NULL, membersJson TEXT NOT NULL, createdAt INTEGER NOT NULL);
    PRAGMA user_version = 26; COMMIT;`);
  if(version<27)sql.exec(`BEGIN IMMEDIATE;
    CREATE TABLE IF NOT EXISTS coveredMessages(id TEXT PRIMARY KEY, sender TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, recipient TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, payload TEXT NOT NULL, remaining INTEGER NOT NULL, expires INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS covered_sender ON coveredMessages(sender);
    CREATE INDEX IF NOT EXISTS covered_expiry ON coveredMessages(expires);
    PRAGMA user_version=27; COMMIT;`);
  const userById = sql.prepare('SELECT * FROM users WHERE id = ?');
  const userByName = sql.prepare('SELECT * FROM users WHERE username = ?');
  return {
    transferUpload:(owner,id)=>sql.prepare('SELECT * FROM transferUploads WHERE sender=? AND id=?').get(owner,id),
    beginTransferUpload({id,sender,recipient,name,size}){
      sql.prepare('DELETE FROM transferUploads WHERE updated<?').run(Date.now()-86400000);
      const previous=sql.prepare('SELECT * FROM transferUploads WHERE id=?').get(id);
      if(previous)return previous.sender===sender&&previous.recipient===recipient&&previous.name===name&&previous.size===size?previous:null;
      if(sql.prepare('SELECT count(*) AS n FROM transferUploads WHERE sender=?').get(sender).n>=4||sql.prepare('SELECT count(*) AS n FROM transferUploads').get().n>=32)return null;
      sql.prepare('INSERT INTO transferUploads VALUES(?,?,?,?,?,0,?)').run(id,sender,recipient,name,size,Date.now());
      return {offset:0};
    },
    appendTransferUpload(owner,id,offset,bytes){
      const row=sql.prepare('SELECT * FROM transferUploads WHERE sender=? AND id=?').get(owner,id);
      if(!row||row.offset!==offset||offset+bytes.length>row.size)return null;
      sql.exec('BEGIN IMMEDIATE');
      try{
        sql.prepare('INSERT INTO transferUploadChunks VALUES(?,?,?)').run(id,offset,bytes);
        sql.prepare('UPDATE transferUploads SET offset=?,updated=? WHERE id=?').run(offset+bytes.length,Date.now(),id);
        sql.exec('COMMIT');
        return offset+bytes.length;
      }catch(error){sql.exec('ROLLBACK');throw error;}
    },
    finishTransferUpload(owner,id){
      const existing=sql.prepare('SELECT 1 FROM privateTransfers WHERE id=? AND sender=?').get(id,owner);
      if(existing)return true;
      const row=sql.prepare('SELECT * FROM transferUploads WHERE sender=? AND id=?').get(owner,id);
      if(!row||row.offset!==row.size)return false;
      const chunks=sql.prepare('SELECT bytes FROM transferUploadChunks WHERE upload=? ORDER BY offset').all(id);
      sql.exec('BEGIN IMMEDIATE');
      try{
        const saved=this.addTransfer({...row,bytes:Buffer.concat(chunks.map(chunk=>chunk.bytes),row.size)});
        if(saved)sql.prepare('DELETE FROM transferUploads WHERE id=?').run(id);
        sql.exec('COMMIT');
        return saved;
      }catch(error){sql.exec('ROLLBACK');throw error;}
    },
    listTransfers(owner){
      return sql.prepare('SELECT id,sender,recipient,name,size,created,received FROM privateTransfers WHERE sender=? OR recipient=? ORDER BY created DESC LIMIT 100').all(owner,owner);
    },
    addTransfer({id,sender,recipient,name,bytes}){
      const used=sql.prepare('SELECT coalesce(sum(size),0) AS bytes FROM privateTransfers WHERE sender=? OR recipient=?');
      if([sender,recipient].some(user=>used.get(user,user).bytes+bytes.length>64*1024*1024))return false;
      if(sql.prepare('SELECT count(*) AS count FROM privateTransfers').get().count>=256)return false;
      sql.prepare('INSERT INTO privateTransfers VALUES(?,?,?,?,?,?,NULL,?)').run(id,sender,recipient,name,bytes.length,Date.now(),bytes);
      return true;
    },
    transferMeta:(id,owner)=>sql.prepare('SELECT id,sender,recipient,name,size,created,received FROM privateTransfers WHERE id=? AND (sender=? OR recipient=?)').get(id,owner,owner),
    transferBytes:(id,recipient)=>sql.prepare('SELECT bytes FROM privateTransfers WHERE id=? AND recipient=?').get(id,recipient)?.bytes,
    acknowledgeTransfer:(id,recipient)=>sql.prepare('UPDATE privateTransfers SET received=coalesce(received,?) WHERE id=? AND recipient=?').run(Date.now(),id,recipient),
    removeTransfer:(id,owner)=>sql.prepare('DELETE FROM privateTransfers WHERE id=? AND (sender=? OR recipient=?)').run(id,owner,owner),
    saveDeviceCatalog(owner,source,label,files){
      const existing=sql.prepare('SELECT 1 FROM deviceCatalog WHERE owner=? AND source=?').get(owner,source);
      if(!existing&&sql.prepare('SELECT count(*) AS total FROM deviceCatalog WHERE owner=?').get(owner).total>=12)return false;
      sql.prepare('INSERT INTO deviceCatalog VALUES(?,?,?,?,?) ON CONFLICT(owner,source) DO UPDATE SET label=excluded.label,files=excluded.files,updated=excluded.updated').run(owner,source,label,JSON.stringify(files),Date.now());
      return true;
    },
    deviceCatalog:owner=>sql.prepare('SELECT source,label,files,updated FROM deviceCatalog WHERE owner=? ORDER BY updated DESC').all(owner),
    forgetDeviceCatalog:(owner,source)=>sql.prepare('DELETE FROM deviceCatalog WHERE owner=? AND source=?').run(owner,source),
    playbackResume:owner=>Object.fromEntries(sql.prepare('SELECT item,seconds FROM playbackResume WHERE owner=?').all(owner).map(row=>[row.item,row.seconds])),
    savePlaybackResume(owner,item,seconds){
      sql.prepare('INSERT INTO playbackResume VALUES(?,?,?) ON CONFLICT(owner,item) DO UPDATE SET seconds=excluded.seconds').run(owner,item,seconds);
    },
    mediaShares:mediaShareStore(sql),
    serverId: sql.prepare("SELECT value FROM serverMetadata WHERE key='serverId'").get().value,
    link,
    matrixRevocations,
    messagingIdentity:id=>sql.prepare('SELECT matrixUserId FROM matrixAccounts WHERE userId=?').get(id)?.matrixUserId,
    matrixManagedDevices,
    scheduledAccess(account,actor,room){
      const row=sql.prepare("SELECT lowId,highId FROM matrixConversations WHERE status='ready' AND roomId=? AND (lowId=? OR highId=?)").get(room,account,account);
      if(!row)return null;
      const peer=row.lowId===account?row.highId:row.lowId;
      const active=sql.prepare(`SELECT b.matrixUserId,b.matrixDeviceId,b.publicKeys,b.linkDeviceId
        FROM matrixBindings b JOIN linkDevices d ON b.linkDeviceId=d.id AND b.userId=d.userId
        WHERE b.userId=? AND b.expiresAt>? AND d.revokedAt IS NULL ORDER BY b.matrixDeviceId`);
      const own=active.all(account,Date.now()).find(d=>d.linkDeviceId===actor);
      const others=active.all(peer,Date.now());
      if(!own||!others.length||!matrixBindings.permitsMatrixPeer(account,others[0].matrixUserId))return null;
      return {sender:own.matrixUserId,recipient:others[0].matrixUserId,own,others};
    },
    matrixBindings,
    matrixConversations:matrixConversationStore(sql,matrixBindings),
    privateStore: privateStore(sql),
    cover(sender,recipient,payload,views){
      sql.prepare('DELETE FROM coveredMessages WHERE expires<=? OR remaining=0').run(Date.now());
      if(sql.prepare('SELECT count(*) AS n FROM coveredMessages WHERE sender=?').get(sender).n>=256)return null;
      const id=randomBytes(24).toString('hex');
      sql.prepare('INSERT INTO coveredMessages VALUES(?,?,?,?,?,?)').run(id,sender,recipient,payload,views,Date.now()+7*86400000);
      return id;
    },
    reveal:(id,sender,recipient)=>sql.prepare('UPDATE coveredMessages SET remaining=remaining-1 WHERE id=? AND sender=? AND recipient=? AND remaining>0 AND expires>? RETURNING payload,remaining').get(id,sender,recipient,Date.now()),
    acceptedContact: (a,b) => { const [low,high]=[a,b].sort(); return !!sql.prepare("SELECT 1 FROM contacts WHERE lowId=? AND highId=? AND status='accepted'").get(low,high); },
    savePrivacy: (id,profile,username,requests) => sql.prepare('UPDATE users SET profileVisibility=?,usernameVisibility=?,allowContactRequests=? WHERE id=?').run(profile,username,Number(requests),id),
    cancelContact: (a,b) => { const [low,high]=[a,b].sort(); return sql.prepare("DELETE FROM contacts WHERE lowId=? AND highId=? AND requesterId=? AND status='pending'").run(low,high,a); },
    removeContact: (a,b) => { const [low,high]=[a,b].sort(); return sql.prepare("DELETE FROM contacts WHERE lowId=? AND highId=? AND status='accepted'").run(low,high); },
    health: () => ({ schemaVersion: sql.prepare("PRAGMA user_version").get().user_version, accessible: sql.prepare("SELECT 1 AS ok").get().ok === 1 }),
    blocked: (a, b) => !!sql.prepare('SELECT 1 FROM blocks WHERE (blockerId = ? AND blockedId = ?) OR (blockerId = ? AND blockedId = ?)').get(a, b, b, a),
    contacts: userId => sql.prepare('SELECT * FROM contacts WHERE lowId = ? OR highId = ?').all(userId, userId),
    blocks: userId => sql.prepare('SELECT blockedId FROM blocks WHERE blockerId = ?').all(userId),
    requestContact(a, b) {
      const [low, high] = [a, b].sort();
      sql.prepare("INSERT INTO contacts VALUES (?, ?, ?, 'pending') ON CONFLICT(lowId,highId) DO NOTHING").run(low, high, a);
    },
    respondContact(a, b, accept) {
      const [low, high] = [a, b].sort();
      return accept ? sql.prepare("UPDATE contacts SET status = 'accepted' WHERE lowId = ? AND highId = ? AND requesterId != ? AND status = 'pending'").run(low, high, a) : sql.prepare("DELETE FROM contacts WHERE lowId = ? AND highId = ? AND requesterId != ? AND status = 'pending'").run(low, high, a);
    },
    block(a, b, enabled) {
      if (!enabled) return sql.prepare('DELETE FROM blocks WHERE blockerId = ? AND blockedId = ?').run(a, b);
      const [low, high] = [a, b].sort();
      sql.exec('BEGIN IMMEDIATE');
      try {
        sql.prepare('INSERT INTO blocks VALUES (?, ?) ON CONFLICT DO NOTHING').run(a, b);
        sql.prepare('DELETE FROM contacts WHERE lowId = ? AND highId = ?').run(low, high);
        sql.exec('COMMIT');
      } catch (error) { sql.exec('ROLLBACK'); throw error; }
    },
    preferences: userId => JSON.parse(sql.prepare('SELECT value FROM preferences WHERE userId = ?').get(userId)?.value ?? '{}'),
    savePreferences: (userId, value) => sql.prepare('INSERT INTO preferences VALUES (?, ?) ON CONFLICT(userId) DO UPDATE SET value = excluded.value').run(userId, JSON.stringify(value)),
    audit: (userId, event, severity = 'info') => sql.prepare('INSERT INTO audit (userId, event, severity, createdAt) VALUES (?, ?, ?, ?)').run(userId, event, severity, Date.now()),
    auditPage: (userId,options) => auditEventPage(sql,userId,options),
    events: userId => sql.prepare('SELECT id, event, severity, createdAt FROM audit WHERE userId = ? ORDER BY id DESC LIMIT 100').all(userId),
    userById: id => userById.get(id),
    userByName: name => userByName.get(name),
    userByCode: code => sql.prepare("SELECT * FROM users WHERE lcCode = ?").get(code),
    addUser: u => sql.prepare("INSERT INTO users (id, username, displayName, salt, hash, lcCode, role, status, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(u.id, u.username, u.displayName, u.salt, u.hash, allocateCode(), u.role === 'admin' ? 'admin' : 'user', ['active','pending','disabled'].includes(u.status) ? u.status : 'active', Date.now()),
    recordLogin: (userId, now = Date.now()) => sql.prepare('UPDATE users SET lastLoginAt=? WHERE id=?').run(now, userId),
    sessionUser: (hash, now) => sql.prepare("SELECT users.* FROM users JOIN sessions ON users.id = sessions.userId WHERE sessions.hash = ? AND sessions.expiresAt > ? AND users.status = 'active'").get(hash, now),
    hasAdmin: () => !!sql.prepare("SELECT 1 FROM users WHERE role='admin' LIMIT 1").get(),
    hostOwner: () => sql.prepare("SELECT value FROM serverMetadata WHERE key='hostOwner'").get()?.value,
    hostLibraryEnabled: id => sql.prepare("SELECT value FROM serverMetadata WHERE key=?").get('library:'+id)?.value==='1',
    getMetadata: key => sql.prepare("SELECT value FROM serverMetadata WHERE key=?").get(key)?.value ?? null,
    setMetadata: (key, value) => sql.prepare("INSERT OR REPLACE INTO serverMetadata(key,value) VALUES (?,?)").run(key, String(value)),
    setHostLibrary(id,enabled) {
      sql.prepare("INSERT OR REPLACE INTO serverMetadata(key,value) VALUES (?,?)").run('library:'+id,enabled?'1':'0');
    },
    issueHostTicket() {
      if (this.hasAdmin()) return null;
      const ticket = randomBytes(32).toString('hex');
      const digest = createHash('sha256').update(ticket).digest('hex');
      sql.prepare("INSERT OR REPLACE INTO serverMetadata (key,value) VALUES ('hostSetup',?)").run(JSON.stringify({digest,expires:Date.now()+900000}));
      return ticket;
    },
    validHostTicket(ticket) {
      if (typeof ticket !== 'string' || !/^[0-9a-f]{64}$/.test(ticket) || this.hasAdmin()) return false;
      const row = sql.prepare("SELECT value FROM serverMetadata WHERE key='hostSetup'").get();
      if (!row) return false;
      const saved = JSON.parse(row.value);
      return saved.expires > Date.now() && saved.digest === createHash('sha256').update(ticket).digest('hex');
    },
    createFirstAdmin(account, setup = null) {
      sql.exec('BEGIN IMMEDIATE');
      try {
        if (sql.prepare("SELECT 1 FROM users WHERE role='admin' LIMIT 1").get()) throw new Error('An administrator already exists. Use account recovery.');
        if (this.userByName(account.username)) throw new Error('Username already in use. Choose a new username.');
        if (setup) {
          if (!this.validHostTicket(setup.ticket)) throw Object.assign(new Error('Host authorization expired. Reopen Locat Server.'), {status:403});
          const put = sql.prepare("INSERT OR REPLACE INTO serverMetadata(key,value) VALUES (?,?)");
          put.run('serverName',setup.serverName);
          put.run('registrationMode',setup.registrationMode);
        }
        sql.exec("DELETE FROM serverMetadata WHERE key='hostSetup'");
        this.addUser({...account, role:'admin', status:'active'});
        sql.prepare("INSERT OR REPLACE INTO serverMetadata(key,value) VALUES ('hostOwner',?)").run(account.id);
        this.audit(account.id, setup ? 'host.admin.created' : 'cli.admin.created', 'warn');
        sql.exec('COMMIT');
      } catch (error) { sql.exec('ROLLBACK'); throw error; }
    },
    adminActiveCount: () => sql.prepare("SELECT COUNT(*) AS n FROM users WHERE role='admin' AND status='active'").get().n,
    adminUsers(now = Date.now()) {
      return sql.prepare(`SELECT u.id, u.username, u.displayName, u.lcCode, u.role, u.status, u.createdAt, u.lastLoginAt, u.mustChangePassword,
        (SELECT COUNT(*) FROM sessions s WHERE s.userId = u.id AND s.expiresAt > ?) AS sessions,
        (SELECT COUNT(*) FROM linkDevices d WHERE d.userId = u.id AND d.revokedAt IS NULL) AS devices
        FROM users u ORDER BY CASE u.status WHEN 'pending' THEN 0 WHEN 'active' THEN 1 ELSE 2 END, u.role DESC, u.createdAt ASC`).all(now).map(r => ({ ...r, mustChangePassword: Boolean(r.mustChangePassword) }));
    },
    adminSetUserStatus(userId, status, now = Date.now()) {
      if (!['active','pending','disabled'].includes(status)) throw Object.assign(new Error('Invalid account status'), { status: 400 });
      sql.exec('BEGIN IMMEDIATE');
      try {
        const target = sql.prepare('SELECT id, role, status FROM users WHERE id=?').get(userId);
        if (!target) throw Object.assign(new Error('User not found'), { status: 404 });
        if (target.role === 'admin' && target.status === 'active' && status !== 'active') {
          const admins = sql.prepare("SELECT COUNT(*) AS n FROM users WHERE role='admin' AND status='active'").get().n;
          if (admins <= 1) throw Object.assign(new Error('Cannot disable the last active administrator'), { status: 409 });
        }
        sql.prepare('UPDATE users SET status=? WHERE id=?').run(status, userId);
        if (status !== 'active') {
          sql.prepare('UPDATE matrixBindings SET expiresAt=0 WHERE userId=?').run(userId);
          sql.prepare('DELETE FROM sessions WHERE userId=?').run(userId);
        }
        sql.exec('COMMIT');
        return sql.prepare('SELECT id, username, displayName, lcCode, role, status, createdAt, lastLoginAt FROM users WHERE id=?').get(userId);
      } catch (error) { sql.exec('ROLLBACK'); throw error; }
    },
    adminSetUserRole(userId, role) {
      if (!['user','admin'].includes(role)) throw Object.assign(new Error('Invalid role'), { status: 400 });
      sql.exec('BEGIN IMMEDIATE');
      try {
        const target = sql.prepare('SELECT id, role, status FROM users WHERE id=?').get(userId);
        if (!target) throw Object.assign(new Error('User not found'), { status: 404 });
        if (target.role === 'admin' && target.status === 'active' && role !== 'admin') {
          const admins = sql.prepare("SELECT COUNT(*) AS n FROM users WHERE role='admin' AND status='active'").get().n;
          if (admins <= 1) throw Object.assign(new Error('Cannot demote the last active administrator'), { status: 409 });
        }
        sql.prepare('UPDATE users SET role=? WHERE id=?').run(role, userId);
        sql.exec('COMMIT');
        return sql.prepare('SELECT id, username, displayName, lcCode, role, status, createdAt, lastLoginAt FROM users WHERE id=?').get(userId);
      } catch (error) { sql.exec('ROLLBACK'); throw error; }
    },
    adminRevokeUserSessions(userId) {
      sql.exec('BEGIN IMMEDIATE');
      try {
        const target = sql.prepare('SELECT id FROM users WHERE id=?').get(userId);
        if (!target) throw Object.assign(new Error('User not found'), { status: 404 });
        sql.prepare('UPDATE matrixBindings SET expiresAt=0 WHERE userId=?').run(userId);
        const changes = sql.prepare('DELETE FROM sessions WHERE userId=?').run(userId).changes;
        sql.exec('COMMIT');
        return changes;
      } catch (error) { sql.exec('ROLLBACK'); throw error; }
    },
    adminResetPassword(userId, salt, hash, { mustChangePassword = false } = {}) {
      sql.exec('BEGIN IMMEDIATE');
      try {
        const target = sql.prepare('SELECT id FROM users WHERE id=?').get(userId);
        if (!target) throw Object.assign(new Error('User not found'), { status: 404 });
        sql.prepare('UPDATE users SET salt=?, hash=?, mustChangePassword=? WHERE id=?').run(salt, hash, mustChangePassword ? 1 : 0, userId);
        sql.prepare('UPDATE matrixBindings SET expiresAt=0 WHERE userId=?').run(userId);
        sql.prepare('DELETE FROM sessions WHERE userId=?').run(userId);
        sql.exec('COMMIT');
      } catch (error) { sql.exec('ROLLBACK'); throw error; }
    },
    adminDevices(userId) {
      if (userId) {
        return sql.prepare('SELECT d.id, d.userId, u.username, d.name, d.platform, d.createdAt, d.lastSeenAt FROM linkDevices d JOIN users u ON u.id=d.userId WHERE d.revokedAt IS NULL AND d.userId=? ORDER BY d.createdAt DESC LIMIT 200').all(userId);
      }
      return sql.prepare('SELECT d.id, d.userId, u.username, d.name, d.platform, d.createdAt, d.lastSeenAt FROM linkDevices d JOIN users u ON u.id=d.userId WHERE d.revokedAt IS NULL ORDER BY d.createdAt DESC LIMIT 200').all();
    },
    adminRevokeDevice(deviceId, now = Date.now()) {
      const id = Number(deviceId);
      if (!Number.isSafeInteger(id) || id <= 0) throw Object.assign(new Error('Invalid device ID'), { status: 400 });
      sql.exec('BEGIN IMMEDIATE');
      try {
        const device = sql.prepare('SELECT id, userId, name FROM linkDevices WHERE id=? AND revokedAt IS NULL').get(id);
        if (!device) throw Object.assign(new Error('Device not found or already revoked'), { status: 404 });
        sql.prepare('UPDATE linkDevices SET revokedAt=? WHERE id=?').run(now, id);
        sql.prepare('UPDATE matrixBindings SET expiresAt=0 WHERE linkDeviceId=?').run(id);
        sql.exec('COMMIT');
        return device;
      } catch (error) { sql.exec('ROLLBACK'); throw error; }
    },
    adminFailedLoginSummary(sinceMs = Date.now() - 24 * 60 * 60 * 1000) {
      const rows = sql.prepare("SELECT a.userId, u.username, a.event, COUNT(*) AS count, MAX(a.createdAt) AS lastAt FROM audit a LEFT JOIN users u ON u.id=a.userId WHERE a.createdAt >= ? AND a.event IN ('login.failed','login.blocked.pending','login.blocked.disabled','login.admin_denied','admin.reauth.failed') GROUP BY a.userId, a.event ORDER BY lastAt DESC LIMIT 50").all(sinceMs);
      const total = rows.reduce((sum, r) => sum + Number(r.count ?? 0), 0);
      return { total, sinceMs, byEvent: rows.map(r => ({ userId: r.userId, username: r.username, event: r.event, count: Number(r.count ?? 0), lastAt: r.lastAt })) };
    },
    adminStats(now = Date.now()) {
      const userCounts = sql.prepare("SELECT COUNT(*) AS total, SUM(status='active') AS active, SUM(status='pending') AS pending, SUM(status='disabled') AS disabled, SUM(role='admin' AND status='active') AS admins FROM users").get();
      return {
        users: { total: Number(userCounts.total ?? 0), active: Number(userCounts.active ?? 0), pending: Number(userCounts.pending ?? 0), disabled: Number(userCounts.disabled ?? 0), admins: Number(userCounts.admins ?? 0) },
        sessions: sql.prepare('SELECT COUNT(*) AS n FROM sessions WHERE expiresAt>?').get(now).n,
        devices: sql.prepare('SELECT COUNT(*) AS n FROM linkDevices WHERE revokedAt IS NULL').get().n,
        auditEvents: sql.prepare('SELECT COUNT(*) AS n FROM audit').get().n,
        envelopesQueued: sql.prepare('SELECT COUNT(*) AS n FROM envelopes').get().n,
        privateObjects: sql.prepare('SELECT COUNT(*) AS n FROM privateObjects').get().n,
      };
    },
    adminAuditList({ userId, severity, event, limit = 100 } = {}) {
      const cap = Math.max(1, Math.min(250, Number(limit) || 100));
      const where = [];
      const params = [];
      if (userId) { where.push('a.userId = ?'); params.push(String(userId)); }
      if (severity && ['info','warn','critical'].includes(severity)) { where.push('a.severity = ?'); params.push(severity); }
      if (event) { where.push('a.event LIKE ?'); params.push(`${String(event).slice(0, 64)}%`); }
      const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
      return sql.prepare(`SELECT a.id, a.userId, u.username, a.event, a.severity, a.createdAt FROM audit a LEFT JOIN users u ON u.id = a.userId ${clause} ORDER BY a.id DESC LIMIT ?`).all(...params, cap);
    },
    getServerSettings() {
      const keys = ['serverName','registrationMode','bannerMessage','minPasswordLength','maintenanceMode','sessionTimeoutHours','vaultQuotaMb','enableLanDiscovery','enableWol','enablePlexBridge','allowLocalMode'];
      const rows = sql.prepare(`SELECT key, value FROM serverMetadata WHERE key IN (${keys.map(() => '?').join(',')})`).all(...keys);
      const map = new Map(rows.map(r => [r.key, r.value]));
      const reg = map.get('registrationMode');
      const minLen = Number(map.get('minPasswordLength'));
      const timeoutH = Number(map.get('sessionTimeoutHours'));
      const quotaMb = Number(map.get('vaultQuotaMb'));
      return {
        serverName: map.get('serverName') || 'Locat Home Server',
        registrationMode: ['open','approval','invite','closed'].includes(reg) ? reg : 'open',
        bannerMessage: map.get('bannerMessage') || '',
        minPasswordLength: Number.isInteger(minLen) && minLen >= 8 && minLen <= 64 ? minLen : 8,
        maintenanceMode: map.get('maintenanceMode') === '1',
        sessionTimeoutHours: Number.isInteger(timeoutH) && timeoutH >= 1 && timeoutH <= 720 ? timeoutH : 168,
        vaultQuotaMb: Number.isInteger(quotaMb) && quotaMb >= 10 && quotaMb <= 102400 ? quotaMb : 512,
        enableLanDiscovery: map.get('enableLanDiscovery') !== '0',
        enableWol: map.get('enableWol') !== '0',
        enablePlexBridge: map.get('enablePlexBridge') !== '0',
        allowLocalMode: map.get('allowLocalMode') !== '0',
      };
    },
    saveServerSettings(patch) {
      const upsert = sql.prepare('INSERT INTO serverMetadata (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
      sql.exec('BEGIN IMMEDIATE');
      try {
        if (typeof patch.serverName === 'string') {
          const name = patch.serverName.trim().slice(0, 60);
          if (name) upsert.run('serverName', name);
        }
        if (patch.registrationMode !== undefined) {
          if (!['open','approval','invite','closed'].includes(patch.registrationMode)) throw Object.assign(new Error('Invalid registration mode'), { status: 400 });
          upsert.run('registrationMode', patch.registrationMode);
        }
        if (typeof patch.bannerMessage === 'string') upsert.run('bannerMessage', patch.bannerMessage.trim().slice(0, 240));
        if (patch.minPasswordLength !== undefined) {
          const n = Number(patch.minPasswordLength);
          if (!Number.isInteger(n) || n < 8 || n > 64) throw Object.assign(new Error('Minimum password length must be 8–64'), { status: 400 });
          upsert.run('minPasswordLength', String(n));
        }
        if (patch.sessionTimeoutHours !== undefined) {
          const n = Number(patch.sessionTimeoutHours);
          if (!Number.isInteger(n) || n < 1 || n > 720) throw Object.assign(new Error('Session timeout must be 1–720 hours'), { status: 400 });
          upsert.run('sessionTimeoutHours', String(n));
        }
        if (patch.vaultQuotaMb !== undefined) {
          const n = Number(patch.vaultQuotaMb);
          if (!Number.isInteger(n) || n < 10 || n > 102400) throw Object.assign(new Error('Vault quota must be 10–102400 MB'), { status: 400 });
          upsert.run('vaultQuotaMb', String(n));
        }
        for (const key of ['maintenanceMode','enableLanDiscovery','enableWol','enablePlexBridge','allowLocalMode']) {
          if (typeof patch[key] === 'boolean') upsert.run(key, patch[key] ? '1' : '0');
        }
        sql.exec('COMMIT');
      } catch (error) { sql.exec('ROLLBACK'); throw error; }
      const keys = ['serverName','registrationMode','bannerMessage','minPasswordLength','maintenanceMode','sessionTimeoutHours','vaultQuotaMb','enableLanDiscovery','enableWol','enablePlexBridge','allowLocalMode'];
      const map = new Map(sql.prepare(`SELECT key, value FROM serverMetadata WHERE key IN (${keys.map(() => '?').join(',')})`).all(...keys).map(r => [r.key, r.value]));
      const minLen = Number(map.get('minPasswordLength'));
      const timeoutH = Number(map.get('sessionTimeoutHours'));
      const quotaMb = Number(map.get('vaultQuotaMb'));
      return {
        serverName: map.get('serverName') || 'Locat Home Server',
        registrationMode: ['open','approval','invite','closed'].includes(map.get('registrationMode')) ? map.get('registrationMode') : 'open',
        bannerMessage: map.get('bannerMessage') || '',
        minPasswordLength: Number.isInteger(minLen) && minLen >= 8 && minLen <= 64 ? minLen : 8,
        maintenanceMode: map.get('maintenanceMode') === '1',
        sessionTimeoutHours: Number.isInteger(timeoutH) && timeoutH >= 1 && timeoutH <= 720 ? timeoutH : 168,
        vaultQuotaMb: Number.isInteger(quotaMb) && quotaMb >= 10 && quotaMb <= 102400 ? quotaMb : 512,
        enableLanDiscovery: map.get('enableLanDiscovery') !== '0',
        enableWol: map.get('enableWol') !== '0',
        enablePlexBridge: map.get('enablePlexBridge') !== '0',
        allowLocalMode: map.get('allowLocalMode') !== '0',
      };
    },
    createInvite({ codeHash, label, createdBy, maxUses = 1, expiresAt, now = Date.now() }) {
      sql.prepare('INSERT INTO inviteCodes (codeHash, label, createdBy, maxUses, uses, expiresAt, revokedAt, createdAt) VALUES (?, ?, ?, ?, 0, ?, NULL, ?)').run(codeHash, String(label || 'Invite').slice(0, 60), createdBy ?? null, Math.max(1, Math.min(100, Number(maxUses) || 1)), expiresAt, now);
    },
    listInvites() {
      return sql.prepare('SELECT substr(codeHash, 1, 12) AS id, codeHash, label, maxUses, uses, expiresAt, revokedAt, createdAt FROM inviteCodes ORDER BY createdAt DESC LIMIT 50').all().map(r => ({ id: r.id, label: r.label, maxUses: r.maxUses, uses: r.uses, expiresAt: r.expiresAt, revokedAt: r.revokedAt, createdAt: r.createdAt }));
    },
    revokeInviteByPrefix(prefix) {
      if (!/^[a-f0-9]{12}$/.test(prefix)) return 0;
      return sql.prepare('UPDATE inviteCodes SET revokedAt=? WHERE substr(codeHash,1,12)=? AND revokedAt IS NULL').run(Date.now(), prefix).changes;
    },
    consumeInvite(codeHash, now = Date.now()) {
      sql.exec('BEGIN IMMEDIATE');
      try {
        const row = sql.prepare('SELECT codeHash, maxUses, uses, expiresAt, revokedAt FROM inviteCodes WHERE codeHash=?').get(codeHash);
        if (!row || row.revokedAt !== null || row.expiresAt <= now || row.uses >= row.maxUses) {
          sql.exec('ROLLBACK');
          return false;
        }
        sql.prepare('UPDATE inviteCodes SET uses=uses+1 WHERE codeHash=?').run(codeHash);
        sql.exec('COMMIT');
        return true;
      } catch (error) { sql.exec('ROLLBACK'); throw error; }
    },
    listCalendarEvents: userId => sql.prepare('SELECT id, title, description, startsAt, category, completed, createdAt FROM calendarEvents WHERE userId=? ORDER BY completed ASC, startsAt ASC LIMIT 200').all(userId).map(r => ({ ...r, completed: Boolean(r.completed) })),
    createCalendarEvent: e => { const now = Date.now(); sql.prepare('INSERT INTO calendarEvents (id, userId, title, description, startsAt, category, completed, createdAt) VALUES (?, ?, ?, ?, ?, ?, 0, ?)').run(e.id, e.userId, e.title, e.description, e.startsAt, e.category, now); return { ...e, completed: false, createdAt: now }; },
    toggleCalendarEvent: (userId, id, completed) => sql.prepare('UPDATE calendarEvents SET completed=? WHERE userId=? AND id=?').run(completed ? 1 : 0, userId, id).changes > 0,
    deleteCalendarEvent: (userId, id) => sql.prepare('DELETE FROM calendarEvents WHERE userId=? AND id=?').run(userId, id).changes > 0,
    listWorkspaceItems: userId => sql.prepare('SELECT id, kind, title, body, status, createdAt, updatedAt FROM workspaceItems WHERE userId=? ORDER BY updatedAt DESC LIMIT 200').all(userId),
    createWorkspaceItem: w => { const now = Date.now(); sql.prepare('INSERT INTO workspaceItems (id, userId, kind, title, body, status, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(w.id, w.userId, w.kind, w.title, w.body, w.status, now, now); return { ...w, createdAt: now, updatedAt: now }; },
    updateWorkspaceItem: (userId, id, patch) => {
      const existing = sql.prepare('SELECT id, title, body, status FROM workspaceItems WHERE userId=? AND id=?').get(userId, id);
      if (!existing) return false;
      const title = typeof patch.title === 'string' && patch.title.trim() ? patch.title.trim().slice(0, 120) : existing.title;
      const body = typeof patch.body === 'string' ? patch.body.slice(0, 4000) : existing.body;
      const status = ['todo', 'doing', 'done'].includes(patch.status) ? patch.status : existing.status;
      return sql.prepare('UPDATE workspaceItems SET title=?, body=?, status=?, updatedAt=? WHERE userId=? AND id=?').run(title, body, status, Date.now(), userId, id).changes > 0;
    },
    deleteWorkspaceItem: (userId, id) => sql.prepare('DELETE FROM workspaceItems WHERE userId=? AND id=?').run(userId, id).changes > 0,
    listWebhooks: userId => sql.prepare('SELECT id, label, url, events, enabled, lastStatus, lastTriggeredAt, createdAt FROM webhooks WHERE userId=? ORDER BY createdAt DESC LIMIT 50').all(userId).map(r => ({ ...r, enabled: Boolean(r.enabled), events: JSON.parse(r.events || '[]') })),
    getWebhookOwned: (userId, id) => { const r = sql.prepare('SELECT * FROM webhooks WHERE userId=? AND id=?').get(userId, id); return r ? { ...r, events: JSON.parse(r.events || '[]') } : null; },
    createWebhook: w => sql.prepare('INSERT INTO webhooks (id, userId, label, url, events, secret, enabled, createdAt) VALUES (?, ?, ?, ?, ?, ?, 1, ?)').run(w.id, w.userId, w.label, w.url, JSON.stringify(w.events), w.secret, Date.now()),
    recordWebhookResult: (userId, id, status) => sql.prepare('UPDATE webhooks SET lastStatus=?, lastTriggeredAt=? WHERE userId=? AND id=?').run(String(status).slice(0, 80), Date.now(), userId, id),
    deleteWebhook: (userId, id) => sql.prepare('DELETE FROM webhooks WHERE userId=? AND id=?').run(userId, id).changes > 0,
    listShareLinks: userId => sql.prepare('SELECT id, mediaId, label, maxDownloads, downloads, expiresAt, revokedAt, createdAt FROM shareLinks WHERE userId=? ORDER BY createdAt DESC LIMIT 50').all(userId),
    createShareLink: s => sql.prepare('INSERT INTO shareLinks (id, tokenHash, userId, mediaId, label, maxDownloads, downloads, expiresAt, revokedAt, createdAt) VALUES (?, ?, ?, ?, ?, ?, 0, ?, NULL, ?)').run(s.id, s.tokenHash, s.userId, s.mediaId, s.label, s.maxDownloads, s.expiresAt, Date.now()),
    consumeShareLink: (tokenHash, now = Date.now()) => {
      sql.exec('BEGIN IMMEDIATE');
      try {
        const row = sql.prepare('SELECT id, userId, mediaId, maxDownloads, downloads, expiresAt, revokedAt FROM shareLinks WHERE tokenHash=?').get(tokenHash);
        if (!row || row.revokedAt !== null || row.expiresAt <= now || row.downloads >= row.maxDownloads) { sql.exec('ROLLBACK'); return null; }
        sql.prepare('UPDATE shareLinks SET downloads=downloads+1 WHERE id=?').run(row.id);
        sql.exec('COMMIT');
        return row;
      } catch (err) { sql.exec('ROLLBACK'); throw err; }
    },
    revokeShareLink: (userId, id) => sql.prepare('UPDATE shareLinks SET revokedAt=? WHERE userId=? AND id=? AND revokedAt IS NULL').run(Date.now(), userId, id).changes > 0,
    databasePath: file,
    addSession(hash, userId, expiresAt) {
      sql.exec('BEGIN IMMEDIATE');
      try {
        sql.prepare('DELETE FROM sessions WHERE expiresAt <= ?').run(Date.now());
        sql.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(hash, userId, expiresAt);
        sql.exec('COMMIT');
      } catch (error) { sql.exec('ROLLBACK'); throw error; }
    },
    sessions: (userId, now) => sql.prepare('SELECT hash AS id, expiresAt FROM sessions WHERE userId = ? AND expiresAt > ? ORDER BY expiresAt DESC').all(userId, now),
    revokeOwnedSession: (hash, userId) => sql.prepare('DELETE FROM sessions WHERE hash = ? AND userId = ?').run(hash, userId),
    revokeOtherSessions(userId,currentHash,expectedPasswordHash,now) {
      sql.exec('BEGIN IMMEDIATE');try {
        now??=Date.now();
        const current=sql.prepare('SELECT u.hash FROM users u JOIN sessions s ON s.userId=u.id WHERE u.id=? AND s.hash=? AND s.expiresAt>?').get(userId,currentHash,now);
        if(!current||current.hash!==expectedPasswordHash)throw Object.assign(new Error('Session or credentials changed; sign in again'),{status:401});
        sql.prepare('UPDATE matrixBindings SET expiresAt=0 WHERE userId=? AND sessionHash IN (SELECT hash FROM sessions WHERE userId=? AND hash<>? AND expiresAt>?)').run(userId,userId,currentHash,now);
        const revokedCount=sql.prepare('DELETE FROM sessions WHERE userId=? AND hash<>? AND expiresAt>?').run(userId,currentHash,now).changes;
        sql.prepare('INSERT INTO audit(userId,event,severity,createdAt) VALUES (?,?,?,?)').run(userId,'session.others.revoked','warn',now);
        sql.exec('COMMIT');return revokedCount;
      }catch(error){sql.exec('ROLLBACK');throw error;}
    },
    changePassword(userId, salt, hash, {sessionHash,expectedPasswordHash}, now) {
      sql.exec('BEGIN IMMEDIATE');
      try {
        now??=Date.now();
        const current=sql.prepare('SELECT u.hash FROM users u JOIN sessions s ON s.userId=u.id WHERE u.id=? AND s.hash=? AND s.expiresAt>?').get(userId,sessionHash,now);
        if(!current||current.hash!==expectedPasswordHash)throw Object.assign(new Error('Session or credentials changed; sign in again'),{status:401});
        sql.prepare('UPDATE users SET salt = ?, hash = ?, mustChangePassword = 0 WHERE id = ?').run(salt, hash, userId);
        sql.prepare('UPDATE matrixBindings SET expiresAt=0 WHERE userId=?').run(userId);
        sql.prepare('DELETE FROM sessions WHERE userId = ?').run(userId);
        sql.prepare('INSERT INTO audit(userId,event,severity,createdAt) VALUES (?,?,?,?)').run(userId,'password.changed','warn',now);
        sql.exec('COMMIT');
      } catch (error) { sql.exec('ROLLBACK'); throw error; }
    },
    closeOwnedAccount(userId, {sessionHash,expectedPasswordHash}, now) {
      sql.exec('BEGIN IMMEDIATE');
      try {
        now??=Date.now();
        const current=sql.prepare('SELECT u.hash, u.role, u.status FROM users u JOIN sessions s ON s.userId=u.id WHERE u.id=? AND s.hash=? AND s.expiresAt>?').get(userId,sessionHash,now);
        if(!current||current.hash!==expectedPasswordHash)throw Object.assign(new Error('Session or credentials changed; sign in again'),{status:401});
        if(current.role==='admin'&&current.status==='active'){
          const admins=sql.prepare("SELECT COUNT(*) AS n FROM users WHERE role='admin' AND status='active'").get().n;
          if(admins<=1)throw Object.assign(new Error('Cannot close the last active administrator account'),{status:409});
        }
        sql.prepare("UPDATE users SET status='disabled', bio='', displayName='Closed account' WHERE id=?").run(userId);
        sql.prepare('UPDATE matrixBindings SET expiresAt=0 WHERE userId=?').run(userId);
        sql.prepare('UPDATE linkDevices SET revokedAt=? WHERE userId=? AND revokedAt IS NULL').run(now,userId);
        sql.prepare('DELETE FROM sessions WHERE userId=?').run(userId);
        sql.prepare('INSERT INTO audit(userId,event,severity,createdAt) VALUES (?,?,?,?)').run(userId,'account.closed','warn',now);
        sql.exec('COMMIT');
      } catch (error) { sql.exec('ROLLBACK'); throw error; }
    },
    updateProfile: (userId, displayName, bio) => sql.prepare('UPDATE users SET displayName = ?, bio = ? WHERE id = ?').run(displayName, bio, userId),
    updateAvatar(userId, avatarDataUrl, now = Date.now()) {
      sql.prepare('UPDATE users SET avatarDataUrl = ? WHERE id = ?').run(avatarDataUrl, userId);
      sql.prepare('INSERT INTO audit (userId, event, severity, createdAt) VALUES (?, ?, ?, ?)').run(userId, avatarDataUrl ? 'profile.avatar.updated' : 'profile.avatar.removed', 'info', now);
    },
    mfaSecret: userId => {
      const row = sql.prepare('SELECT secret, enabled FROM userMfa WHERE userId = ?').get(userId);
      return row ? { secret: row.secret, enabled: Boolean(row.enabled) } : null;
    },
    mfaStatus: userId => {
      const row = sql.prepare('SELECT enabled FROM userMfa WHERE userId = ?').get(userId);
      return row ? { enabled: Boolean(row.enabled), pending: !row.enabled } : { enabled: false, pending: false };
    },
    mfaBeginSetup(userId, secret, now = Date.now()) {
      const existing = sql.prepare('SELECT enabled FROM userMfa WHERE userId = ?').get(userId);
      if (existing?.enabled) throw Object.assign(new Error('Two-factor authentication is already enabled'), { status: 409 });
      sql.prepare('INSERT INTO userMfa (userId, secret, enabled, createdAt, verifiedAt) VALUES (?, ?, 0, ?, NULL) ON CONFLICT(userId) DO UPDATE SET secret = excluded.secret, enabled = 0, createdAt = excluded.createdAt, verifiedAt = NULL').run(userId, secret, now);
    },
    mfaEnable(userId, now = Date.now()) {
      const res = sql.prepare('UPDATE userMfa SET enabled = 1, verifiedAt = ? WHERE userId = ? AND enabled = 0').run(now, userId);
      if (!res.changes) throw Object.assign(new Error('No pending two-factor setup found'), { status: 400 });
      sql.prepare('INSERT INTO audit (userId, event, severity, createdAt) VALUES (?, ?, ?, ?)').run(userId, 'mfa.totp.enabled', 'info', now);
    },
    mfaDisable(userId, now = Date.now()) {
      const res = sql.prepare('DELETE FROM userMfa WHERE userId = ?').run(userId);
      if (res.changes) sql.prepare('INSERT INTO audit (userId, event, severity, createdAt) VALUES (?, ?, ?, ?)').run(userId, 'mfa.totp.disabled', 'warn', now);
    },
    listPasskeys: userId => sql.prepare('SELECT id, label, alg, createdAt, lastUsedAt FROM passkeys WHERE userId = ? ORDER BY createdAt DESC').all(userId),
    getPasskey: id => sql.prepare('SELECT * FROM passkeys WHERE id = ?').get(id),
    addPasskey({ id, userId, label, publicKeySpki, alg, signCount = 0, createdAt = Date.now() }) {
      const count = sql.prepare('SELECT COUNT(*) AS n FROM passkeys WHERE userId = ?').get(userId).n;
      if (count >= 10) throw Object.assign(new Error('At most 10 passkeys are allowed per account'), { status: 400 });
      sql.prepare('INSERT INTO passkeys (id, userId, label, publicKeySpki, alg, signCount, createdAt, lastUsedAt) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)').run(id, userId, label, publicKeySpki, alg, signCount, createdAt);
      sql.prepare('INSERT INTO audit (userId, event, severity, createdAt) VALUES (?, ?, ?, ?)').run(userId, 'passkey.registered', 'info', createdAt);
    },
    touchPasskey(id, signCount, now = Date.now()) {
      sql.prepare('UPDATE passkeys SET signCount = ?, lastUsedAt = ? WHERE id = ?').run(signCount, now, id);
    },
    deletePasskey(id, userId, now = Date.now()) {
      const res = sql.prepare('DELETE FROM passkeys WHERE id = ? AND userId = ?').run(id, userId);
      if (res.changes) sql.prepare('INSERT INTO audit (userId, event, severity, createdAt) VALUES (?, ?, ?, ?)').run(userId, 'passkey.removed', 'warn', now);
      return res;
    },
    addCallLog({ id, callerId, calleeId, kind, status, createdAt }) {
      sql.prepare('INSERT INTO callLogs (id, callerId, calleeId, kind, status, createdAt, endedAt) VALUES (?, ?, ?, ?, ?, ?, NULL)').run(id, callerId, calleeId, kind, status, createdAt);
    },
    finishCallLog(id, status, endedAt) {
      sql.prepare('UPDATE callLogs SET status = ?, endedAt = ? WHERE id = ?').run(status, endedAt, id);
    },
    getCallLogStatus: id => sql.prepare('SELECT status FROM callLogs WHERE id = ?').get(id)?.status ?? null,
    listCallLogs: userId => sql.prepare('SELECT * FROM callLogs WHERE callerId = ? OR calleeId = ? ORDER BY createdAt DESC LIMIT 30').all(userId, userId),
    revokeSession: hash => sql.prepare('DELETE FROM sessions WHERE hash = ?').run(hash),
    inbox: (id, cursor) => sql.prepare('SELECT * FROM envelopes WHERE recipientId = ? AND sequence > ? ORDER BY sequence LIMIT 100').all(id, cursor),
    addEnvelope(m) {
      const result = sql.prepare('INSERT INTO envelopes (id, senderId, recipientId, ciphertext, nonce, algorithm, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?)').run(m.id, m.senderId, m.recipientId, m.ciphertext, m.nonce, m.algorithm, m.createdAt);
      return Number(result.lastInsertRowid);
    },
    async backupTo(destination) {
      return (await writeServerSnapshot(sql,destination)).destination;
    },
    close: () => sql.close(),
  };
}

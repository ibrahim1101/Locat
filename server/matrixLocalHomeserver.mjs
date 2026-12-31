import {scheduledDelivery} from './scheduledDelivery.mjs';
import {roomStorage} from './roomStorage.mjs';
import { createServer } from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, chmodSync } from "node:fs";
import { dirname, resolve } from "node:path";

function sendJson(res, status, data) {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(payload),
    "Cache-Control": "no-store",
  });
  res.end(payload);
}

function errJson(res, status, errcode, error) {
  sendJson(res, status, { errcode, error });
}

async function readJsonBody(req, maxBytes = 1048576) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) throw Object.assign(new Error("Payload too large"), { status: 413 });
    chunks.push(chunk);
  }
  if (!total) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function hashToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * Built-in zero-dependency Matrix Client-Server + Appservice homeserver backed by SQLite.
 * Enables managed E2EE messaging on Windows/desktop without external Python/Synapse/Docker.
 * Client-side cryptography remains 100% handled by @matrix-org/matrix-sdk-crypto-wasm.
 */
export async function startLocalMatrixHomeserver({ dbFile, serverName = "locat.local", serviceToken }) {
  const file = resolve(dbFile);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const sql = new DatabaseSync(file);
  try { chmodSync(file, 0o600); } catch { /* ignore on platforms without posix chmod */ }

  sql.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS mx_users (
      userId TEXT PRIMARY KEY,
      createdAt INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS mx_tokens (
      tokenHash TEXT PRIMARY KEY,
      userId TEXT NOT NULL,
      deviceId TEXT NOT NULL,
      createdAt INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS mx_devices (
      userId TEXT NOT NULL,
      deviceId TEXT NOT NULL,
      deviceKeys TEXT,
      updatedAt INTEGER NOT NULL,
      PRIMARY KEY (userId, deviceId)
    );
    CREATE TABLE IF NOT EXISTS mx_otks (
      userId TEXT NOT NULL,
      deviceId TEXT NOT NULL,
      keyId TEXT NOT NULL,
      keyJson TEXT NOT NULL,
      isFallback INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (userId, deviceId, keyId)
    );
    CREATE TABLE IF NOT EXISTS mx_cross_signing (
      userId TEXT PRIMARY KEY,
      masterKey TEXT,
      selfSigningKey TEXT,
      userSigningKey TEXT
    );
    CREATE TABLE IF NOT EXISTS mx_account_data (
      userId TEXT NOT NULL,
      type TEXT NOT NULL,
      content TEXT NOT NULL,
      seq INTEGER NOT NULL,
      PRIMARY KEY (userId, type)
    );
    CREATE TABLE IF NOT EXISTS mx_filters (
      userId TEXT NOT NULL,
      filterId TEXT NOT NULL,
      filterJson TEXT NOT NULL,
      PRIMARY KEY (userId, filterId)
    );
    CREATE TABLE IF NOT EXISTS mx_to_device (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      toUserId TEXT NOT NULL,
      toDeviceId TEXT NOT NULL,
      sender TEXT NOT NULL,
      type TEXT NOT NULL,
      content TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS mx_to_device_idx ON mx_to_device(toUserId, toDeviceId, seq);
    CREATE TABLE IF NOT EXISTS mx_rooms (
      roomId TEXT PRIMARY KEY,
      alias TEXT UNIQUE,
      createdAt INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS mx_room_members (
      roomId TEXT NOT NULL,
      userId TEXT NOT NULL,
      membership TEXT NOT NULL,
      PRIMARY KEY (roomId, userId)
    );
    CREATE TABLE IF NOT EXISTS mx_events (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      eventId TEXT NOT NULL UNIQUE,
      roomId TEXT NOT NULL,
      sender TEXT NOT NULL,
      type TEXT NOT NULL,
      stateKey TEXT,
      content TEXT NOT NULL,
      unsigned TEXT,
      txnId TEXT,
      originServerTs INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS mx_events_room ON mx_events(roomId, seq);
    CREATE UNIQUE INDEX IF NOT EXISTS mx_events_txn ON mx_events(roomId, sender, txnId) WHERE txnId IS NOT NULL;
    CREATE TABLE IF NOT EXISTS mx_device_changes (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      userId TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS mx_media (
      mediaId TEXT PRIMARY KEY,
      contentType TEXT NOT NULL,
      bytes BLOB NOT NULL,
      createdAt INTEGER NOT NULL
    );
  `);

  if(!sql.prepare('PRAGMA table_info(mx_media)').all().some(c=>c.name==='expires'))sql.exec('ALTER TABLE mx_media ADD COLUMN expires INTEGER');
  sql.exec('CREATE INDEX IF NOT EXISTS mx_expiry ON mx_media(expires)');
  const pruneMedia=()=>sql.prepare('DELETE FROM mx_media WHERE expires<=?').run(Date.now());
  pruneMedia();
  const storage=roomStorage(sql);
  const cleanup=setInterval(()=>{pruneMedia();storage.purge();},30000);cleanup.unref();
  const waiters = new Set();
  function notifyWaiters() {
    for (const wake of [...waiters]) {
      waiters.delete(wake);
      wake();
    }
  }

  sql.exec("CREATE TABLE IF NOT EXISTS syncFloor(id INTEGER PRIMARY KEY,seq INTEGER);INSERT OR IGNORE INTO syncFloor VALUES(1,0);CREATE TRIGGER IF NOT EXISTS eventFloor BEFORE DELETE ON mx_events BEGIN UPDATE syncFloor SET seq=max(seq,OLD.seq) WHERE id=1;END;");
  storage.purge();
  function currentSeq() {
    const e = sql.prepare("SELECT COALESCE(MAX(seq), 0) AS m FROM mx_events").get().m;
    const t = sql.prepare("SELECT COALESCE(MAX(seq), 0) AS m FROM mx_to_device").get().m;
    const d = sql.prepare("SELECT COALESCE(MAX(seq), 0) AS m FROM mx_device_changes").get().m;
    const a = sql.prepare("SELECT COALESCE(MAX(seq), 0) AS m FROM mx_account_data").get().m;
    return Math.max(e,t,d,a,sql.prepare("SELECT seq FROM syncFloor WHERE id=1").get().seq);
  }

  // All four streams share one /sync cursor. Allocate immediately before each synchronous write.
  function nextSyncSeq() {
    return currentSeq() + 1;
  }

  function authToken(req) {
    const h = req.headers.authorization ?? "";
    if (!h.startsWith("Bearer ")) return null;
    return h.slice(7).trim();
  }

  function sessionFor(req) {
    const token = authToken(req);
    if (!token) return null;
    return sql.prepare("SELECT userId, deviceId FROM mx_tokens WHERE tokenHash = ?").get(hashToken(token)) ?? null;
  }

  function isServiceAuth(req) {
    const token = authToken(req);
    return Boolean(token && serviceToken && token === serviceToken);
  }

  function formatEvent(row) {
    const ev = {
      event_id: row.eventId,
      room_id: row.roomId,
      sender: row.sender,
      type: row.type,
      content: JSON.parse(row.content),
      origin_server_ts: row.originServerTs,
    };
    if (row.stateKey !== null) ev.state_key = row.stateKey;
    if (row.unsigned) ev.unsigned = JSON.parse(row.unsigned);
    return ev;
  }

  function insertEvent({ roomId, sender, type, stateKey = null, content, txnId = null, deliveryId = null, deliveryExpiry = null }) {
    const now = Date.now();
    const eventId = "$" + randomBytes(16).toString("hex");
    const unsigned = txnId ? JSON.stringify({ transaction_id: txnId }) : null;
    if (txnId) {
      const existing = sql.prepare("SELECT eventId FROM mx_events WHERE roomId = ? AND sender = ? AND txnId = ?").get(roomId, sender, txnId);
      if (existing) return existing.eventId;
    }
    sql.exec('BEGIN IMMEDIATE');
    try{
    if(type==='m.room.encrypted')storage.record(roomId,eventId,now);
    if(deliveryId && deliveryExpiry!==null)sql.prepare('UPDATE storageExpiry SET until=min(until,?) WHERE event=? AND private=1').run(deliveryExpiry,eventId);
    sql.prepare(
      "INSERT INTO mx_events (seq, eventId, roomId, sender, type, stateKey, content, unsigned, txnId, originServerTs) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).run(nextSyncSeq(), eventId, roomId, sender, type, stateKey, JSON.stringify(content), unsigned, txnId, now);
    if (type === "m.room.member" && stateKey) {
      storage.clear(roomId);
      const membership = content?.membership ?? "leave";
      sql.prepare(
        "INSERT INTO mx_room_members (roomId, userId, membership) VALUES (?, ?, ?) ON CONFLICT(roomId, userId) DO UPDATE SET membership = excluded.membership"
      ).run(roomId, stateKey, membership);
    }
    if(deliveryId)sql.prepare('DELETE FROM pendingDelivery WHERE id=?').run(deliveryId);
    sql.exec('COMMIT');
    }catch(e){sql.exec('ROLLBACK');throw e;}
    notifyWaiters();
    return eventId;
  }

  function getRoomState(roomId) {
    const rows = sql.prepare(
      "SELECT * FROM mx_events WHERE roomId = ? AND stateKey IS NOT NULL AND seq IN (SELECT MAX(seq) FROM mx_events WHERE roomId = ? AND stateKey IS NOT NULL GROUP BY type, stateKey) ORDER BY seq ASC"
    ).all(roomId, roomId);
    return rows.map(formatEvent);
  }

  function oneTimeKeyCounts(userId, deviceId) {
    const rows = sql.prepare("SELECT keyId FROM mx_otks WHERE userId = ? AND deviceId = ? AND isFallback = 0").all(userId, deviceId);
    const counts = {};
    for (const r of rows) {
      const alg = r.keyId.split(":")[0];
      counts[alg] = (counts[alg] ?? 0) + 1;
    }
    return counts;
  }

  function queryKeysForUsers(targetUsers) {
    const deviceKeys = {};
    const masterKeys = {};
    const selfSigningKeys = {};
    const userSigningKeys = {};
    for (const uid of targetUsers) {
      const devs = sql.prepare("SELECT deviceId, deviceKeys FROM mx_devices WHERE userId = ?").all(uid);
      deviceKeys[uid] = {};
      for (const d of devs) {
        if (d.deviceKeys) deviceKeys[uid][d.deviceId] = JSON.parse(d.deviceKeys);
      }
      const cs = sql.prepare("SELECT masterKey, selfSigningKey, userSigningKey FROM mx_cross_signing WHERE userId = ?").get(uid);
      if (cs?.masterKey) masterKeys[uid] = JSON.parse(cs.masterKey);
      if (cs?.selfSigningKey) selfSigningKeys[uid] = JSON.parse(cs.selfSigningKey);
      if (cs?.userSigningKey) userSigningKeys[uid] = JSON.parse(cs.userSigningKey);
    }
    return {
      device_keys: deviceKeys,
      master_keys: masterKeys,
      self_signing_keys: selfSigningKeys,
      user_signing_keys: userSigningKeys,
      failures: {},
    };
  }

  function buildSyncResponse(userId, deviceId, sinceSeq) {
    const nextSeq = currentSeq();
    const toDeviceRows = sql.prepare(
      "SELECT sender, type, content FROM mx_to_device WHERE toUserId = ? AND (toDeviceId = ? OR toDeviceId = '*') AND seq > ? ORDER BY seq ASC"
    ).all(userId, deviceId, sinceSeq);
    const toDeviceEvents = toDeviceRows.map((r) => ({
      sender: r.sender,
      type: r.type,
      content: JSON.parse(r.content),
    }));

    const accountDataRows = sql.prepare("SELECT type, content FROM mx_account_data WHERE userId = ? AND seq > ?").all(userId, sinceSeq);
    const accountDataEvents = accountDataRows.map((r) => ({
      type: r.type,
      content: JSON.parse(r.content),
    }));

    const changedUsers = sql.prepare("SELECT DISTINCT userId FROM mx_device_changes WHERE seq > ?").all(sinceSeq).map((r) => r.userId);

    const memberships = sql.prepare("SELECT roomId, membership FROM mx_room_members WHERE userId = ?").all(userId);
    const join = {};
    const invite = {};
    const leave = {};

    for (const m of memberships) {
      if (m.membership === "join") {
        const events = sql.prepare("SELECT * FROM mx_events WHERE roomId = ? AND seq > ? ORDER BY seq ASC").all(m.roomId, sinceSeq).map(formatEvent);
        const stateEvents = sinceSeq === 0 ? getRoomState(m.roomId) : events.filter((e) => e.state_key !== undefined);
        const timelineEvents = sinceSeq === 0 ? events.slice(-50) : events;
        if (sinceSeq === 0 || timelineEvents.length > 0 || stateEvents.length > 0) {
          const prevBatch = events.length > 0 ? String(sql.prepare("SELECT MIN(seq) - 1 AS p FROM mx_events WHERE roomId = ?").get(m.roomId)?.p ?? 0) : String(sinceSeq);
          join[m.roomId] = {
            state: { events: sinceSeq === 0 ? [] : stateEvents },
            timeline: { events: timelineEvents, limited: false, prev_batch: prevBatch },
          };
        }
      } else if (m.membership === "invite") {
        const inviteState = getRoomState(m.roomId);
        if (sinceSeq === 0 || sql.prepare("SELECT 1 FROM mx_events WHERE roomId = ? AND seq > ?").get(m.roomId, sinceSeq)) {
          invite[m.roomId] = { invite_state: { events: inviteState } };
        }
      }
    }

    return {
      next_batch: String(nextSeq),
      rooms: { join, invite, leave },
      to_device: { events: toDeviceEvents },
      device_lists: { changed: changedUsers, left: [] },
      device_one_time_keys_count: oneTimeKeyCounts(userId, deviceId),
      account_data: { events: accountDataEvents },
    };
  }

  const httpServer = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const path = url.pathname;
      const method = req.method ?? "GET";

      if (path === "/_matrix/client/versions" && method === "GET") {
        return sendJson(res, 200, { versions: ["v1.1", "v1.6", "v1.11"] });
      }
      if (path === "/_matrix/client/v3/capabilities" && method === "GET") {
        if (!sessionFor(req)) return errJson(res, 401, "M_UNKNOWN_TOKEN", "Missing token");
        return sendJson(res, 200, { capabilities: {} });
      }

      // Managed Appservice Register / Login / Device Revocation
      if (path === "/_matrix/client/v3/register" && method === "POST") {
        if (!isServiceAuth(req)) return errJson(res, 403, "M_FORBIDDEN", "Service authorization required");
        const body = await readJsonBody(req);
        const username = String(body.username ?? "").trim();
        if (!username) return errJson(res, 400, "M_INVALID_USERNAME", "Invalid username");
        const userId = username.startsWith("@") ? username : `@${username}:${serverName}`;
        const existing = sql.prepare("SELECT 1 FROM mx_users WHERE userId = ?").get(userId);
        if (existing) return errJson(res, 400, "M_USER_IN_USE", "User ID already taken.");
        sql.prepare("INSERT INTO mx_users (userId, createdAt) VALUES (?, ?)").run(userId, Date.now());
        return sendJson(res, 200, { user_id: userId });
      }

      if (path === "/_matrix/client/v3/login" && method === "POST") {
        if (!isServiceAuth(req)) return errJson(res, 403, "M_FORBIDDEN", "Service authorization required");
        const body = await readJsonBody(req);
        const rawUser = String(body.identifier?.user ?? body.user ?? "").trim();
        const userId = rawUser.startsWith("@") ? rawUser : `@${rawUser}:${serverName}`;
        const deviceId = String(body.device_id ?? "").trim() || randomBytes(8).toString("hex").toUpperCase();
        if (!sql.prepare("SELECT 1 FROM mx_users WHERE userId = ?").get(userId)) {
          sql.prepare("INSERT INTO mx_users (userId, createdAt) VALUES (?, ?)").run(userId, Date.now());
        }
        const token = "locat_mx_" + randomBytes(24).toString("hex");
        sql.prepare("INSERT INTO mx_tokens (tokenHash, userId, deviceId, createdAt) VALUES (?, ?, ?, ?)").run(hashToken(token), userId, deviceId, Date.now());
        sql.prepare("INSERT INTO mx_devices (userId, deviceId, deviceKeys, updatedAt) VALUES (?, ?, NULL, ?) ON CONFLICT(userId, deviceId) DO UPDATE SET updatedAt = excluded.updatedAt").run(userId, deviceId, Date.now());
        return sendJson(res, 200, { user_id: userId, device_id: deviceId, access_token: token });
      }

      let match = /^\/_matrix\/client\/v3\/devices\/([^/]+)$/.exec(path);
      if (match && method === "DELETE") {
        if (!isServiceAuth(req)) return errJson(res, 403, "M_FORBIDDEN", "Service authorization required");
        const deviceId = decodeURIComponent(match[1]);
        const userId = url.searchParams.get("user_id") ?? "";
        const dev = sql.prepare("SELECT 1 FROM mx_devices WHERE userId = ? AND deviceId = ?").get(userId, deviceId);
        if (!dev) return errJson(res, 404, "M_NOT_FOUND", "Device not found");
        sql.prepare("DELETE FROM mx_tokens WHERE userId = ? AND deviceId = ?").run(userId, deviceId);
        sql.prepare("DELETE FROM mx_otks WHERE userId = ? AND deviceId = ?").run(userId, deviceId);
        sql.prepare("DELETE FROM mx_devices WHERE userId = ? AND deviceId = ?").run(userId, deviceId);
        sql.prepare("INSERT INTO mx_device_changes (seq, userId) VALUES (?, ?)").run(nextSyncSeq(), userId);
        notifyWaiters();
        return sendJson(res, 200, {});
      }

      const sess = sessionFor(req);
      if (!sess) return errJson(res, 401, "M_UNKNOWN_TOKEN", "Invalid or expired access token");

      if (path === "/_matrix/media/v3/upload" && method === "POST") {
        const chunks = [];
        let total = 0;
        for await (const chunk of req) {
          total += chunk.length;
          if (total > 10 * 1024 * 1024) return errJson(res, 413, "M_TOO_LARGE", "Encrypted media exceeds 10 MiB limit");
          chunks.push(chunk);
        }
        const mediaId = randomBytes(16).toString("hex");
        const contentType = String(req.headers["content-type"] ?? "application/octet-stream").slice(0, 128);
        const ttl=Number(req.headers['x-locat-ttl']);
        const expires=Date.now()+([60,3600,86400].includes(ttl)?ttl:604800)*1000;
        sql.prepare("INSERT INTO mx_media (mediaId, contentType, bytes, createdAt, expires) VALUES (?, ?, ?, ?, ?)").run(
          mediaId,
          contentType,
          Buffer.concat(chunks),
          Date.now(),expires,
        );
        return sendJson(res, 200, { expires, content_uri: `mxc://${serverName}/${mediaId}` });
      }

      match = /^\/_matrix\/media\/v3\/download\/([^/]+)\/([^/]+)$/.exec(path);
      if (match && method === "GET") {
        const mediaId = decodeURIComponent(match[2]);
        const row = sql.prepare("SELECT contentType, bytes FROM mx_media WHERE mediaId = ? AND (expires IS NULL OR expires>?)").get(mediaId,Date.now());
        if (!row) return errJson(res, 404, "M_NOT_FOUND", "Media not found");
        const buf = Buffer.from(row.bytes);
        res.writeHead(200, {
          "Content-Type": row.contentType || "application/octet-stream",
          "Content-Length": buf.length,
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "no-store",
        });
        res.end(buf);
        return;
      }

      if (path === "/_matrix/client/v3/account/whoami" && method === "GET") {
        return sendJson(res, 200, { user_id: sess.userId, device_id: sess.deviceId });
      }

      if (path === "/_matrix/client/v3/pushrules/" && method === "GET") {
        return sendJson(res, 200, {
          global: { content: [], override: [], room: [], sender: [], underride: [] },
        });
      }

      if (path === "/_matrix/client/v3/keys/changes" && method === "GET") {
        const fromSeq = Number(url.searchParams.get("from") ?? "0") || 0;
        const toSeq = Number(url.searchParams.get("to") ?? String(currentSeq())) || currentSeq();
        const changed = sql
          .prepare("SELECT DISTINCT userId FROM mx_device_changes WHERE seq > ? AND seq <= ?")
          .all(fromSeq, toSeq)
          .map((r) => r.userId);
        return sendJson(res, 200, { changed, left: [] });
      }

      if (path === "/_matrix/client/v3/room_keys/version" && method === "GET") {
        return errJson(res, 404, "M_NOT_FOUND", "No key backup version found");
      }

      if (path === "/_matrix/client/v3/logout" && method === "POST") {
        sql.prepare("DELETE FROM mx_tokens WHERE userId = ? AND deviceId = ?").run(sess.userId, sess.deviceId);
        sql.prepare("DELETE FROM mx_otks WHERE userId = ? AND deviceId = ?").run(sess.userId, sess.deviceId);
        sql.prepare("DELETE FROM mx_devices WHERE userId = ? AND deviceId = ?").run(sess.userId, sess.deviceId);
        sql.prepare("INSERT INTO mx_device_changes (seq, userId) VALUES (?, ?)").run(nextSyncSeq(), sess.userId);
        notifyWaiters();
        return sendJson(res, 200, {});
      }

      if (path === "/_matrix/client/v3/keys/upload" && method === "POST") {
        const body = await readJsonBody(req);
        if (body.device_keys) {
          sql.prepare(
            "INSERT INTO mx_devices (userId, deviceId, deviceKeys, updatedAt) VALUES (?, ?, ?, ?) ON CONFLICT(userId, deviceId) DO UPDATE SET deviceKeys = excluded.deviceKeys, updatedAt = excluded.updatedAt"
          ).run(sess.userId, sess.deviceId, JSON.stringify(body.device_keys), Date.now());
          sql.prepare("INSERT INTO mx_device_changes (seq, userId) VALUES (?, ?)").run(nextSyncSeq(), sess.userId);
        }
        if (body.one_time_keys && typeof body.one_time_keys === "object") {
          const stmt = sql.prepare("INSERT OR REPLACE INTO mx_otks (userId, deviceId, keyId, keyJson, isFallback) VALUES (?, ?, ?, ?, 0)");
          for (const [k, v] of Object.entries(body.one_time_keys)) {
            stmt.run(sess.userId, sess.deviceId, k, JSON.stringify(v));
          }
        }
        if (body.fallback_keys && typeof body.fallback_keys === "object") {
          const stmt = sql.prepare("INSERT OR REPLACE INTO mx_otks (userId, deviceId, keyId, keyJson, isFallback) VALUES (?, ?, ?, ?, 1)");
          for (const [k, v] of Object.entries(body.fallback_keys)) {
            stmt.run(sess.userId, sess.deviceId, k, JSON.stringify(v));
          }
        }
        notifyWaiters();
        return sendJson(res, 200, { one_time_key_counts: oneTimeKeyCounts(sess.userId, sess.deviceId) });
      }

      if (path === "/_matrix/client/v3/keys/query" && method === "POST") {
        const body = await readJsonBody(req);
        const targetUsers = Object.keys(body.device_keys ?? {});
        return sendJson(res, 200, queryKeysForUsers(targetUsers));
      }

      if (path === "/_matrix/client/v3/keys/claim" && method === "POST") {
        const body = await readJsonBody(req);
        const claimed = {};
        for (const [uid, devs] of Object.entries(body.one_time_keys ?? {})) {
          claimed[uid] = {};
          for (const [did, alg] of Object.entries(devs ?? {})) {
            let row = sql.prepare("SELECT keyId, keyJson FROM mx_otks WHERE userId = ? AND deviceId = ? AND keyId LIKE ? AND isFallback = 0 LIMIT 1").get(uid, did, `${alg}:%`);
            if (row) {
              sql.prepare("DELETE FROM mx_otks WHERE userId = ? AND deviceId = ? AND keyId = ?").run(uid, did, row.keyId);
            } else {
              row = sql.prepare("SELECT keyId, keyJson FROM mx_otks WHERE userId = ? AND deviceId = ? AND keyId LIKE ? AND isFallback = 1 LIMIT 1").get(uid, did, `${alg}:%`);
            }
            if (row) {
              claimed[uid][did] = { [row.keyId]: JSON.parse(row.keyJson) };
            }
          }
        }
        return sendJson(res, 200, { one_time_keys: claimed, failures: {} });
      }

      if (path === "/_matrix/client/v3/keys/device_signing/upload" && method === "POST") {
        const body = await readJsonBody(req);
        sql.prepare(
          "INSERT INTO mx_cross_signing (userId, masterKey, selfSigningKey, userSigningKey) VALUES (?, ?, ?, ?) ON CONFLICT(userId) DO UPDATE SET masterKey = COALESCE(excluded.masterKey, mx_cross_signing.masterKey), selfSigningKey = COALESCE(excluded.selfSigningKey, mx_cross_signing.selfSigningKey), userSigningKey = COALESCE(excluded.userSigningKey, mx_cross_signing.userSigningKey)"
        ).run(
          sess.userId,
          body.master_key ? JSON.stringify(body.master_key) : null,
          body.self_signing_key ? JSON.stringify(body.self_signing_key) : null,
          body.user_signing_key ? JSON.stringify(body.user_signing_key) : null
        );
        sql.prepare("INSERT INTO mx_device_changes (seq, userId) VALUES (?, ?)").run(nextSyncSeq(), sess.userId);
        notifyWaiters();
        return sendJson(res, 200, {});
      }

      if (path === "/_matrix/client/v3/keys/signatures/upload" && method === "POST") {
        const body = await readJsonBody(req);
        for (const [uid, targets] of Object.entries(body ?? {})) {
          if (uid !== sess.userId || !targets || typeof targets !== "object") continue;
          for (const [keyId, signedObj] of Object.entries(targets)) {
            if (!signedObj || typeof signedObj !== "object") continue;
            const dev = sql.prepare("SELECT deviceKeys FROM mx_devices WHERE userId = ? AND deviceId = ?").get(uid, keyId);
            if (dev?.deviceKeys) {
              const parsed = JSON.parse(dev.deviceKeys);
              parsed.signatures = { ...(parsed.signatures ?? {}), ...(signedObj.signatures ?? {}) };
              sql.prepare("UPDATE mx_devices SET deviceKeys = ?, updatedAt = ? WHERE userId = ? AND deviceId = ?").run(JSON.stringify(parsed), Date.now(), uid, keyId);
            }
          }
        }
        sql.prepare("INSERT INTO mx_device_changes (seq, userId) VALUES (?, ?)").run(nextSyncSeq(), sess.userId);
        notifyWaiters();
        return sendJson(res, 200, { failures: {} });
      }

      match = /^\/_matrix\/client\/v3\/user\/([^/]+)\/account_data\/([^/]+)$/.exec(path);
      if (match) {
        const targetUser = decodeURIComponent(match[1]);
        const type = decodeURIComponent(match[2]);
        if (targetUser !== sess.userId) return errJson(res, 403, "M_FORBIDDEN", "Forbidden");
        if (method === "GET") {
          const row = sql.prepare("SELECT content FROM mx_account_data WHERE userId = ? AND type = ?").get(targetUser, type);
          return row ? sendJson(res, 200, JSON.parse(row.content)) : errJson(res, 404, "M_NOT_FOUND", "Account data not found");
        }
        if (method === "PUT") {
          const body = await readJsonBody(req);
          const seq = nextSyncSeq();
          sql.prepare("INSERT INTO mx_account_data (userId, type, content, seq) VALUES (?, ?, ?, ?) ON CONFLICT(userId, type) DO UPDATE SET content = excluded.content, seq = excluded.seq").run(targetUser, type, JSON.stringify(body), seq);
          notifyWaiters();
          return sendJson(res, 200, {});
        }
      }

      match = /^\/_matrix\/client\/v3\/user\/([^/]+)\/filter(?:\/([^/]+))?$/.exec(path);
      if (match) {
        const targetUser = decodeURIComponent(match[1]);
        if (targetUser !== sess.userId) return errJson(res, 403, "M_FORBIDDEN", "Forbidden");
        if (method === "POST" && !match[2]) {
          const body = await readJsonBody(req);
          const filterId = randomBytes(8).toString("hex");
          sql.prepare("INSERT INTO mx_filters (userId, filterId, filterJson) VALUES (?, ?, ?)").run(targetUser, filterId, JSON.stringify(body));
          return sendJson(res, 200, { filter_id: filterId });
        }
        if (method === "GET" && match[2]) {
          const row = sql.prepare("SELECT filterJson FROM mx_filters WHERE userId = ? AND filterId = ?").get(targetUser, decodeURIComponent(match[2]));
          return row ? sendJson(res, 200, JSON.parse(row.filterJson)) : errJson(res, 404, "M_NOT_FOUND", "Filter not found");
        }
      }

      match = /^\/_matrix\/client\/v3\/sendToDevice\/([^/]+)\/([^/]+)$/.exec(path);
      if (match && method === "PUT") {
        const eventType = decodeURIComponent(match[1]);
        const body = await readJsonBody(req);
        const stmt = sql.prepare("INSERT INTO mx_to_device (seq, toUserId, toDeviceId, sender, type, content) VALUES (?, ?, ?, ?, ?, ?)");
        for (const [toUserId, devMap] of Object.entries(body.messages ?? {})) {
          for (const [toDeviceId, content] of Object.entries(devMap ?? {})) {
            stmt.run(nextSyncSeq(), toUserId, toDeviceId, sess.userId, eventType, JSON.stringify(content));
          }
        }
        notifyWaiters();
        return sendJson(res, 200, {});
      }

      if (path === "/_matrix/client/v3/createRoom" && method === "POST") {
        const body = await readJsonBody(req);
        const roomId = "!" + randomBytes(12).toString("hex") + ":" + serverName;
        const alias = body.room_alias_name ? `#${body.room_alias_name}:${serverName}` : null;
        if (alias && sql.prepare("SELECT 1 FROM mx_rooms WHERE alias = ?").get(alias)) {
          return errJson(res, 400, "M_ROOM_IN_USE", "Room alias already taken");
        }
        sql.prepare("INSERT INTO mx_rooms (roomId, alias, createdAt) VALUES (?, ?, ?)").run(roomId, alias, Date.now());
        insertEvent({
          roomId,
          sender: sess.userId,
          type: "m.room.create",
          stateKey: "",
          content: { creator: sess.userId, room_version: String(body.room_version ?? "12"), ...(body.creation_content ?? {}) },
        });
        insertEvent({ roomId, sender: sess.userId, type: "m.room.member", stateKey: sess.userId, content: { membership: "join" } });
        insertEvent({
          roomId,
          sender: sess.userId,
          type: "m.room.join_rules",
          stateKey: "",
          content: { join_rule: body.preset === "public_chat" ? "public" : "invite" },
        });
        if (body.power_level_content_override) {
          insertEvent({ roomId, sender: sess.userId, type: "m.room.power_levels", stateKey: "", content: body.power_level_content_override });
        }
        for (const st of body.initial_state ?? []) {
          insertEvent({ roomId, sender: sess.userId, type: st.type, stateKey: st.state_key ?? "", content: st.content ?? {} });
        }
        for (const invitee of body.invite ?? []) {
          insertEvent({ roomId, sender: sess.userId, type: "m.room.member", stateKey: invitee, content: { membership: "invite" } });
        }
        return sendJson(res, 200, { room_id: roomId });
      }

      match = /^\/_matrix\/client\/v3\/directory\/room\/([^/]+)$/.exec(path);
      if (match && method === "GET") {
        const alias = decodeURIComponent(match[1]);
        const row = sql.prepare("SELECT roomId FROM mx_rooms WHERE alias = ?").get(alias);
        return row ? sendJson(res, 200, { room_id: row.roomId, servers: [serverName] }) : errJson(res, 404, "M_NOT_FOUND", "Room alias not found");
      }

      match = /^\/_matrix\/client\/v3\/join\/([^/]+)$/.exec(path) ?? /^\/_matrix\/client\/v3\/rooms\/([^/]+)\/join$/.exec(path);
      if (match && method === "POST") {
        const target = decodeURIComponent(match[1]);
        const room = sql.prepare("SELECT roomId FROM mx_rooms WHERE roomId = ? OR alias = ?").get(target, target);
        if (!room) return errJson(res, 404, "M_NOT_FOUND", "Room not found");
        const mem = sql.prepare("SELECT membership FROM mx_room_members WHERE roomId = ? AND userId = ?").get(room.roomId, sess.userId);
        if (!mem || !["invite", "join"].includes(mem.membership)) return errJson(res, 403, "M_FORBIDDEN", "Not invited to room");
        if (mem.membership !== "join") {
          insertEvent({ roomId: room.roomId, sender: sess.userId, type: "m.room.member", stateKey: sess.userId, content: { membership: "join" } });
        }
        return sendJson(res, 200, { room_id: room.roomId });
      }

      match = /^\/_matrix\/client\/v3\/rooms\/([^/]+)\/invite$/.exec(path);
      if (match && method === "POST") {
        const roomId = decodeURIComponent(match[1]);
        const mem = sql.prepare("SELECT membership FROM mx_room_members WHERE roomId = ? AND userId = ?").get(roomId, sess.userId);
        if (mem?.membership !== "join") return errJson(res, 403, "M_FORBIDDEN", "Not in room");
        const body = await readJsonBody(req);
        const invitee = String(body.user_id ?? "");
        if (!invitee) return errJson(res, 400, "M_BAD_JSON", "Missing user_id");
        insertEvent({ roomId, sender: sess.userId, type: "m.room.member", stateKey: invitee, content: { membership: "invite" } });
        return sendJson(res, 200, {});
      }

      match = /^\/_matrix\/client\/v3\/rooms\/([^/]+)\/state(?:\/([^/]+)(?:\/([^/]*))?)?$/.exec(path);
      if (match) {
        const roomId = decodeURIComponent(match[1]);
        const mem = sql.prepare("SELECT membership FROM mx_room_members WHERE roomId = ? AND userId = ?").get(roomId, sess.userId);
        if (!mem || !["join", "invite"].includes(mem.membership)) return errJson(res, 403, "M_FORBIDDEN", "Not in room");
        if (method === "GET" && !match[2]) {
          return sendJson(res, 200, getRoomState(roomId));
        }
        if (method === "GET" && match[2]) {
          const type = decodeURIComponent(match[2]);
          const sk = decodeURIComponent(match[3] ?? "");
          const row = sql.prepare("SELECT content FROM mx_events WHERE roomId = ? AND type = ? AND stateKey = ? ORDER BY seq DESC LIMIT 1").get(roomId, type, sk);
          return row ? sendJson(res, 200, JSON.parse(row.content)) : errJson(res, 404, "M_NOT_FOUND", "State event not found");
        }
        if (method === "PUT" && match[2]) {
          if (mem.membership !== "join") return errJson(res, 403, "M_FORBIDDEN", "Must be joined to set state");
          const body = await readJsonBody(req);
          const eventId = insertEvent({ roomId, sender: sess.userId, type: decodeURIComponent(match[2]), stateKey: decodeURIComponent(match[3] ?? ""), content: body });
          return sendJson(res, 200, { event_id: eventId });
        }
      }

      match = /^\/_matrix\/client\/v3\/rooms\/([^/]+)\/send\/([^/]+)\/([^/]+)$/.exec(path);
      if (match && method === "PUT") {
        const roomId = decodeURIComponent(match[1]);
        const mem = sql.prepare("SELECT membership FROM mx_room_members WHERE roomId = ? AND userId = ?").get(roomId, sess.userId);
        if (mem?.membership !== "join") return errJson(res, 403, "M_FORBIDDEN", "Not joined to room");
        const body = await readJsonBody(req);
        if(storage.status(roomId).policy==='direct')return errJson(res,403,'M_FORBIDDEN','Direct session required');
        const eventId = insertEvent({
          roomId,
          sender: sess.userId,
          type: decodeURIComponent(match[2]),
          content: body,
          txnId: decodeURIComponent(match[3]),
        });
        return sendJson(res, 200, { event_id: eventId });
      }

      match = /^\/_matrix\/client\/v3\/rooms\/([^/]+)\/messages$/.exec(path);
      if (match && method === "GET") {
        const roomId = decodeURIComponent(match[1]);
        const mem = sql.prepare("SELECT membership FROM mx_room_members WHERE roomId = ? AND userId = ?").get(roomId, sess.userId);
        if (mem?.membership !== "join") return errJson(res, 403, "M_FORBIDDEN", "Not joined to room");
        const dir = url.searchParams.get("dir") ?? "b";
        const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") ?? "50") || 50));
        const fromSeq = Number(url.searchParams.get("from") ?? (dir === "b" ? String(currentSeq() + 1) : "0")) || 0;
        const rows = dir === "b"
          ? sql.prepare("SELECT * FROM mx_events WHERE roomId = ? AND seq < ? ORDER BY seq DESC LIMIT ?").all(roomId, fromSeq, limit)
          : sql.prepare("SELECT * FROM mx_events WHERE roomId = ? AND seq > ? ORDER BY seq ASC LIMIT ?").all(roomId, fromSeq, limit);
        const chunk = rows.map(formatEvent);
        const end = rows.length ? String(rows[rows.length - 1].seq) : String(fromSeq);
        return sendJson(res, 200, { start: String(fromSeq), end, chunk });
      }

      if (path === "/_matrix/client/v3/sync" && method === "GET") {
        const hasSince = url.searchParams.has("since");
        const since = Number(url.searchParams.get("since") ?? "0") || 0;
        const timeout = Math.min(15000, Math.max(0, Number(url.searchParams.get("timeout") ?? "0") || 0));
        let payload = buildSyncResponse(sess.userId, sess.deviceId, since);
        const hasEvents =
          payload.to_device.events.length > 0 ||
          payload.account_data.events.length > 0 ||
          payload.device_lists.changed.length > 0 ||
          Object.keys(payload.rooms.join).length > 0 ||
          Object.keys(payload.rooms.invite).length > 0;
        if (!hasEvents && timeout > 0 && hasSince) {
          await new Promise((resolveWait) => {
            let timer;
            const wake = () => {
              clearTimeout(timer);
              waiters.delete(wake);
              resolveWait();
            };
            waiters.add(wake);
            timer = setTimeout(wake, timeout);
          });
          payload = buildSyncResponse(sess.userId, sess.deviceId, since);
        }
        return sendJson(res, 200, payload);
      }

      return errJson(res, 404, "M_UNRECOGNIZED", `Unrecognized Matrix route: ${method} ${path}`);
    } catch (error) {
      return errJson(res, error.status ?? 500, "M_UNKNOWN", error.message ?? "Internal homeserver error");
    }
  });

  await new Promise((resolveListen) => httpServer.listen(0, "127.0.0.1", resolveListen));
  const address = httpServer.address();
  const origin = `http://127.0.0.1:${address.port}`;

  return {
    origin,storage,delivery:scheduledDelivery(sql,storage,insertEvent),
    serverName,
    serviceToken,
    close() {
      clearInterval(cleanup);
      notifyWaiters();
      httpServer.close();
      httpServer.closeIdleConnections?.();
      sql.close();
    },
  };
}

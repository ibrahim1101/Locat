import { validateRetentionMode, RETENTION_MODES } from './conversation-retention.mjs';

/**
 * Durable policy preferences, separate from message transport.
 * Caller MUST authenticate and authorize both participants before invoking
 * these methods. This store intentionally has no HTTP interface.
 */
export function createConversationRetentionStore(sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS conversationRetentionPreferences (
    lowId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    highId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    mode TEXT NOT NULL CHECK(mode IN ('device_only','server_encrypted','ephemeral')),
    updatedAt INTEGER NOT NULL,
    PRIMARY KEY(lowId, highId, userId),
    CHECK(lowId < highId),
    CHECK(userId = lowId OR userId = highId)
  )`);
  const get = sql.prepare('SELECT userId,mode,updatedAt FROM conversationRetentionPreferences WHERE lowId=? AND highId=? ORDER BY userId');
  const upsert = sql.prepare(`INSERT INTO conversationRetentionPreferences(lowId,highId,userId,mode,updatedAt)
    VALUES(?,?,?,?,?) ON CONFLICT(lowId,highId,userId) DO UPDATE SET mode=excluded.mode,updatedAt=excluded.updatedAt`);
  const remove = sql.prepare('DELETE FROM conversationRetentionPreferences WHERE lowId=? AND highId=? AND userId=?');
  function pair(userId, otherId) {
    if (typeof userId !== 'string' || typeof otherId !== 'string' || !userId || !otherId || userId === otherId) {
      throw new TypeError('Two distinct user IDs required');
    }
    return userId < otherId ? [userId, otherId] : [otherId, userId];
  }
  return Object.freeze({
    get(userId, otherId) {
      const [low, high] = pair(userId, otherId);
      return get.all(low, high);
    },
    set(userId, otherId, mode) {
      validateRetentionMode(mode);
      const [low, high] = pair(userId, otherId);
      upsert.run(low, high, userId, mode, Date.now());
      return get.all(low, high);
    },
    clear(userId, otherId) {
      const [low, high] = pair(userId, otherId);
      remove.run(low, high, userId);
      return get.all(low, high);
    },
    defaultMode: RETENTION_MODES.SERVER_ENCRYPTED,
  });
}

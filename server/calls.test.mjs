import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase, DATABASE_SCHEMA_VERSION } from './database.mjs';
import { createCallStore } from './calls.mjs';

test('Locat Calls enforces accepted-contact gate, call lifecycle, and WebRTC signal isolation', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'locat-calls-test-'));
  const db = openDatabase(join(dir, 'locat.sqlite'));
  try {
    assert.equal(db.health().schemaVersion, DATABASE_SCHEMA_VERSION);
    db.addUser({ id: 'u1', username: 'alice', displayName: 'Alice', salt: 's1', hash: 'h1', role: 'user', status: 'active' });
    db.addUser({ id: 'u2', username: 'bob', displayName: 'Bob', salt: 's2', hash: 'h2', role: 'user', status: 'active' });
    db.addUser({ id: 'u3', username: 'eve', displayName: 'Eve', salt: 's3', hash: 'h3', role: 'user', status: 'active' });

    const calls = createCallStore(db);

    // Non-contacts cannot call
    assert.throws(() => calls.startCall('u1', 'u2', 'audio'), { status: 403 });

    // Accept contact u1 <-> u2
    db.requestContact('u1', 'u2');
    db.respondContact('u2', 'u1', true);

    const call = calls.startCall('u1', 'u2', 'video');
    assert.equal(call.status, 'ringing');
    assert.equal(calls.listForUser('u2').incoming.length, 1);

    // Outsider cannot push signals
    assert.throws(() => calls.pushSignal('u3', call.id, 'offer', { sdp: 'fake' }), { status: 404 });

    // Caller pushes offer, callee pulls it and accepts
    calls.pushSignal('u1', call.id, 'offer', { type: 'offer', sdp: 'v=0' });
    const pulled = calls.pullSignals('u2', call.id, 0);
    assert.equal(pulled.signals.length, 1);
    assert.equal(pulled.signals[0].kind, 'offer');

    const accepted = calls.respondCall('u2', call.id, true);
    assert.equal(accepted.status, 'active');

    const ended = calls.endCall('u1', call.id);
    assert.equal(ended.status, 'ended');
    assert.equal(db.listCallLogs('u1').length, 1);
    assert.equal(db.listCallLogs('u1')[0].status, 'ended');
  } finally {
    db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

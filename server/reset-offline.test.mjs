import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openDatabase } from './database.mjs';
import { verifyServerBackup } from './verifyBackup.mjs';

test('offline reset requires explicit selection and retains a recoverable account and server identity', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'locat-offline-'));
  try {
    const file = join(dir, 'fixture.sqlite');
    const before = openDatabase(file);
    const identity = before.serverId;
    before.createFirstAdmin({ id:'owner', username:'owner', displayName:'Owner', salt:'test', hash:'test' });
    before.close();
    const run = (...args) => promisify(execFile)(process.execPath, ['server/reset-offline.mjs', ...args], {
      env: { ...process.env, LOCAT_DATABASE_FILE:file }
    });
    await assert.rejects(run(), /archive-and-reset/);
    await run('--archive-and-reset');
    const archive = join(dir, (await readdir(dir)).find(name => name.startsWith('pre-reset-')));
    const report = await verifyServerBackup(join(archive, 'backup.sqlite'));
    assert.equal(report.counts.users, 1);
    const old = openDatabase(join(archive, 'original.sqlite'));
    const fresh = openDatabase(file);
    try {
      assert.equal(old.serverId, identity);
      assert.equal(old.adminActiveCount(), 1);
      assert.notEqual(fresh.serverId, identity);
      assert.deepEqual(fresh.adminUsers(), []);
    } finally { old.close(); fresh.close(); }
  } finally { await rm(dir, { recursive:true, force:true }); }
});

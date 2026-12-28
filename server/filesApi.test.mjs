import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';

test('filesApi handles auth, traversal blocking, chunked upload, byte-range download, mkdir and delete', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'locat-files-test-'));
  const port = 18831;
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['server/index.mjs'], {
    env: { ...process.env, LOCAT_HOST: '127.0.0.1', LOCAT_PORT: String(port), LOCAT_DATABASE_FILE: join(dir, 'locat.sqlite'), LOCAT_FILES_DIR: join(dir, 'shared'), LOCAT_ORIGINS: base },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('timeout')), 8000);
      child.stdout.on('data', d => { if (String(d).includes(String(port))) { clearTimeout(t); resolve(); } });
      child.once('exit', code => { clearTimeout(t); reject(new Error(`exit ${code}`)); });
    });

    assert.equal((await fetch(base + '/api/files')).status, 401);
    await fetch(base + '/api/auth/register', { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify({ username: 'tester', displayName: 'T', password: 'TestPass@1' }) });
    const login = await fetch(base + '/api/auth/login', { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify({ username: 'tester', password: 'TestPass@1' }) });
    const cookie = login.headers.get('set-cookie').split(';')[0];

    // Path traversal blocked
    assert.equal((await fetch(base + '/api/files?path=../../etc', { headers: { cookie } })).status, 400);
    assert.equal((await fetch(base + '/api/files/download?path=../locat.sqlite', { headers: { cookie } })).status, 400);

    // Create subfolder
    assert.equal((await fetch(base + '/api/files/mkdir', { method: 'POST', headers: { origin: base, cookie, 'content-type': 'application/json' }, body: JSON.stringify({ parent: '', name: 'Releases' }) })).status, 201);

    // Chunked upload across two chunks
    const payload = Buffer.from('LOCAT-50GB-STREAM-SAFE-TEST-PAYLOAD-1234567890');
    const init = await (await fetch(base + '/api/files/upload/init', { method: 'POST', headers: { origin: base, cookie, 'content-type': 'application/json' }, body: JSON.stringify({ folder: 'Releases', name: 'sample.bin', size: payload.length }) })).json();
    assert.ok(init.uploadId);
    const mid = Math.floor(payload.length / 2);
    assert.equal((await fetch(`${base}/api/files/upload/${init.uploadId}?offset=0`, { method: 'PUT', headers: { origin: base, cookie }, body: payload.subarray(0, mid) })).status, 200);
    assert.equal((await fetch(`${base}/api/files/upload/${init.uploadId}?offset=${mid}`, { method: 'PUT', headers: { origin: base, cookie }, body: payload.subarray(mid) })).status, 200);
    assert.equal((await fetch(`${base}/api/files/upload/${init.uploadId}/complete`, { method: 'POST', headers: { origin: base, cookie }, body: '{}' })).status, 200);

    // Byte-Range 206 download
    const rangeRes = await fetch(base + '/api/files/download?path=Releases/sample.bin', { headers: { cookie, range: 'bytes=6-16' } });
    assert.equal(rangeRes.status, 206);
    assert.equal(await rangeRes.text(), payload.subarray(6, 17).toString());

    // Delete works
    assert.equal((await fetch(base + '/api/files?path=Releases/sample.bin', { method: 'DELETE', headers: { origin: base, cookie } })).status, 200);
  } finally {
    child.kill();
    await new Promise(r => child.once('exit', r));
    await rm(dir, { recursive: true, force: true });
  }
});

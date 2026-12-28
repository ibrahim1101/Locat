import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import { createServer } from 'node:net';

async function freePort() {
  const server = createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

test('API and static responses send hardened headers and rate-limit directory enumeration', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'locat-sec-'));
  const web = join(dir, 'web');
  await mkdir(web);
  await writeFile(join(web, 'index.html'), '<!doctype html><title>Locat</title>');
  const port = await freePort();
  const origin = 'http://127.0.0.1:' + port;
  const child = spawn(process.execPath, ['server/index.mjs'], {
    cwd: dirname(dirname(fileURLToPath(import.meta.url))),
    env: {
      ...process.env,
      LOCAT_HOST: '127.0.0.1',
      LOCAT_PORT: String(port),
      LOCAT_PUBLIC_ORIGIN: origin,
      LOCAT_DATABASE_FILE: join(dir, 'app.sqlite'),
      LOCAT_STATIC_DIR: web,
      LOCAT_MEDIA_AUTHORIZED_ROOTS: '',
    },
    stdio: 'ignore',
  });
  const req = (path, method = 'GET', data, cookie) => {
    const headers = { Origin: origin };
    if (data !== undefined) headers['Content-Type'] = 'application/json';
    if (cookie) headers.Cookie = cookie;
    return fetch(origin + path, { method, headers, body: data === undefined ? undefined : JSON.stringify(data) });
  };
  try {
    let ready = false;
    for (let i = 0; i < 60; i++) {
      if (child.exitCode !== null) throw new Error('Server exited early');
      try { if ((await req('/api/ready')).ok) { ready = true; break; } } catch {}
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.ok(ready);

    // Static headers
    const html = await req('/');
    assert.equal(html.status, 200);
    assert.equal(html.headers.get('x-frame-options'), 'DENY');
    assert.equal(html.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(html.headers.get('referrer-policy'), 'same-origin');
    assert.equal(html.headers.get('cross-origin-resource-policy'), 'same-origin');
    assert.match(html.headers.get('content-security-policy') ?? '', /font-src 'self' data:/);
    assert.match(html.headers.get('permissions-policy') ?? '', /camera=\(self\), microphone=\(self\)/);

    // API JSON headers
    const readyRes = await req('/api/ready');
    assert.equal(readyRes.headers.get('x-frame-options'), 'DENY');
    assert.equal(readyRes.headers.get('cross-origin-resource-policy'), 'same-origin');
    assert.equal(readyRes.headers.get('referrer-policy'), 'same-origin');

    // Directory search rate limit (30/min per account)
    const password = 'long-test-password-123';
    assert.equal((await req('/api/auth/register', 'POST', { username: 'alice', displayName: 'Alice', password })).status, 201);
    const login = await req('/api/auth/login', 'POST', { username: 'alice', password });
    assert.equal(login.status, 200);
    const cookie = login.headers.get('set-cookie').split(';')[0];

    let got429 = false;
    for (let i = 0; i < 31; i++) {
      const res = await req('/api/users/search?q=nonexistent', 'GET', undefined, cookie);
      if (res.status === 429) {
        assert.ok(Number(res.headers.get('retry-after')) >= 1);
        got429 = true;
        break;
      }
      assert.equal(res.status, 200);
    }
    assert.equal(got429, true, 'Expected 429 on 31st directory search within window');
  } finally {
    child.kill();
    await new Promise(resolve => child.once('exit', resolve));
    await rm(dir, { recursive: true, force: true });
  }
});

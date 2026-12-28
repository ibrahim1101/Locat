import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:net';
import { createCinemaHlsManager } from './cinemaHls.mjs';
import { mediaExecutable } from './mediaExecutables.mjs';

const exec = promisify(execFile);
const appDir = dirname(dirname(fileURLToPath(import.meta.url)));

async function makeFixtureVideo(file, { codec = 'libx264', seconds = 6, size = '640x360' } = {}) {
  await exec(mediaExecutable('ffmpeg'), [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', `testsrc=duration=${seconds}:size=${size}:rate=24`,
    '-f', 'lavfi', '-i', `sine=frequency=440:duration=${seconds}`,
    '-c:v', codec, ...(codec === 'libx264' ? ['-preset', 'ultrafast', '-g', '48'] : ['-preset', 'ultrafast']),
    '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '96k',
    '-shortest', file,
  ]);
}

async function freePort() {
  const server = createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

test('Cinema HLS manager produces valid fMP4 playlist/segments, isolates owners, blocks traversal and cleans up', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'locat-hls-unit-'));
  const file = join(dir, 'sample.mp4');
  const manager = createCinemaHlsManager({ maxSessions: 1, segmentSeconds: 2, startupMs: 15000, sweepMs: 100 });
  let authorized = true;
  try {
    await makeFixtureVideo(file, { codec: 'libx264', seconds: 6, size: '640x360' });

    // Start transcode session capped at 480p
    const started = await manager.start({
      file, root: dir, userId: 'owner-1', mode: 'transcode', height: 480,
      validAccess: () => authorized,
    });
    assert.equal(started.ready, true);
    assert.match(started.playlistUrl, /^\/api\/media\/hls\/[a-f0-9-]{36}\/playlist\.m3u8$/);
    assert.equal(manager.active, 1);

    // Concurrency cap enforced
    await assert.rejects(
      () => manager.start({ file, root: dir, userId: 'owner-1', mode: 'transcode', height: 480, validAccess: () => true }),
      error => error.status === 503 && error.code === 'CONVERSION_CAPACITY' && error.retryAfter === 10,
    );

    // Read playlist & verify fMP4 structure
    const playlist = await manager.readAsset(started.sessionId, 'playlist.m3u8', 'owner-1');
    assert.match(playlist.contentType, /mpegurl/);
    const m3u8 = playlist.data.toString('utf8');
    assert.ok(m3u8.includes('#EXTM3U'));
    assert.ok(m3u8.includes('#EXT-X-MAP:URI="init.mp4"'));
    const segMatch = /(seg-\d{5}\.m4s)/.exec(m3u8);
    assert.ok(segMatch, 'Expected at least one fMP4 segment in playlist');

    // Read init.mp4 and first segment
    const init = await manager.readAsset(started.sessionId, 'init.mp4', 'owner-1');
    assert.equal(init.contentType, 'video/mp4');
    assert.ok(init.size > 0);
    const seg = await manager.readAsset(started.sessionId, segMatch[1], 'owner-1');
    assert.equal(seg.contentType, 'video/iso.segment');
    assert.ok(seg.size > 0);

    // Cross-account isolation
    await assert.rejects(
      () => manager.readAsset(started.sessionId, 'playlist.m3u8', 'attacker-2'),
      error => error.status === 404,
    );
    await assert.rejects(
      () => manager.stop(started.sessionId, 'attacker-2'),
      error => error.status === 404,
    );

    // Strict filename allowlist rejects traversal & unexpected names
    for (const bad of ['../sample.mp4', 'foo.mp4', 'seg-abc.m4s', 'playlist.m3u8/..', 'seg-1.m4s']) {
      await assert.rejects(
        () => manager.readAsset(started.sessionId, bad, 'owner-1'),
        error => error.status === 400 && error.code === 'INVALID_ASSET',
      );
    }

    // Revoking authorization stops session and cleans up
    authorized = false;
    await assert.rejects(
      () => manager.readAsset(started.sessionId, 'playlist.m3u8', 'owner-1'),
      error => error.status === 404,
    );
    for (let i = 0; i < 30 && manager.active > 0; i++) await new Promise(r => setTimeout(r, 100));
    assert.equal(manager.active, 0);
    assert.equal(manager.status(started.sessionId, 'owner-1'), null);

    // Ensure fixture file is untouched
    assert.ok((await stat(file)).size > 0);
  } finally {
    await manager.shutdown();
    await rm(dir, { recursive: true, force: true });
  }
});

test('Cinema HLS HTTP API authenticates, streams HEVC MKV transcode and cleans up on DELETE', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'locat-hls-api-'));
  const mediaDir = join(dir, 'media');
  const { mkdir } = await import('node:fs/promises');
  await mkdir(mediaDir);
  const mkv = join(mediaDir, 'clip.mkv');
  await makeFixtureVideo(mkv, { codec: 'libx265', seconds: 6, size: '640x360' });

  const port = await freePort();
  const origin = 'http://127.0.0.1:' + port;
  const child = spawn(process.execPath, ['server/index.mjs'], {
    cwd: appDir,
    env: {
      ...process.env,
      LOCAT_HOST: '127.0.0.1',
      LOCAT_PORT: String(port),
      LOCAT_PUBLIC_ORIGIN: origin,
      LOCAT_DATABASE_FILE: join(dir, 'app.sqlite'),
      LOCAT_MEDIA_ACCESS_MODE: 'authenticated',
      LOCAT_MEDIA_AUTHORIZED_ROOTS: mediaDir,
    },
    stdio: 'ignore',
  });
  const req = (path, method = 'GET', data, cookie, headers = {}) =>
    fetch(origin + path, {
      method,
      headers: { Origin: origin, ...(data !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers },
      body: data === undefined ? undefined : JSON.stringify(data),
    });

  try {
    let ready = false;
    for (let i = 0; i < 60; i++) {
      if (child.exitCode !== null) throw new Error('Server exited early');
      try { if ((await req('/api/ready')).ok) { ready = true; break; } } catch {}
      await new Promise(r => setTimeout(r, 50));
    }
    assert.ok(ready);

    const password = 'long-test-password-123';
    assert.equal((await req('/api/auth/register', 'POST', { username: 'alice', displayName: 'Alice', password })).status, 201);
    assert.equal((await req('/api/auth/register', 'POST', { username: 'bob', displayName: 'Bob', password })).status, 201);
    const aliceCookie = (await req('/api/auth/login', 'POST', { username: 'alice', password })).headers.get('set-cookie').split(';')[0];
    const bobCookie = (await req('/api/auth/login', 'POST', { username: 'bob', password })).headers.get('set-cookie').split(';')[0];

    const list = await (await req('/api/media', 'GET', undefined, aliceCookie)).json();
    const mediaId = list.items[0].id.replace(/^server:/, '');

    // Diagnostics exposes HLS support honestly
    const diag = await (await req('/api/diagnostics', 'GET', undefined, aliceCookie)).json();
    assert.equal(diag.media.hlsSupported, true);

    // Unauthenticated & bad-origin denied
    assert.equal((await req(`/api/media/hls/${mediaId}`, 'POST', { mode: 'transcode' })).status, 401);
    assert.equal((await req(`/api/media/hls/${mediaId}`, 'POST', { mode: 'transcode' }, aliceCookie, { Origin: 'https://evil.test' })).status, 403);

    // Start real HEVC -> H.264 fMP4 HLS session
    const startedRes = await req(`/api/media/hls/${mediaId}`, 'POST', { mode: 'transcode', height: 480 }, aliceCookie);
    assert.equal(startedRes.status, 201);
    const started = await startedRes.json();
    assert.equal(started.ready, true);

    // Playlist and segment readable by owner, denied to Bob
    const plRes = await req(started.playlistUrl, 'GET', undefined, aliceCookie);
    assert.equal(plRes.status, 200);
    assert.match(plRes.headers.get('content-type') ?? '', /mpegurl/);
    assert.equal(plRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal((await req(started.playlistUrl, 'GET', undefined, bobCookie)).status, 404);

    const m3u8 = await plRes.text();
    const segMatch = /(seg-\d{5}\.m4s)/.exec(m3u8);
    assert.ok(segMatch);
    const segRes = await req(`/api/media/hls/${started.sessionId}/${segMatch[1]}`, 'GET', undefined, aliceCookie);
    assert.equal(segRes.status, 200);
    assert.ok((await segRes.arrayBuffer()).byteLength > 0);

    // DELETE stops session and rejects subsequent reads
    assert.equal((await req(`/api/media/hls/${started.sessionId}`, 'DELETE', undefined, bobCookie)).status, 404);
    assert.equal((await req(`/api/media/hls/${started.sessionId}`, 'DELETE', undefined, aliceCookie)).status, 200);
    assert.equal((await req(started.playlistUrl, 'GET', undefined, aliceCookie)).status, 404);
  } finally {
    child.kill();
    await new Promise(r => child.once('exit', r));
    await rm(dir, { recursive: true, force: true });
  }
});

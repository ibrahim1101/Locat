import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectHardwareEncoders, matchSidecarSubtitles, parseMediaMetadata, serverSrtToWebVtt } from './mediaMetadata.mjs';
import { createPlexConnector } from './plexConnector.mjs';
import { parseLanBeacon } from './lanDiscovery.mjs';
import { buildMagicPacket, createWakeOnLan } from './wakeOnLan.mjs';

test('parseMediaMetadata parses movies, TV episodes, quality and HDR tags', () => {
  const movie = parseMediaMetadata('Interstellar.2014.2160p.HDR10.HEVC.mkv');
  assert.deepEqual(movie, {
    type: 'movie', title: 'Interstellar', seriesTitle: null, season: null, episode: null,
    year: 2014, resolution: '4K', hdr: true, codec: 'HEVC',
  });
  const tv = parseMediaMetadata('Andor.S01E06.The.Eye.1080p.WEB-DL.mkv');
  assert.equal(tv.type, 'episode');
  assert.equal(tv.seriesTitle, 'Andor');
  assert.equal(tv.season, 1);
  assert.equal(tv.episode, 6);
  assert.equal(tv.title, 'The Eye');
  assert.equal(tv.resolution, '1080p');
});

test('sidecar subtitle matcher enforces extension/basename safety and escapes HTML in SRT', () => {
  const matches = matchSidecarSubtitles('/media/Dune.mkv', ['Dune.en.srt', 'Dune.vtt', '../escape.srt', 'Dune.exe', 'Other.srt', '.hidden.srt']);
  assert.equal(matches.length, 2);
  assert.equal(matches[0].language, 'en');
  assert.equal(matches[1].format, 'vtt');
  const vtt = serverSrtToWebVtt('1\n00:00:01,000 --> 00:00:03,500\n<script>alert(1)</script>');
  assert.ok(vtt.startsWith('WEBVTT'));
  assert.ok(!vtt.includes('<script>'));
  assert.ok(vtt.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
});

test('detectHardwareEncoders returns safe software fallback shape', async () => {
  const res = await detectHardwareEncoders();
  assert.ok(Array.isArray(res.available));
  assert.equal(res.softwareFallback, 'libx264');
});

test('Plex connector blocks SSRF/HTTP-public URLs, sanitizes output and hides tokens', async () => {
  assert.throws(() => createPlexConnector({ LOCAT_PLEX_URL: 'http://public.example.com:32400', LOCAT_PLEX_TOKEN: 't' }));
  assert.throws(() => createPlexConnector({ LOCAT_PLEX_URL: 'http://169.254.169.254/latest', LOCAT_PLEX_TOKEN: 't' }));
  assert.throws(() => createPlexConnector({ LOCAT_PLEX_URL: 'https://user:pass@plex.local', LOCAT_PLEX_TOKEN: 't' }));

  const plex = createPlexConnector(
    { LOCAT_PLEX_URL: 'http://192.168.1.50:32400', LOCAT_PLEX_TOKEN: 'super-secret-plex-token' },
    async (url, opts) => {
      assert.equal(url, 'http://192.168.1.50:32400/library/sections');
      assert.equal(opts.redirect, 'error');
      assert.equal(opts.headers['X-Plex-Token'], 'super-secret-plex-token');
      return new Response(JSON.stringify({ MediaContainer: { Directory: [{ key: '1', title: 'Movies', type: 'movie', secret: 'drop-me' }] } }), { status: 200 });
    },
  );
  const result = await plex.listLibraries();
  assert.equal(result.configured, true);
  assert.deepEqual(result.libraries, [{ key: '1', title: 'Movies', type: 'movie' }]);
  assert.ok(!JSON.stringify(result).includes('super-secret-plex-token'));
  assert.ok(!JSON.stringify(result).includes('drop-me'));
});

test('parseLanBeacon validates strict schema and rejects spoofing/oversized payloads', () => {
  const valid = Buffer.from(JSON.stringify({ app: 'Locat', protocolVersion: 1, serverId: '12345678-1234-1234-1234-123456789abc', name: 'Pi 5', port: 8787, tls: true }));
  assert.deepEqual(parseLanBeacon(valid, '::ffff:192.168.1.12'), {
    serverId: '12345678-1234-1234-1234-123456789abc', name: 'Pi 5', address: '192.168.1.12', port: 8787, tls: true,
  });
  assert.equal(parseLanBeacon(Buffer.alloc(600, 65), '192.168.1.12'), null);
  assert.equal(parseLanBeacon(Buffer.from('{"app":"Other"}'), '192.168.1.12'), null);
  assert.equal(parseLanBeacon(Buffer.from(JSON.stringify({ app: 'Locat', protocolVersion: 1, serverId: 'bad', port: 8787, tls: false })), '192.168.1.12'), null);
});

test('Wake-on-LAN builds valid 102-byte magic packets and enforces allowlist without exposing MACs', async () => {
  const packet = buildMagicPacket('AA:BB:CC:DD:EE:FF');
  assert.equal(packet.length, 102);
  assert.deepEqual([...packet.subarray(0, 6)], [0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);
  assert.deepEqual([...packet.subarray(6, 12)], [0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff]);
  assert.throws(() => buildMagicPacket('not-a-mac'));

  const wol = createWakeOnLan({ LOCAT_WOL_TARGETS: JSON.stringify([{ id: 'pc', name: 'Main PC', mac: 'AA:BB:CC:DD:EE:FF' }]) });
  const listed = wol.list();
  assert.deepEqual(listed, [{ id: 'pc', name: 'Main PC' }]);
  assert.ok(!JSON.stringify(listed).includes('AA:BB'));
  await assert.rejects(() => wol.wake('unknown'), err => err.status === 404);
});

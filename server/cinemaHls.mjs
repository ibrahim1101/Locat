import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, readFile, realpath, rm, stat, open } from 'node:fs/promises';
import { constants } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { mediaExecutable } from './mediaExecutables.mjs';
import { openMediaInput } from './mediaInput.mjs';
import { probeMedia } from './mediaProcessor.mjs';
import { mediaProgress } from './mediaProgress.mjs';

const SESSION_ID_RE = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const FILE_RE = /^(?:playlist\.m3u8|init\.mp4|seg-\d{5}\.m4s)$/;
const ALLOWED_HEIGHTS = new Set([2160, 1440, 1080, 720, 480, 360, 240, 144]);
const MAX_WIDTH = { 2160: 3840, 1440: 2560, 1080: 1920, 720: 1280, 480: 854, 360: 640, 240: 426, 144: 256 };

const problem = (status, message, code = 'HLS_FAILED', extra = {}) =>
  Object.assign(new Error(message), { status, code, ...extra });

function mimeForFile(name) {
  if (name === 'playlist.m3u8') return 'application/vnd.apple.mpegurl; charset=utf-8';
  if (name === 'init.mp4') return 'video/mp4';
  return 'video/iso.segment';
}

function inside(root, file) {
  return file.startsWith(root.endsWith(sep) ? root : root + sep);
}

/**
 * Session-based fMP4 HLS manager for Locat Cinema.
 *
 * Security invariants:
 * - Only operates on already-authorized, operator-rooted files opened with O_NOFOLLOW.
 * - Feeds FFmpeg via openMediaInput(fd) so child processes cannot reopen a swapped pathname.
 * - Every playlist/segment/delete call verifies session owner, active Locat session, and live root authorization.
 * - Only strictly allowlisted filenames (playlist.m3u8, init.mp4, seg-NNNNN.m4s) can ever be read.
 * - Bounded concurrency, disk budget, idle TTL, and lifetime cap prevent runaway jobs or temp-disk exhaustion.
 */
export function createCinemaHlsManager({
  maxSessions = 2,
  idleMs = 90_000,
  lifetimeMs = 4 * 60 * 60 * 1000,
  startupMs = 30_000,
  maxBytes = 512 * 1024 * 1024,
  segmentSeconds = 4,
  sweepMs = 5_000,
  executable = mediaExecutable('ffmpeg'),
  spawnWorker = spawn,
  inputMode,
} = {}) {
  const sessions = new Map();
  let closingAll = false;

  const sweeper = setInterval(() => {
    const now = Date.now();
    for (const [id, session] of sessions) {
      if (now - session.lastAccess >= idleMs || now - session.createdAt >= lifetimeMs) {
        void destroySession(id, now - session.createdAt >= lifetimeMs ? 'LIFETIME_TIMEOUT' : 'IDLE_TIMEOUT');
      } else if (!session.destroyed && !session.validAccess()) {
        void destroySession(id, 'ACCESS_REVOKED');
      } else {
        void checkDiskBudget(id, session);
      }
    }
  }, sweepMs);
  sweeper.unref?.();

  async function directoryBytes(dir) {
    let total = 0;
    const entries = await readdir(dir).catch(() => []);
    for (const name of entries) {
      const info = await stat(join(dir, name)).catch(() => null);
      if (info?.isFile()) total += info.size;
    }
    return total;
  }

  async function checkDiskBudget(id, session) {
    if (session.destroyed || session.bytesCheckPending) return;
    session.bytesCheckPending = true;
    try {
      const used = await directoryBytes(session.dir);
      session.diskBytes = used;
      if (used > maxBytes) await destroySession(id, 'DISK_LIMIT');
    } finally {
      session.bytesCheckPending = false;
    }
  }

  async function destroySession(id, reason = 'CLOSED') {
    const session = sessions.get(id);
    if (!session) return false;
    if (session.cleanupPromise) return session.cleanupPromise;
    session.destroyed = true;
    session.stopReason = reason;
    session.cleanupPromise = (async () => {
      try {
        if (session.killTimer) clearTimeout(session.killTimer);
        if (session.child && session.child.exitCode === null && session.child.signalCode === null) {
          session.child.kill();
          session.killTimer = setTimeout(() => {
            try { session.child.kill('SIGKILL'); } catch {}
          }, 1500);
          session.killTimer.unref?.();
        }
        await session.exited;
      } finally {
        if (session.killTimer) clearTimeout(session.killTimer);
        await session.source?.close().catch(() => {});
        await session.fd?.close().catch(() => {});
        await rm(session.dir, { recursive: true, force: true }).catch(() => {});
        sessions.delete(id);
      }
      return true;
    })();
    return session.cleanupPromise;
  }

  async function waitForPlaylistReady(session) {
    const playlistPath = join(session.dir, 'playlist.m3u8');
    const initPath = join(session.dir, 'init.mp4');
    const deadline = Date.now() + startupMs;
    while (Date.now() < deadline) {
      if (session.destroyed) throw problem(503, 'HLS session was cancelled before startup.', session.stopReason ?? 'HLS_CANCELLED');
      if (!session.validAccess()) throw problem(404, 'Media not found', 'ACCESS_REVOKED');
      const [playlist, initInfo] = await Promise.all([
        readFile(playlistPath, 'utf8').catch(() => ''),
        stat(initPath).catch(() => null),
      ]);
      const match = /(seg-\d{5}\.m4s)/.exec(playlist);
      if (playlist.includes('#EXTM3U') && match && initInfo?.isFile() && initInfo.size > 0) {
        const segInfo = await stat(join(session.dir, match[1])).catch(() => null);
        if (segInfo?.isFile() && segInfo.size > 0) return true;
      }
      if (session.finished) {
        throw problem(503, 'FFmpeg exited before producing an HLS playlist.', 'FFMPEG_EARLY_EXIT');
      }
      await new Promise(r => setTimeout(r, 150));
    }
    throw problem(503, 'HLS conversion did not produce a playable segment before the startup deadline.', 'STARTUP_TIMEOUT');
  }

  return {
    get active() { return sessions.size; },

    async start({
      file,
      root,
      userId,
      mode = 'transcode',
      height = 1080,
      audioIndex = null,
      startSeconds = 0,
      validAccess,
    }) {
      if (closingAll) throw problem(503, 'Server is shutting down.', 'SHUTTING_DOWN');
      if (!['transcode', 'remux'].includes(mode)) throw problem(400, 'Invalid HLS mode', 'INVALID_MODE');
      if (!ALLOWED_HEIGHTS.has(height)) throw problem(400, 'Invalid conversion resolution', 'INVALID_HEIGHT');
      if (!Number.isSafeInteger(startSeconds) || startSeconds < 0 || startSeconds > 86400) {
        throw problem(400, 'Invalid start position', 'INVALID_START');
      }
      if (startSeconds > 0 && mode === 'remux') {
        throw problem(400, 'Remux seeking requires H.264/AAC conversion', 'REMUX_SEEK_UNSUPPORTED');
      }
      if (audioIndex !== null && (!Number.isSafeInteger(audioIndex) || audioIndex < 0 || audioIndex > 999)) {
        throw problem(400, 'Invalid audio track index', 'INVALID_AUDIO');
      }
      if (sessions.size >= maxSessions) {
        throw problem(503, 'HLS conversion capacity reached. Stop another stream or retry shortly.', 'CONVERSION_CAPACITY', { retryAfter: 10 });
      }
      if (!validAccess()) throw problem(404, 'Media not found', 'ACCESS_REVOKED');

      const realRoot = await realpath(root).catch(() => null);
      const realFile = await realpath(file).catch(() => null);
      if (!realRoot || !realFile || !inside(realRoot, realFile)) {
        throw problem(404, 'Media no longer available', 'MEDIA_UNAVAILABLE');
      }
      const fd = await open(realFile, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)).catch(() => null);
      if (!fd) throw problem(404, 'Media no longer available', 'MEDIA_UNAVAILABLE');

      let dir;
      let source;
      let session;
      const id = randomUUID();
      try {
        if (process.platform === 'linux') {
          const actual = await realpath('/proc/self/fd/' + fd.fd).catch(() => null);
          if (!actual || !inside(realRoot, actual)) throw problem(404, 'Media no longer available', 'MEDIA_UNAVAILABLE');
        }
        const info = await fd.stat();
        if (!info.isFile()) throw problem(404, 'Media no longer available', 'MEDIA_UNAVAILABLE');

        const probe = await probeMedia(fd);
        if (probe.strategy === 'unsupported') throw problem(415, 'No video stream detected', 'NO_VIDEO');
        if (mode === 'remux' && !['direct', 'remux'].includes(probe.strategy)) {
          throw problem(415, 'This file requires transcoding', 'REQUIRES_TRANSCODE');
        }
        if (audioIndex !== null && !probe.audioTracks.some(t => t.index === audioIndex)) {
          throw problem(400, 'Audio track not found', 'AUDIO_NOT_FOUND');
        }
        if (startSeconds > 0 && (!probe.durationSeconds || startSeconds >= probe.durationSeconds)) {
          throw problem(416, 'Start position is outside the known video duration', 'START_OUT_OF_RANGE');
        }
        if (!validAccess()) throw problem(404, 'Media not found', 'ACCESS_REVOKED');
        if (sessions.size >= maxSessions) {
          throw problem(503, 'HLS conversion capacity reached. Retry shortly.', 'CONVERSION_CAPACITY', { retryAfter: 10 });
        }

        const audioCodec = audioIndex === null ? probe.audioCodec : probe.audioTracks.find(t => t.index === audioIndex)?.codec;
        const convertAudio = mode === 'remux' && !!audioCodec && !['aac', 'mp3'].includes(audioCodec);
        const transcode = mode === 'transcode';
        const maxWidth = MAX_WIDTH[height];

        dir = await mkdtemp(join(tmpdir(), 'locat-hls-'));
        const realDir = await realpath(dir);
        source = await openMediaInput(fd, { mode: inputMode });
        const seekable = source.url !== 'pipe:0';
        const segmentPattern = join(realDir, 'seg-%05d.m4s');
        const playlistPath = join(realDir, 'playlist.m3u8');

        const args = [
          '-hide_banner', '-loglevel', 'error', '-progress', 'pipe:2', '-stats_period', '1', '-nostdin', '-threads', '2',
          ...(seekable && startSeconds ? ['-ss', String(startSeconds)] : []),
          '-format_whitelist', 'mov,matroska,webm,avi',
          '-i', source.url,
          ...(!seekable && startSeconds ? ['-ss', String(startSeconds)] : []),
          '-map', '0:v:0',
          '-map', audioIndex === null ? '0:a:0?' : `0:${audioIndex}`,
          ...(transcode
            ? [
                '-c:v', 'libx264', '-threads', '2', '-preset', 'veryfast', '-tune', 'zerolatency',
                '-g', String(segmentSeconds * 24), '-keyint_min', String(segmentSeconds * 24),
                '-force_key_frames', `expr:gte(t,n_forced*${segmentSeconds})`,
                '-pix_fmt', 'yuv420p',
                '-vf', `scale=w='min(${maxWidth},iw)':h='min(${height},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2`,
                '-c:a', 'aac', '-b:a', '160k', '-ac', '2',
              ]
            : convertAudio
              ? ['-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k', '-ac', '2']
              : ['-c', 'copy']),
          '-sn', '-dn',
          '-f', 'hls',
          '-hls_time', String(segmentSeconds),
          '-hls_playlist_type', 'event',
          '-hls_segment_type', 'fmp4',
          '-hls_flags', 'independent_segments+append_list',
          '-hls_fmp4_init_filename', 'init.mp4',
          '-hls_segment_filename', segmentPattern,
          playlistPath,
        ];

        const child = spawnWorker(executable, args, { cwd: realDir, shell: false, windowsHide: true, stdio: source.stdio });
        const progress = { outputSeconds: 0, outputBytes: 0, speed: null, complete: false };
        child.stderr.on('data', mediaProgress((_event, fields) => {
          if (typeof fields.outputSeconds === 'number') progress.outputSeconds = fields.outputSeconds;
          if (typeof fields.outputBytes === 'number') progress.outputBytes = fields.outputBytes;
          if (typeof fields.speed === 'number') progress.speed = fields.speed;
          if (fields.complete) progress.complete = true;
        }));

        let resolveExit;
        const exited = new Promise(r => { resolveExit = r; });
        const now = Date.now();
        session = {
          id, userId, dir: realDir, fd, source, child, exited,
          mode, height, startSeconds, durationSeconds: probe.durationSeconds,
          strategy: probe.strategy, progress,
          createdAt: now, lastAccess: now, diskBytes: 0,
          destroyed: false, finished: false, stopReason: null, killTimer: null,
          bytesCheckPending: false, cleanupPromise: null, validAccess,
        };
        sessions.set(id, session);

        child.once('error', () => { session.finished = true; resolveExit({ error: true }); });
        child.once('close', (code, signal) => { session.finished = true; resolveExit({ code, signal }); });
        const input = source.feed(child);
        input?.on('error', () => { void destroySession(id, 'INPUT_READ'); });

        await waitForPlaylistReady(session);
        session.lastAccess = Date.now();
        return {
          sessionId: id,
          playlistUrl: `/api/media/hls/${id}/playlist.m3u8`,
          mode,
          height: transcode ? height : probe.height,
          startSeconds,
          durationSeconds: probe.durationSeconds,
          strategy: probe.strategy,
          ready: true,
        };
      } catch (error) {
        if (session) {
          await destroySession(id, error.code ?? 'START_FAILED');
        } else {
          await source?.close().catch(() => {});
          await fd.close().catch(() => {});
          if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
        }
        throw error;
      }
    },

    async readAsset(id, fileName, userId) {
      if (!SESSION_ID_RE.test(id)) throw problem(400, 'Invalid HLS session ID', 'INVALID_SESSION');
      if (!FILE_RE.test(fileName)) throw problem(400, 'Invalid HLS asset name', 'INVALID_ASSET');
      const session = sessions.get(id);
      if (!session || session.destroyed || session.userId !== userId || !session.validAccess()) {
        if (session && !session.validAccess()) void destroySession(id, 'ACCESS_REVOKED');
        throw problem(404, 'HLS session not found', 'SESSION_NOT_FOUND');
      }
      session.lastAccess = Date.now();
      const candidate = resolve(session.dir, fileName);
      const actual = await realpath(candidate).catch(() => null);
      if (!actual || !inside(session.dir, actual)) throw problem(404, 'HLS segment not ready', 'SEGMENT_NOT_FOUND');
      const info = await stat(actual).catch(() => null);
      if (!info?.isFile() || info.size > 64 * 1024 * 1024) throw problem(404, 'HLS segment unavailable', 'SEGMENT_UNAVAILABLE');
      const data = await readFile(actual);
      return { contentType: mimeForFile(fileName), size: data.length, data };
    },

    async stop(id, userId) {
      if (!SESSION_ID_RE.test(id)) throw problem(400, 'Invalid HLS session ID', 'INVALID_SESSION');
      const session = sessions.get(id);
      if (!session || session.userId !== userId) throw problem(404, 'HLS session not found', 'SESSION_NOT_FOUND');
      await destroySession(id, 'CLIENT_CLOSED');
      return { ok: true };
    },

    status(id, userId) {
      if (!SESSION_ID_RE.test(id)) return null;
      const session = sessions.get(id);
      if (!session || session.destroyed || session.userId !== userId || !session.validAccess()) return null;
      return {
        sessionId: session.id,
        mode: session.mode,
        height: session.height,
        startSeconds: session.startSeconds,
        durationSeconds: session.durationSeconds,
        finished: session.finished,
        diskBytes: session.diskBytes,
        progress: { ...session.progress },
      };
    },

    listSessions() {
      return [...sessions.values()]
        .filter(s => !s.destroyed)
        .map(s => ({
          sessionId: s.id,
          userId: s.userId,
          mode: s.mode,
          height: s.height,
          startSeconds: s.startSeconds,
          durationSeconds: s.durationSeconds,
          diskBytes: s.diskBytes,
          createdAt: s.createdAt,
          lastAccess: s.lastAccess,
          finished: s.finished,
          progress: { ...s.progress },
        }));
    },

    async forceStop(id) {
      if (!SESSION_ID_RE.test(id)) throw problem(400, 'Invalid HLS session ID', 'INVALID_SESSION');
      const session = sessions.get(id);
      if (!session) throw problem(404, 'HLS session not found', 'SESSION_NOT_FOUND');
      await destroySession(id, 'ADMIN_CANCELLED');
      return { ok: true };
    },

    async shutdown() {
      closingAll = true;
      clearInterval(sweeper);
      await Promise.allSettled([...sessions.keys()].map(id => destroySession(id, 'SHUTDOWN')));
    },
  };
}

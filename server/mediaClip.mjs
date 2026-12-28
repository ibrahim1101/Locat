import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mediaExecutable } from './mediaExecutables.mjs';

const MAX_CLIP_SECONDS = 600;
const MAX_CLIP_BYTES = 256 * 1024 * 1024;

/**
 * Lossless FFmpeg clip cutter for authorized server media files.
 * Uses `-c copy` so trimming a scene finishes almost instantly without re-encoding.
 */
export async function createMediaClip({
  file,
  startSeconds,
  durationSeconds,
  executable = mediaExecutable('ffmpeg'),
  spawnWorker = spawn,
}) {
  const start = Number(startSeconds);
  const duration = Number(durationSeconds);
  if (!Number.isFinite(start) || start < 0 || start > 86400) {
    throw Object.assign(new Error('Invalid clip start time'), { status: 400 });
  }
  if (!Number.isFinite(duration) || duration < 0.5 || duration > MAX_CLIP_SECONDS) {
    throw Object.assign(new Error(`Clip duration must be 0.5–${MAX_CLIP_SECONDS} seconds`), { status: 400 });
  }

  const dir = await mkdtemp(join(tmpdir(), 'locat-clip-'));
  const out = join(dir, 'clip.mp4');
  try {
    await new Promise((resolve, reject) => {
      const args = [
        '-hide_banner', '-loglevel', 'error', '-y',
        '-ss', start.toFixed(2),
        '-i', file,
        '-t', duration.toFixed(2),
        '-c', 'copy',
        '-movflags', '+faststart',
        '-sn', '-dn',
        out,
      ];
      const child = spawnWorker(executable, args, { shell: false, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
      let stderr = '';
      child.stderr?.on('data', chunk => { if (stderr.length < 4096) stderr += String(chunk); });
      const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} reject(Object.assign(new Error('Clip trim timed out'), { status: 504 })); }, 30_000);
      timer.unref?.();
      child.once('error', err => { clearTimeout(timer); reject(Object.assign(new Error(`FFmpeg unavailable: ${err.message}`), { status: 503 })); });
      child.once('close', code => {
        clearTimeout(timer);
        if (code !== 0) reject(Object.assign(new Error(stderr.trim() || 'Could not trim clip losslessly; try a slightly different start/end point.'), { status: 422 }));
        else resolve();
      });
    });
    const info = await stat(out);
    if (!info.isFile() || info.size === 0) throw Object.assign(new Error('Generated clip was empty'), { status: 500 });
    if (info.size > MAX_CLIP_BYTES) throw Object.assign(new Error('Clip exceeds 256 MiB limit; choose a shorter range'), { status: 413 });
    return await readFile(out);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

import { createReadStream } from 'node:fs';
import { mkdir, open, readdir, realpath, rename, rm, stat, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { dirname, join, relative, resolve, sep } from 'node:path';

const UPLOAD_ID_RE = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const CHUNK_SIZE = 8 * 1024 * 1024; // 8 MiB streaming chunks (handles 50+ GB with low RAM)
const MAX_CHUNK_BYTES = 16 * 1024 * 1024;

function cleanRelPath(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.replaceAll('\\', '/').replace(/^\/+|\/+$/g, '').trim();
  if (!trimmed) return '';
  const parts = trimmed.split('/');
  if (parts.some(p => !p || p === '.' || p === '..' || p.includes('\0'))) return null;
  return parts.join('/');
}

function safeName(raw) {
  const name = String(raw ?? '').replace(/[\\/:*?"<>|\0]+/g, '_').trim();
  if (!name || name === '.' || name === '..' || name.length > 180) return null;
  return name;
}

function inside(root, target) {
  const prefix = root.endsWith(sep) ? root : root + sep;
  return target === root || target.startsWith(prefix);
}

/**
 * General LAN/Pi file manager with HTTP Byte-Range downloads and resumable
 * chunked uploads (supports arbitrary extensions and 50+ GB files with low RAM).
 * Strictly sandboxed to `rootDir` via realpath + prefix containment.
 */
export function createFilesHandler({ rootDir, sessionUser, body, json, audit }) {
  const resolvedRoot = resolve(rootDir);
  const tmpDir = join(resolvedRoot, '.uploads');
  const uploads = new Map();

  async function ensureDirs() {
    await mkdir(resolvedRoot, { recursive: true, mode: 0o700 });
    await mkdir(tmpDir, { recursive: true, mode: 0o700 });
    return await realpath(resolvedRoot);
  }

  async function resolveInside(relPath) {
    const clean = cleanRelPath(relPath);
    if (clean === null) throw Object.assign(new Error('Invalid path'), { status: 400 });
    const realRoot = await ensureDirs();
    const candidate = clean ? resolve(realRoot, clean) : realRoot;
    if (!inside(realRoot, candidate)) throw Object.assign(new Error('Path outside shared root'), { status: 403 });
    return { realRoot, candidate, clean };
  }

  return async function handleFiles(req, res, url, trustedOrigin) {
    if (!url.pathname.startsWith('/api/files')) return false;

    const user = sessionUser(req);
    if (!user) { json(res, 401, { error: 'Not authenticated' }); return true; }
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.headers.origin !== trustedOrigin) {
      json(res, 403, { error: 'Origin mismatch' });
      return true;
    }

    if (req.method === 'GET' && url.pathname === '/api/files') {
      const { realRoot, candidate, clean } = await resolveInside(url.searchParams.get('path') || '');
      const actual = await realpath(candidate).catch(() => null);
      if (!actual || !inside(realRoot, actual)) { json(res, 404, { error: 'Folder not found' }); return true; }
      const dirents = await readdir(actual, { withFileTypes: true }).catch(() => []);
      const entries = [];
      for (const d of dirents) {
        if (d.name === '.uploads') continue;
        const full = join(actual, d.name);
        const info = await stat(full).catch(() => null);
        if (!info) continue;
        entries.push({
          name: d.name,
          path: relative(realRoot, full).replaceAll('\\', '/'),
          kind: d.isDirectory() ? 'folder' : 'file',
          size: d.isDirectory() ? 0 : info.size,
          modifiedAt: Math.floor(info.mtimeMs),
        });
      }
      entries.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'folder' ? -1 : 1));
      json(res, 200, { path: clean, rootLabel: 'SharedFiles', entries });
      return true;
    }

    if (req.method === 'POST' && url.pathname === '/api/files/mkdir') {
      const input = await body(req);
      const { realRoot, candidate } = await resolveInside(input?.parent || '');
      const folder = safeName(input?.name);
      if (!folder || folder === '.uploads') { json(res, 400, { error: 'Invalid folder name' }); return true; }
      const dest = resolve(candidate, folder);
      if (!inside(realRoot, dest)) { json(res, 403, { error: 'Path outside shared root' }); return true; }
      await mkdir(dest, { recursive: true, mode: 0o700 });
      audit?.(user.id, 'files.mkdir', 'info');
      json(res, 201, { ok: true, path: relative(realRoot, dest).replaceAll('\\', '/') });
      return true;
    }

    if (req.method === 'DELETE' && url.pathname === '/api/files') {
      const rel = url.searchParams.get('path') || '';
      const { realRoot, candidate, clean } = await resolveInside(rel);
      if (!clean) { json(res, 400, { error: 'Cannot delete root folder' }); return true; }
      const actual = await realpath(candidate).catch(() => null);
      if (!actual || !inside(realRoot, actual) || actual === realRoot) { json(res, 404, { error: 'Not found' }); return true; }
      const info = await stat(actual);
      if (info.isDirectory()) await rm(actual, { recursive: true, force: false });
      else await unlink(actual);
      audit?.(user.id, 'files.deleted', 'warn');
      json(res, 200, { ok: true });
      return true;
    }

    if (req.method === 'GET' && url.pathname === '/api/files/download') {
      const { realRoot, candidate, clean } = await resolveInside(url.searchParams.get('path') || '');
      if (!clean) { json(res, 400, { error: 'Select a file to download' }); return true; }
      const actual = await realpath(candidate).catch(() => null);
      if (!actual || !inside(realRoot, actual)) { json(res, 404, { error: 'File not found' }); return true; }
      const info = await stat(actual);
      if (!info.isFile()) { json(res, 400, { error: 'Path is a folder' }); return true; }
      const filename = safeName(clean.split('/').at(-1)) || 'download';
      const total = info.size;
      const rangeHeader = req.headers.range;
      let start = 0;
      let end = total > 0 ? total - 1 : 0;
      let status = 200;
      const headers = {
        'Content-Type': 'application/octet-stream',
        'Accept-Ranges': 'bytes',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      };
      if (rangeHeader && total > 0) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(String(rangeHeader));
        if (!match) { res.writeHead(416, { 'Content-Range': `bytes */${total}` }); res.end(); return true; }
        start = match[1] ? Number(match[1]) : 0;
        end = match[2] ? Math.min(Number(match[2]), total - 1) : total - 1;
        if (!Number.isInteger(start) || !Number.isInteger(end) || start > end || start >= total) {
          res.writeHead(416, { 'Content-Range': `bytes */${total}` });
          res.end();
          return true;
        }
        status = 206;
        headers['Content-Range'] = `bytes ${start}-${end}/${total}`;
      }
      headers['Content-Length'] = String(total === 0 ? 0 : end - start + 1);
      res.writeHead(status, headers);
      if (total === 0) { res.end(); return true; }
      const stream = createReadStream(actual, { start, end });
      stream.on('error', () => { if (!res.destroyed) res.destroy(); });
      req.on('close', () => stream.destroy());
      stream.pipe(res);
      return true;
    }

    // ── Resumable chunked uploads (50+ GB friendly, zero RAM buffering) ───
    if (req.method === 'POST' && url.pathname === '/api/files/upload/init') {
      const input = await body(req);
      const { realRoot, candidate } = await resolveInside(input?.folder || '');
      const name = safeName(input?.name);
      const size = Number(input?.size);
      if (!name || name === '.uploads') { json(res, 400, { error: 'Invalid filename' }); return true; }
      if (!Number.isSafeInteger(size) || size < 0) { json(res, 400, { error: 'Invalid file size' }); return true; }
      const target = resolve(candidate, name);
      if (!inside(realRoot, target)) { json(res, 403, { error: 'Path outside shared root' }); return true; }
      await mkdir(dirname(target), { recursive: true, mode: 0o700 });
      const uploadId = randomUUID();
      const tempPath = join(tmpDir, `${uploadId}.part`);
      const fh = await open(tempPath, 'w');
      await fh.close();
      uploads.set(uploadId, { userId: user.id, tempPath, target, name, expectedSize: size, received: 0, createdAt: Date.now() });
      json(res, 201, { uploadId, chunkSize: CHUNK_SIZE });
      return true;
    }

    const chunkMatch = /^\/api\/files\/upload\/([a-f0-9-]{36})$/.exec(url.pathname);
    if (req.method === 'PUT' && chunkMatch) {
      const session = uploads.get(chunkMatch[1]);
      if (!session || session.userId !== user.id) { json(res, 404, { error: 'Upload session not found' }); return true; }
      const offset = Number(url.searchParams.get('offset') ?? 0);
      if (!Number.isSafeInteger(offset) || offset < 0) { json(res, 400, { error: 'Invalid chunk offset' }); return true; }
      const fh = await open(session.tempPath, 'r+');
      let written = 0;
      try {
        for await (const chunk of req) {
          written += chunk.length;
          if (written > MAX_CHUNK_BYTES) throw Object.assign(new Error('Chunk exceeds 16 MiB limit'), { status: 413 });
          await fh.write(chunk, 0, chunk.length, offset + written - chunk.length);
        }
      } finally {
        await fh.close();
      }
      session.received = Math.max(session.received, offset + written);
      json(res, 200, { ok: true, received: session.received });
      return true;
    }

    const completeMatch = /^\/api\/files\/upload\/([a-f0-9-]{36})\/complete$/.exec(url.pathname);
    if (req.method === 'POST' && completeMatch) {
      const id = completeMatch[1];
      if (!UPLOAD_ID_RE.test(id)) { json(res, 400, { error: 'Invalid upload ID' }); return true; }
      const session = uploads.get(id);
      if (!session || session.userId !== user.id) { json(res, 404, { error: 'Upload session not found' }); return true; }
      const info = await stat(session.tempPath).catch(() => null);
      if (!info || info.size !== session.expectedSize) {
        json(res, 409, { error: `Upload incomplete (${info?.size ?? 0} / ${session.expectedSize} bytes)` });
        return true;
      }
      await rename(session.tempPath, session.target);
      uploads.delete(id);
      audit?.(user.id, 'files.uploaded', 'info');
      const realRoot = await ensureDirs();
      json(res, 200, { ok: true, path: relative(realRoot, session.target).replaceAll('\\', '/'), size: info.size });
      return true;
    }

    json(res, 404, { error: 'Files endpoint not found' });
    return true;
  };
}

import { createMediaProcessor, probeMedia } from './mediaProcessor.mjs';
import { mediaExecutable } from './mediaExecutables.mjs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const execFileAsync = promisify(execFile);
const TEXT_SUB_CODECS = new Set(['subrip', 'srt', 'ass', 'ssa', 'mov_text', 'webvtt', 'text']);
async function probeEmbeddedSubtitles(filePath) {
  try {
    const { stdout } = await execFileAsync(mediaExecutable('ffprobe'), ['-v', 'quiet', '-print_format', 'json', '-show_streams', '-select_streams', 's', filePath], { timeout: 4000, maxBuffer: 512 * 1024 });
    const parsed = JSON.parse(stdout);
    const streams = Array.isArray(parsed?.streams) ? parsed.streams : [];
    return streams
      .map((s, streamOrder) => ({ streamOrder, codec: String(s?.codec_name ?? '').toLowerCase(), language: String(s?.tags?.language ?? 'und'), title: String(s?.tags?.title ?? '') }))
      .filter(s => TEXT_SUB_CODECS.has(s.codec));
  } catch {
    return [];
  }
}
import { matchSidecarSubtitles, parseMediaMetadata, serverSrtToWebVtt } from './mediaMetadata.mjs';
import { opendir, realpath, open, readdir, readFile, statfs, mkdir, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { constants } from 'node:fs';
import { basename, dirname, extname, resolve, relative, sep, delimiter, join } from 'node:path';
import { createHash } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { parseMediaRange } from './mediaRange.mjs';
import { mediaDiagnostics } from './mediaDiagnostics.mjs';

// Original Locat api/mediaTypes.ts, excluding SVG/HTML and unsupported HEIF.
const types = {
  '.mp4': ['video', 'video/mp4'], '.m4v': ['video', 'video/mp4'], '.mov': ['video', 'video/quicktime'], '.mkv': ['video', 'video/x-matroska'], '.webm': ['video', 'video/webm'], '.avi': ['video', 'video/x-msvideo'],
  '.mp3': ['audio', 'audio/mpeg'], '.m4a': ['audio', 'audio/mp4'], '.aac': ['audio', 'audio/aac'], '.flac': ['audio', 'audio/flac'], '.wav': ['audio', 'audio/wav'], '.ogg': ['audio', 'audio/ogg'], '.opus': ['audio', 'audio/ogg'],
  '.jpg': ['photo', 'image/jpeg'], '.jpeg': ['photo', 'image/jpeg'], '.png': ['photo', 'image/png'], '.webp': ['photo', 'image/webp'], '.gif': ['photo', 'image/gif'], '.bmp': ['photo', 'image/bmp'], '.avif': ['photo', 'image/avif'],
};
const inside = (root, file) => file.startsWith(root.endsWith(sep) ? root : root + sep);
const problem = (status, message) => Object.assign(new Error(message), { status });
export function createMediaLibrary(roots = (process.env.LOCAT_MEDIA_AUTHORIZED_ROOTS ?? '').split(delimiter).filter(Boolean), { maxFiles = 3000, maxEntries = 20000, maxDepth = 6, cacheMs = 60000, scanEnabled = () => true, authorize = () => false } = {}) {
  if (roots.length > 16) throw new Error('At most 16 media roots can be shared');
  roots = roots.map(root => resolve(root));
  const requiredMounts=process.platform==='linux'?(process.env.LOCAT_MEDIA_REQUIRED_MOUNTS??'').split(delimiter).filter(Boolean).map(path=>resolve(path)):[];
  async function missingMounts(){
    if(!requiredMounts.length)return new Set();
    const info=await readFile('/proc/self/mountinfo','utf8').catch(()=>'');
    const mounted=new Set(info.split(String.fromCharCode(10)).map(line=>line.split(' ')[4]?.replace(/\\([0-7]{3})/g,(_,octal)=>String.fromCharCode(parseInt(octal,8)))));
    return new Set(requiredMounts.filter(path=>!mounted.has(path)));
  }
  const processor = createMediaProcessor();
  let records = new Map();
  let libraries = [];
  let refreshedAt = 0;
  let pending;
  let truncated = false;
  const docExts = new Set(['.pdf', '.doc', '.docx', '.txt', '.md', '.csv', '.xlsx', '.pptx', '.epub', '.rtf', '.odt']);
  let docRecords = new Map();
  async function scan() {
    const next = new Map(), nextDocs = new Map(), status = [];
    let inspected = 0, capped = false;
    const missing=await missingMounts();
    for (const [index, configured] of roots.entries()) {
      if (!scanEnabled(configured)) continue;
      const mountOffline=[...missing].some(path=>configured===path||inside(path,configured));
      const root = mountOffline?null:await realpath(configured).catch(() => null);
      const library = { configured, name: basename(configured), available: !!root, mountOffline, count: 0 };
      status.push(library);
      if (!root) continue;
      const filesystem = await statfs(root).catch(() => null);
      if(filesystem){
        library.freeBytes=filesystem.bavail*filesystem.bsize;
        library.totalBytes=filesystem.blocks*filesystem.bsize;
      }
      const visited = new Set();
      async function walk(directory, depth) {
        if (!scanEnabled(configured)) return;
        if (depth > maxDepth || next.size >= maxFiles || inspected >= maxEntries) { capped = true; return; }
        const actual = await realpath(directory).catch(() => null);
        if (!actual || (actual !== root && !inside(root, actual)) || visited.has(actual)) return;
        visited.add(actual);
        const handle = await opendir(actual).catch(() => null);
        if (!handle) { library.available = false; return; }
        for await (const entry of handle) {
          if (++inspected > maxEntries || next.size >= maxFiles) { capped = true; break; }
          if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
          const path = resolve(actual, entry.name);
          if (entry.isDirectory()) { await walk(path, depth + 1); continue; }
          const ext = extname(entry.name).toLowerCase();
          const type = types[ext];
          const isDoc = !type && docExts.has(ext);
          if (!entry.isFile() || (!type && !isDoc)) continue;
          const file = await realpath(path).catch(() => null);
          if (!file || !inside(root, file)) continue;
          const fd = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)).catch(() => null);
          if (!fd) continue;
          const stat = await fd.stat().catch(() => null); await fd.close();
          if (!stat?.isFile() || !Number.isSafeInteger(stat.size)) continue;
          if (isDoc) {
            const docId = createHash('sha256').update(`${index}:${file}`).digest('hex');
            nextDocs.set(docId, { id: docId, configured, root, name: entry.name, album: basename(dirname(file)) || library.name, size: stat.size, modifiedAt: Math.round(stat.mtimeMs || 0), file });
            continue;
          }
          const id = createHash('sha256').update(JSON.stringify([index, relative(root, file)])).digest('hex');
          const meta = type[0] === 'video' ? parseMediaMetadata(entry.name) : null;
          next.set(id, { id, name: entry.name, kind: type[0], mime: type[1], size: stat.size, addedAt: stat.mtimeMs, album: library.name, root, configured, file, meta });
          library.count++;
        }
      }
      await walk(root, 0);
    }
    records = next; docRecords = nextDocs; libraries = status; truncated = capped; refreshedAt = Date.now();
  }
  async function refresh({ force = false, userId, healthOnly = false } = {}) {
    const missing=await missingMounts();
    const mountChanged=libraries.some(row=>row.mountOffline!==[...missing].some(path=>row.configured===path||inside(path,row.configured)));
    if (!pending && (force || mountChanged || !refreshedAt || Date.now() - refreshedAt >= cacheMs)) pending = scan().finally(() => { pending = undefined; });
    if (pending) await pending;
    const allowedRoots=new Set(roots.filter(root=>authorize(root,userId)));
    return { libraries: libraries.filter(library=>allowedRoots.has(library.configured)).map(library=>({name:library.name,available:library.available,mountOffline:library.mountOffline,count:library.count,freeBytes:library.available?library.freeBytes:undefined,totalBytes:library.available?library.totalBytes:undefined,scannedAt:refreshedAt})), truncated, refreshedAt, items: healthOnly?[]:[...records.values()].filter(record=>allowedRoots.has(record.configured)).map(({ id, name, kind, size, addedAt, album, meta }) => ({ id: 'server:' + id, name, kind, size, addedAt, album, source: 'server', favorite: false, position: 0, streamUrl: '/api/media/stream/' + id, ...(meta ? { meta } : {}) })) };
  }
  return {
    refresh,
    async listSubtitles(id, userId) {
      await refresh({ userId });
      const record = records.get(id);
      if (!record || record.kind !== 'video' || !authorize(record.configured, userId)) return null;
      const dir = resolve(record.file, '..');
      const siblings = await readdir(dir).catch(() => []);
      const sidecars = matchSidecarSubtitles(record.file, siblings).map((sub, index) => ({
        index,
        name: sub.name,
        language: sub.language,
        label: sub.name,
        format: sub.format,
        url: `/api/media/subtitles/${id}/${index}`,
      }));
      const embedded = (await probeEmbeddedSubtitles(record.file)).map((emb, idx) => ({
        index: sidecars.length + idx,
        name: emb.title || `Embedded Track ${idx + 1}`,
        label: emb.title || `Embedded Track ${idx + 1}`,
        language: emb.language,
        format: 'vtt',
        url: `/api/media/subtitles/${id}/${sidecars.length + idx}`,
      }));
      return [...sidecars, ...embedded];
    },
    async readSubtitle(id, index, userId) {
      await refresh({ userId });
      const record = records.get(id);
      if (!record || record.kind !== 'video' || !authorize(record.configured, userId)) return null;
      const dir = resolve(record.file, '..');
      const siblings = await readdir(dir).catch(() => []);
      const sidecars = matchSidecarSubtitles(record.file, siblings);
      const sub = sidecars[index];
      if (!sub) {
        const embedded = await probeEmbeddedSubtitles(record.file);
        const emb = embedded[index - sidecars.length];
        if (!emb) return null;
        try {
          const { stdout } = await execFileAsync(mediaExecutable('ffmpeg'), ['-v', 'error', '-i', record.file, '-map', `0:s:${emb.streamOrder}`, '-f', 'webvtt', 'pipe:1'], { timeout: 10000, maxBuffer: 4 * 1024 * 1024 });
          if (!/^\uFEFF?WEBVTT(?:[ \t]|\r?\n|$)/.test(stdout)) return null;
          return stdout;
        } catch {
          return null;
        }
      }
      const root = await realpath(record.configured).catch(() => null);
      const actual = await realpath(sub.file).catch(() => null);
      if (!root || !actual || !inside(root, actual)) return null;
      const fd = await open(actual, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)).catch(() => null);
      if (!fd) return null;
      try {
        const info = await fd.stat();
        if (!info.isFile() || info.size > 2 * 1024 * 1024) throw problem(413, 'Subtitle file is too large');
        const raw = await readFile(fd, 'utf8');
        const vtt = sub.format === 'srt' ? serverSrtToWebVtt(raw) : raw;
        if (!/^\uFEFF?WEBVTT(?:[ \t]|\r?\n|$)/.test(vtt)) throw problem(415, 'Invalid WebVTT subtitle file');
        return vtt;
      } finally {
        await fd.close().catch(() => {});
      }
    },
    async resolveForUser(id, userId) {
      await refresh({ userId });
      const record = records.get(id);
      if (!record || !authorize(record.configured, userId)) return null;
      if ([...(await missingMounts())].some(path=>record.configured===path||inside(path,record.configured)))return null;
      return { id: record.id, kind: record.kind, name: record.name, file: record.file, root: record.configured };
    },
    async stream(req, res, id, { probeOnly = false, mode = "direct", audioIndex = null, startSeconds = 0, maxHeight = 1080, userId, validSession = () => false } = {}) {
      const diagnostic = mediaDiagnostics(res, id, mode, startSeconds);
      await refresh({userId});
      const record = records.get(id);
      const allowed=()=>!!record&&!res.destroyed&&validSession()&&authorize(record.configured,userId);
      const requireAccess=()=>{if(!allowed())throw problem(404,'Media not found');};
      requireAccess();
      const root = await realpath(record.configured).catch(() => null);
      const file = await realpath(record.file).catch(() => null);
      if (root !== record.root || !file || !inside(root, file)) throw problem(404, 'Media no longer available');
      const fd = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)).catch(() => null);
      if (!fd) throw problem(404, 'Media no longer available');
      const watch=setInterval(()=>{try{if(!allowed())res.destroy();}catch{res.destroy();}},1000);watch.unref();
      const inspection=new AbortController(),cancelInspection=()=>inspection.abort();
      res.once('close',cancelInspection);
      try {
        // Bind containment to the opened inode on Linux, preventing directory-swap races.
        if (process.platform === 'linux') {
          const actual = await realpath('/proc/self/fd/' + fd.fd).catch(() => null);
          if (!actual || !inside(root, actual)) throw problem(404, 'Media no longer available');
        }
        const stat = await fd.stat();
        if (!stat.isFile()) throw problem(404, 'Media no longer available');
        if (probeOnly) { const probe=await probeMedia(fd,{diagnostic,signal:inspection.signal});requireAccess();return probe; }
        if (mode !== 'direct') {
          if (record.kind !== 'video') throw problem(415, 'Conversion is only available for video');
          if (req.method !== 'GET') throw problem(405, 'Conversion requires GET');
          if (req.headers.range && req.headers.range !== 'bytes=0-') throw problem(416, 'Progressive conversion cannot seek');
          const probe = await probeMedia(fd,{diagnostic,signal:inspection.signal});
          if (probe.strategy === 'unsupported') throw problem(415, 'No video stream detected');
          if (mode === 'remux' && !['direct', 'remux'].includes(probe.strategy)) throw problem(415, 'This file requires transcoding');
          if (audioIndex !== null && !probe.audioTracks.some(track => track.index === audioIndex)) throw problem(400, 'Audio track not found');
          if(startSeconds && mode==='remux')throw problem(400,'Remux seeking cannot guarantee a decodable keyframe. Choose H.264/AAC conversion to seek.');
          if(startSeconds && (!probe.durationSeconds || startSeconds>=probe.durationSeconds))throw problem(416,'Conversion start is outside the known video duration');
          requireAccess();
          const audioCodec=audioIndex===null?probe.audioCodec:probe.audioTracks.find(track=>track.index===audioIndex)?.codec;
          const convertAudio=mode==='remux'&&!!audioCodec&&!['aac','mp3'].includes(audioCodec);
          return await processor.stream(fd, res, { transcode: mode === 'transcode', convertAudio, audioIndex, startSeconds, maxHeight, diagnostic });
        }
        requireAccess();
        const range = parseMediaRange(req.headers.range ?? null, stat.size);
        const headers = { 'Accept-Ranges': 'bytes', 'Content-Type': record.mime, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin', 'Content-Disposition': 'inline' };
        if (range.status === 416) { res.writeHead(416, { ...headers, 'Content-Range': `bytes */${stat.size}` }); res.end(); return; }
        headers['Content-Length'] = String(Math.max(0, range.end - range.start + 1));
        if (range.status === 206) headers['Content-Range'] = `bytes ${range.start}-${range.end}/${stat.size}`;
        res.writeHead(range.status, headers);
        if (req.method === 'HEAD' || stat.size === 0) { res.end(); return; }
        const stream = fd.createReadStream({ start: range.start, end: range.end, autoClose: false });
        const abort = () => stream.destroy(); res.once('close', abort);
        try { await pipeline(stream, res); } catch (error) { if (!res.destroyed) throw error; }
        finally { res.off('close', abort); }
      } catch(error) { if(error.code==='PROBE_CANCELLED'&&res.destroyed){diagnostic('client_cancelled');return;}diagnostic('request_error', { status: error.status ?? 500, reason: error.code ?? 'MEDIA_REQUEST', message: error.status ? error.message : undefined }); throw error; }
      finally { res.off('close',cancelInspection);clearInterval(watch);await fd.close(); }
    },
    async listDocs(userId) {
      await refresh({ userId });
      const out = [];
      for (const d of docRecords.values()) {
        if (!authorize(d.configured, userId)) continue;
        out.push({ id: d.id, name: d.name, album: d.album, size: d.size, modifiedAt: d.modifiedAt });
      }
      return out.sort((a, b) => b.modifiedAt - a.modifiedAt);
    },
    async streamDoc(req, res, id, userId, validSession) {
      await refresh({ userId });
      const d = docRecords.get(id);
      if (!d || !authorize(d.configured, userId) || !validSession()) return false;
      const root = await realpath(d.configured).catch(() => null);
      const actual = await realpath(d.file).catch(() => null);
      if (root !== d.root || !actual || !inside(root, actual)) return false;
      const fd = await open(actual, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)).catch(() => null);
      if (!fd) return false;
      try {
        const info = await fd.stat();
        if (!info.isFile() || !validSession() || !authorize(d.configured, userId) || res.destroyed) return false;
        const pdf = extname(d.name).toLowerCase() === '.pdf';
        const filename = encodeURIComponent(d.name).replace(/['()*]/g, character => '%' + character.charCodeAt(0).toString(16));
        res.writeHead(200, {
          'Content-Type': pdf ? 'application/pdf' : 'application/octet-stream',
          'Content-Length': String(info.size),
          'Content-Disposition': (pdf ? 'inline' : 'attachment') + "; filename*=UTF-8''" + filename,
          'Cache-Control': 'private, no-store',
          'X-Content-Type-Options': 'nosniff',
        });
        if (req.method === 'HEAD' || info.size === 0) res.end();
        else await pipeline(fd.createReadStream({ autoClose: false, end: info.size - 1 }), res);
        return true;
      } catch (error) {
        if (!res.destroyed) throw error;
        return true;
      } finally { await fd.close(); }
    },
    async readLyrics(id, userId) {
      await refresh({ userId });
      const record = records.get(id);
      if (!record || record.kind !== 'audio' || !authorize(record.configured, userId)) return null;
      const dir = resolve(record.file, '..');
      const stem = basename(record.file, extname(record.file));
      const siblings = await readdir(dir).catch(() => []);
      const match = siblings.find(name => name.toLowerCase() === `${stem.toLowerCase()}.lrc`);
      if (!match) return null;
      const root = await realpath(record.configured).catch(() => null);
      const actual = await realpath(join(dir, match)).catch(() => null);
      if (!root || !actual || !inside(root, actual)) return null;
      const fd = await open(actual, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)).catch(() => null);
      if (!fd) return null;
      try {
        const info = await fd.stat();
        if (!info.isFile() || info.size > 512 * 1024) return null;
        return await fd.readFile({ encoding: 'utf8' });
      } finally {
        await fd.close();
      }
    },
    async findDuplicates(userId) {
      await refresh({ userId });
      const bySize = new Map();
      for (const [id, rec] of records.entries()) {
        if (!authorize(rec.configured, userId)) continue;
        if (rec.kind !== 'video' && rec.kind !== 'photo' && rec.kind !== 'audio') continue;
        if (!rec.size || rec.size < 1024) continue;
        const arr = bySize.get(rec.size) ?? [];
        arr.push({ id, ...rec });
        bySize.set(rec.size, arr);
      }
      const groups = [];
      let totalReclaimable = 0;
      for (const [size, bucket] of bySize.entries()) {
        if (bucket.length < 2) continue;
        const byHash = new Map();
        for (const item of bucket.slice(0, 50)) {
          const fd = await open(item.file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)).catch(() => null);
          if (!fd) continue;
          try {
            const head = Buffer.alloc(Math.min(65536, size));
            await fd.read(head, 0, head.length, 0);
            const tailLen = size > 65536 ? Math.min(65536, size - 65536) : 0;
            const tail = Buffer.alloc(tailLen);
            if (tailLen > 0) await fd.read(tail, 0, tailLen, size - tailLen);
            const sig = createHash('sha256').update(String(size)).update(head).update(tail).digest('hex');
            const list = byHash.get(sig) ?? [];
            list.push({ id: item.id, name: item.name, album: item.album, kind: item.kind, size: item.size, path: item.file });
            byHash.set(sig, list);
          } finally {
            await fd.close();
          }
        }
        for (const [hash, items] of byHash.entries()) {
          if (items.length < 2) continue;
          const reclaimableBytes = size * (items.length - 1);
          totalReclaimable += reclaimableBytes;
          groups.push({ hash, size, reclaimableBytes, items });
        }
      }
      groups.sort((a, b) => b.reclaimableBytes - a.reclaimableBytes);
      return { groups: groups.slice(0, 100), totalReclaimable };
    },
    async deleteDuplicate(id, userId) {
      await refresh({ userId });
      const record = records.get(id);
      if (!record || !authorize(record.configured, userId)) return false;
      const root = await realpath(record.configured).catch(() => null);
      const actual = await realpath(record.file).catch(() => null);
      if (!root || !actual || !inside(root, actual)) return false;
      await unlink(actual);
      records.delete(id);
      return true;
    },
    async thumbnail(id, userId) {
      await refresh({ userId });
      const record = records.get(id);
      if (!record || !authorize(record.configured, userId)) return null;
      if (record.kind !== 'video' && record.kind !== 'photo') return null;
      const thumbDir = join(tmpdir(), 'locat-thumbs');
      await mkdir(thumbDir, { recursive: true });
      const thumbFile = join(thumbDir, `${id}.jpg`);
      const cached = await readFile(thumbFile).catch(() => null);
      if (cached && cached.length > 0) return cached;
      const args = ['-y', '-i', record.file, '-frames:v', '1', '-vf', 'scale=320:-2', '-q:v', '5', thumbFile];
      try {
        if (record.kind === 'video') {
          await execFileAsync(mediaExecutable('ffmpeg'), ['-y', '-ss', '1', '-i', record.file, '-frames:v', '1', '-vf', 'scale=320:-2', '-q:v', '5', thumbFile], { timeout: 8000 })
            .catch(() => execFileAsync(mediaExecutable('ffmpeg'), args, { timeout: 8000 }));
        } else {
          await execFileAsync(mediaExecutable('ffmpeg'), args, { timeout: 6000 });
        }
        return await readFile(thumbFile).catch(() => null);
      } catch {
        return null;
      }
    },
  };
}

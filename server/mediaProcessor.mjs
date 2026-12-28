import { mediaExecutable } from './mediaExecutables.mjs';
import { spawn } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { openMediaInput } from './mediaInput.mjs';
import { mediaProgress } from './mediaProgress.mjs';

/** Original Locat mediaProbe policy. A recommendation never guarantees client decoder support. */
export function playbackStrategy(container, videoCodec, audioCodec) {
  const name = container.toLowerCase().split(',')[0], video = videoCodec?.toLowerCase(), audio = audioCodec?.toLowerCase();
  if (!video) return { strategy: 'unsupported', reason: 'No video stream detected' };
  if (['mov', 'mp4', 'm4a', '3gp', '3g2', 'mj2'].includes(name) && video === 'h264' && (!audio || ['aac', 'mp3'].includes(audio))) return { strategy: 'direct', reason: 'Browser-friendly MP4/H.264 stream' };
  if (['matroska', 'webm'].includes(name) && video === 'vp9' && (!audio || ['opus', 'vorbis'].includes(audio))) return { strategy: 'direct', reason: 'WebM-compatible streams; client support varies' };
  if (video === 'h264') return { strategy: 'remux', reason: !audio || ['aac','mp3'].includes(audio) ? 'Compatible streams can be copied into MP4; client support varies' : 'H.264 video can be copied; audio needs AAC conversion' };
  return { strategy: 'transcode', reason: 'H.264/AAC conversion is recommended' };
}
const unavailable = (message, code = 'PROBE_FAILED') => Object.assign(new Error(message), { status: 503, code });
/** Feed only a previously authorized OPEN file: no child can reopen a replaced pathname. */
let activeProbes = 0;
export async function probeMedia(fd, { executable = mediaExecutable('ffprobe'), timeoutMs = 8000, diagnostic = () => {}, signal, spawnWorker = spawn, inputMode } = {}) {
  if(signal?.aborted)throw unavailable('Media inspection cancelled','PROBE_CANCELLED');
  if (activeProbes >= 2) throw unavailable('Media inspection capacity reached', 'PROBE_CAPACITY');
  activeProbes++;
  let source, exited,killTimer;
  try {
    try{source=await openMediaInput(fd,{mode:inputMode});}catch{throw unavailable('Could not open authorized media input','INPUT_TRANSPORT');}
    if(signal?.aborted)throw unavailable('Media inspection cancelled','PROBE_CANCELLED');
    return await new Promise((resolve, reject) => {
    const child = spawnWorker(executable, ['-v', 'error', '-show_entries', 'format=format_name,duration:stream=index,codec_type,codec_name,width,height:stream_tags=language,title', '-of', 'json', '-format_whitelist', 'mov,matroska,webm,avi', '-i', source.url], { shell: false, windowsHide: true, stdio: source.stdio });
    exited=new Promise(resolve=>child.once('close',resolve));
    child.once('spawn', () => diagnostic('probe_spawn'));
    child.once('close', (code, signal) => diagnostic('probe_exit', { code, signal }));
    let input;
    let output = '', stderrBytes = 0, settled = false;
    const abort=()=>finish(unavailable('Media inspection cancelled','PROBE_CANCELLED'));
    function finish(error, value) { if (settled) return; settled = true; clearTimeout(timer);signal?.removeEventListener('abort',abort);input?.destroy(); if (error) { child.kill();killTimer=setTimeout(()=>child.kill('SIGKILL'),1000);killTimer.unref?.();diagnostic(error.code==='PROBE_CANCELLED'?'probe_cancelled':'probe_failed',{reason:error.code});reject(error); } else resolve(value); }
    const timer = setTimeout(() => finish(unavailable('Media inspection timed out', 'PROBE_TIMEOUT')), timeoutMs);
    signal?.addEventListener('abort',abort,{once:true});
    child.stdout.on('data', chunk => { output += chunk; if (output.length > 256000) finish(unavailable('Media metadata exceeded its limit', 'PROBE_METADATA_LIMIT')); });
    child.stderr.on('data', chunk => { stderrBytes += chunk.length; if (stderrBytes > 16000) finish(unavailable('Media inspection failed', 'PROBE_STDERR_LIMIT')); });
    child.on('error', () => finish(unavailable('FFprobe is unavailable', 'PROBE_SPAWN')));
    child.on('close', code => {
      if (settled) return;
      if (code !== 0) return finish(unavailable('Media inspection failed; progressive input may not support this container', 'PROBE_EXIT'));
      try {
        const data = JSON.parse(output), streams = Array.isArray(data.streams) ? data.streams : [];
        const video = streams.find(stream => stream.codec_type === 'video'), audio = streams.find(stream => stream.codec_type === 'audio');
        const duration = Number(data.format?.duration), container = String(data.format?.format_name ?? 'unknown');
        const audioTracks = streams.filter(stream => stream.codec_type === 'audio').slice(0, 32).map(stream => ({ index: stream.index, codec: stream.codec_name ?? 'unknown', language: stream.tags?.language ?? 'und', title: String(stream.tags?.title ?? '').slice(0, 100) }));
        finish(null, { container, videoCodec: video?.codec_name ?? null, audioCodec: audio?.codec_name ?? null, durationSeconds: Number.isFinite(duration) && duration > 0 ? duration : null, width: video?.width ?? null, height: video?.height ?? null, audioTracks, ...playbackStrategy(container, video?.codec_name, audio?.codec_name) });
      } catch { finish(unavailable('Invalid media metadata', 'PROBE_METADATA')); }
    });
    input=source.feed(child);
    input?.on('error', () => finish(unavailable('Could not read media', 'PROBE_INPUT')));
    if(signal?.aborted)abort();
  }); } finally { await exited;if(killTimer)clearTimeout(killTimer);await source?.close();activeProbes--; }
}
export function createMediaProcessor({ maximum = 2, timeoutMs = 4 * 60 * 60 * 1000, startupMs = 30000, stallMs = 60000, executable = mediaExecutable('ffmpeg'), spawnWorker = spawn, inputMode } = {}) {
  let active = 0;
  return {
    get active() { return active; },
    async stream(fd, res, { transcode = false, convertAudio = false, audioIndex = null, startSeconds = 0, maxHeight = 1080, diagnostic = () => {} } = {}) {
      if (!Number.isSafeInteger(startSeconds) || startSeconds < 0 || startSeconds > 86400) throw Object.assign(new Error('Invalid conversion start position'), { status: 400 });
      if(startSeconds&&!transcode)throw Object.assign(new Error('Remux seeking requires H.264/AAC conversion'),{status:400});
      if(![2160,1440,1080,720,480,360,240,144].includes(maxHeight))throw Object.assign(new Error("Invalid conversion resolution"),{status:400});
      const maxWidth={2160:3840,1440:2560,1080:1920,720:1280,480:854,360:640,240:426,144:256}[maxHeight];
      if (res?.destroyed) return;
      if (active >= maximum) throw Object.assign(unavailable('Media conversion capacity reached', 'CONVERSION_CAPACITY'), { retryAfter: 10 });
      active++;
      let child, input, source, timer, killTimer, stallTimer, stopReason;
      try {
        // Linux can seek the inherited, already-authorized inode, without reopening
        // its original pathname. Other hosts get a private seekable range relay.
        try{source=await openMediaInput(fd,{mode:inputMode});}catch{throw unavailable('Could not open authorized media input','INPUT_TRANSPORT');}
        const seekable=source.url!=='pipe:0';
        // Keyframe fragmentation needs bounded keyframe spacing and no encoder
        // lookahead: initialization bytes alone cannot start browser playback.
        const args = ['-hide_banner', '-loglevel', 'error', '-progress', 'pipe:2', '-stats_period', '1', '-nostdin', '-threads', '2', ...(seekable&&startSeconds?['-ss',String(startSeconds)]:[]), '-format_whitelist', 'mov,matroska,webm,avi', '-i', source.url, ...(!seekable&&startSeconds ? ['-ss', String(startSeconds)] : []), '-map', '0:v:0', '-map', audioIndex === null ? '0:a:0?' : `0:${audioIndex}`, ...(transcode ? ['-c:v', 'libx264', '-threads', '2', '-preset', 'veryfast', '-tune', 'zerolatency', '-force_key_frames', 'expr:gte(t,n_forced*2)', '-pix_fmt', 'yuv420p', '-vf', `scale=w=\'min(${maxWidth},iw)\':h=\'min(${maxHeight},ih)\':force_original_aspect_ratio=decrease:force_divisible_by=2`, '-c:a', 'aac', '-b:a', '160k'] : convertAudio ? ['-c:v','copy','-c:a','aac','-b:a','160k'] : ['-c', 'copy']), '-sn', '-dn', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', 'pipe:1'];
        child = spawnWorker(executable, args, { shell: false, windowsHide: true, stdio: source.stdio });
        diagnostic('session_created');
        const closed = new Promise(resolve => { child.once('error', () => { diagnostic('spawn_error'); resolve({ error: true }); }); child.once('close', (code, signal) => { diagnostic('worker_exit', { code, signal }); resolve({ code }); }); });
        function cancel(reason = 'CLIENT_CANCELLED') { if(stopReason)return; stopReason=reason; diagnostic('worker_stop', { reason }); child.kill(); if(!killTimer){killTimer=setTimeout(() => child.kill('SIGKILL'), 1000);killTimer.unref?.();} input?.destroy(); }
        const disconnect = () => { if(!res.writableFinished)cancel(); };
        timer = setTimeout(() => cancel('STREAM_TIMEOUT'), timeoutMs);
        res.once('close', disconnect);
        try {
          await new Promise((resolve, reject) => { child.once('spawn', () => { diagnostic('worker_spawn'); resolve(); }); child.once('error', () => reject(unavailable('FFmpeg is unavailable', 'FFMPEG_SPAWN'))); });
          if(res.destroyed)cancel();
          input=source.feed(child);input?.on('error',()=>cancel('INPUT_READ'));
          child.stderr.on('data',mediaProgress(diagnostic));
          // Do not commit HTTP 200 for a worker that exits before producing any MP4 bytes.
          const first=await new Promise((resolve,reject)=>{
            const startup=setTimeout(()=>{cleanup();cancel('STARTUP_TIMEOUT');reject(unavailable('FFmpeg did not produce a stream before the startup deadline. Try a compatible preconverted file.', 'STARTUP_TIMEOUT'));},startupMs);
            const cleanup=()=>{clearTimeout(startup);child.stdout.off('data',ready);};
            const ready=chunk=>{child.stdout.pause();cleanup();resolve(chunk);};
            child.stdout.once('data',ready);
            void closed.then(()=>{cleanup();reject(unavailable('FFmpeg could not produce an MP4 stream. Check the source format and host conversion support.', stopReason ?? 'FFMPEG_EARLY_EXIT'));});
          });
          child.stdout.unshift(first);
          if(stopReason)throw unavailable('Conversion stopped', stopReason);
          diagnostic('worker_ready');
          let lastOutput=Date.now();
          child.stdout.on('data',()=>{lastOutput=Date.now();});
          stallTimer=setInterval(()=>{
            // A paused browser or slow consumer legitimately stops draining stdout.
            if(res.writableNeedDrain || (child.stdout.readableFlowing===false&&!child.stdout.readableEnded)){lastOutput=Date.now();return;}
            if(Date.now()-lastOutput>=stallMs)cancel('OUTPUT_STALL');
          },Math.max(1,Math.min(1000,Math.floor(stallMs/2))));
          stallTimer.unref?.();
          res.writeHead(200, { 'Content-Type': 'video/mp4', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin', 'Content-Disposition': 'inline' });
          await pipeline(child.stdout, res, { end: false });
          const result = await closed;
          if (result.code !== 0) { diagnostic('stream_failed', { reason: stopReason ?? 'FFMPEG_EXIT' }); res.destroy(); return; }
          res.end();
        } catch(error) {
          if(stopReason==='CLIENT_CANCELLED') { diagnostic('client_cancelled'); return; }
          diagnostic('stream_failed', { reason: stopReason ?? error.code ?? 'STREAM_PIPELINE', status: res.headersSent ? 200 : error.status ?? 500 });
          throw error;
        } finally { res.off('close', disconnect); if (!res.writableFinished) cancel('CLEANUP'); await closed; }
      } finally {
        if (timer) clearTimeout(timer); if (killTimer) clearTimeout(killTimer); if(stallTimer)clearInterval(stallTimer);
        input?.destroy(); await source?.close(); active--;
        diagnostic('session_cleanup', { active });
      }
    },
  };
}

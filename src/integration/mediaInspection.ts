import type { MediaProbe } from './cinemaDelivery';

const invalid = () => new Error('The server returned invalid media details. Retry inspection.');
export function validateMediaProbe(value: unknown): MediaProbe {
  if (!value || typeof value !== 'object') throw invalid();
  const data = value as MediaProbe;
  const text = (value: unknown, maximum: number) => typeof value === 'string' && value.length <= maximum;
  const codec = (value: unknown) => value === null || text(value, 100);
  const dimension = (value: unknown) => value === null || (typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 65536);
  if (!text(data.container, 200) || !text(data.reason, 500) || !codec(data.videoCodec) || !codec(data.audioCodec)
    || !dimension(data.width) || !dimension(data.height)
    || !(data.durationSeconds === null || (typeof data.durationSeconds === 'number' && Number.isFinite(data.durationSeconds) && data.durationSeconds > 0))
    || !['direct', 'remux', 'transcode', 'unsupported'].includes(data.strategy)
    || !Array.isArray(data.audioTracks) || data.audioTracks.length > 32) throw invalid();
  const indices = new Set<number>();
  for (const track of data.audioTracks) {
    if (!track || !Number.isSafeInteger(track.index) || track.index < 0 || track.index > 999 || indices.has(track.index)
      || !text(track.codec, 100) || !text(track.language, 100) || !text(track.title, 100)) throw invalid();
    indices.add(track.index);
  }
  return data;
}

/** Inspection never starts a conversion or retries one. Bound body and lifetime. */
export async function inspectMedia(streamUrl: string, signal: AbortSignal): Promise<MediaProbe> {
  if (!/^\/api\/media\/stream\/[a-f0-9]{64}$/.test(streamUrl)) throw invalid();
  signal.throwIfAborted();
  const control = new AbortController();
  const cancel = () => control.abort();
  let timedOut = false;
  signal.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(() => { timedOut = true; control.abort(); }, 15000);
  try {
    const response = await fetch(streamUrl.replace('/stream/', '/probe/'), { credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal: control.signal });
    if (Number(response.headers.get('content-length') ?? 0) > 65536) { await response.body?.cancel(); throw invalid(); }
    const reader = response.body?.getReader();
    if (!reader) throw invalid();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        control.signal.throwIfAborted();
        if (done) break;
        size += value.length;
        if (size > 65536) throw invalid();
        chunks.push(value);
      }
    } finally { await reader.cancel().catch(() => {}); }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    let data;
    try { data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { throw invalid(); }
    if (!response.ok) throw new Error(typeof data?.error === 'string' ? data.error.slice(0, 500) : 'Media inspection failed. Retry when the server is reachable.');
    return validateMediaProbe(data);
  } catch (error) {
    if (timedOut) throw new Error('Media inspection timed out. Retry when the server is reachable.');
    throw error;
  } finally { clearTimeout(timer); signal.removeEventListener('abort', cancel); }
}

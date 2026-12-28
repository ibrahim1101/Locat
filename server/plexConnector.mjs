import { isIP } from 'node:net';

const PRIVATE_HOST_RE = /^(?:127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[0-1])\.\d+\.\d+|localhost|\[::1\])$/i;
const MAX_RESPONSE_BYTES = 256 * 1024;

function validatePlexOrigin(raw) {
  if (!raw) return null;
  let url;
  try { url = new URL(raw); } catch { throw new Error('LOCAT_PLEX_URL must be a valid URL'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('LOCAT_PLEX_URL must be an HTTP(S) origin without credentials or query');
  }
  // Security: disallow arbitrary external HTTP or cloud metadata endpoints.
  const host = url.hostname.toLowerCase();
  const isPrivate = PRIVATE_HOST_RE.test(host) || host.endsWith('.local') || host.endsWith('.lan');
  if (url.protocol === 'http:' && !isPrivate) {
    throw new Error('LOCAT_PLEX_URL requires HTTPS for non-LAN hosts');
  }
  if (isIP(host) === 4 && host.startsWith('169.254.')) {
    throw new Error('Link-local metadata addresses are not allowed for LOCAT_PLEX_URL');
  }
  return url.origin;
}

async function readBoundedJson(res) {
  const declared = Number(res.headers.get('content-length') ?? 0);
  if (declared > MAX_RESPONSE_BYTES) throw Object.assign(new Error('Plex response exceeded size limit'), { status: 502 });
  const reader = res.body?.getReader();
  if (!reader) throw Object.assign(new Error('Invalid Plex response body'), { status: 502 });
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw Object.assign(new Error('Plex response exceeded size limit'), { status: 502 });
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.byteLength; }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(merged));
}

/**
 * Optional read-only Plex interoperability bridge (operator-configured only).
 * Never exposes the Plex token to the browser, never follows redirects,
 * and allows only strictly sanitized library metadata fields.
 */
export function createPlexConnector(env = process.env, fetchImpl = fetch) {
  const origin = validatePlexOrigin(env.LOCAT_PLEX_URL?.trim() ?? '');
  const token = env.LOCAT_PLEX_TOKEN?.trim() ?? '';
  const configured = Boolean(origin && token);

  return {
    get configured() { return configured; },
    async listLibraries() {
      if (!configured) return { configured: false, libraries: [] };
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      timer.unref?.();
      try {
        const res = await fetchImpl(`${origin}/library/sections`, {
          method: 'GET',
          redirect: 'error',
          signal: controller.signal,
          headers: { Accept: 'application/json', 'X-Plex-Token': token },
        });
        if (!res.ok) throw Object.assign(new Error('Plex server returned an error'), { status: 502 });
        const data = await readBoundedJson(res);
        const dirs = Array.isArray(data?.MediaContainer?.Directory) ? data.MediaContainer.Directory : [];
        return {
          configured: true,
          libraries: dirs.slice(0, 32).map(row => ({
            key: String(row.key ?? '').slice(0, 32),
            title: String(row.title ?? 'Library').slice(0, 120),
            type: ['movie', 'show', 'artist', 'photo'].includes(row.type) ? row.type : 'other',
          })),
        };
      } catch (err) {
        if (err.status) throw err;
        throw Object.assign(new Error('Plex server unavailable'), { status: 502 });
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

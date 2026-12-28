import { createHash, createHmac, randomBytes } from 'node:crypto';
import { isIP } from 'node:net';

function hashShareToken(token) {
  return createHash('sha256').update(`locat-share:${token}`).digest('hex');
}

function isSafeWebhookUrl(raw) {
  let parsed;
  try { parsed = new URL(String(raw ?? '')); } catch { return null; }
  if (!['https:', 'http:'].includes(parsed.protocol)) return null;
  if (parsed.username || parsed.password) return null;
  const host = parsed.hostname.toLowerCase();
  if (host === '169.254.169.254' || host === 'metadata.google.internal' || host.startsWith('169.254.')) return null;
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1') return null;
  if (isIP(host) === 6 && host.startsWith('fe80:')) return null;
  return parsed.toString();
}

export async function dispatchWebhook(webhook, eventName, payload) {
  const safeUrl = isSafeWebhookUrl(webhook.url);
  if (!safeUrl) return { ok: false, status: 0, error: 'Blocked URL' };
  const isDiscord = /discord(?:app)?\.com\/api\/webhooks\//i.test(safeUrl);
  const isSlack = /hooks\.slack\.com\/services\//i.test(safeUrl);
  const summary = `**Locat · ${eventName}** — ${payload?.message || JSON.stringify(payload ?? {}).slice(0, 400)}`;
  const bodyObj = isDiscord
    ? { content: summary, username: 'Locat' }
    : isSlack
      ? { text: summary }
      : { event: eventName, timestamp: Date.now(), data: payload };
  const bodyStr = JSON.stringify(bodyObj);
  const sig = createHmac('sha256', webhook.secret).update(bodyStr).digest('hex');
  try {
    const res = await fetch(safeUrl, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(6000),
      headers: {
        'Content-Type': 'application/json',
        ...(!isDiscord && !isSlack ? { 'X-Locat-Event': eventName, 'X-Locat-Signature': `sha256=${sig}` } : {}),
      },
      body: bodyStr,
    });
    return { ok: res.ok, status: res.status };
  } catch (err) {
    return { ok: false, status: 0, error: err instanceof Error ? err.message : 'Network error' };
  }
}

export function createEcosystemHandler({ db, sessionUser, body, json, mediaLibrary }) {
  const clipboards = new Map();
  const watchParties = new Map();
  const sharedAlbums = new Map();
  return async function handleEcosystem(req, res, url, trustedOrigin) {
    // ── Public expiring share download (token-authenticated) ──────────────
    const shareDl = /^\/api\/share\/d\/([a-f0-9]{48})$/.exec(url.pathname);
    if (req.method === 'GET' && shareDl) {
      const tokenHash = hashShareToken(shareDl[1]);
      const link = db.consumeShareLink(tokenHash);
      if (!link) { json(res, 404, { error: 'Share link expired, revoked, or download limit reached' }); return true; }
      const record = await mediaLibrary.resolveForUser(link.mediaId, link.userId).catch(() => null);
      if (!record) { json(res, 404, { error: 'Shared media is no longer available' }); return true; }
      await mediaLibrary.stream(req, res, link.mediaId, { userId: link.userId, validSession: () => true });
      return true;
    }

    const isEco = url.pathname.startsWith('/api/calendar')
      || url.pathname.startsWith('/api/workspace')
      || url.pathname.startsWith('/api/automate')
      || url.pathname.startsWith('/api/share')
      || url.pathname.startsWith('/api/clipboard')
      || url.pathname.startsWith('/api/watch-party')
      || url.pathname.startsWith('/api/shared-albums')
      || url.pathname.startsWith('/api/extensions');
    if (!isEco) return false;

    const user = sessionUser(req);
    if (!user) { json(res, 401, { error: 'Not authenticated' }); return true; }
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.headers.origin !== trustedOrigin) {
      json(res, 403, { error: 'Origin mismatch' });
      return true;
    }

    // ── Calendar Events & Reminders ───────────────────────────────────────
    if (url.pathname === '/api/calendar') {
      if (req.method === 'GET') { json(res, 200, { events: db.listCalendarEvents(user.id) }); return true; }
      if (req.method === 'POST') {
        const input = await body(req);
        const title = typeof input?.title === 'string' ? input.title.trim().slice(0, 120) : '';
        const startsAt = Number(input?.startsAt);
        if (!title || !Number.isFinite(startsAt)) { json(res, 400, { error: 'Title and valid date/time are required' }); return true; }
        const id = randomBytes(16).toString('hex');
        const event = db.createCalendarEvent({
          id, userId: user.id, title,
          description: typeof input?.description === 'string' ? input.description.trim().slice(0, 500) : '',
          startsAt: Math.floor(startsAt),
          category: ['personal', 'media', 'server', 'reminder'].includes(input?.category) ? input.category : 'reminder',
        });
        json(res, 201, { event });
        return true;
      }
    }
    const calMatch = /^\/api\/calendar\/([a-f0-9]{32})$/.exec(url.pathname);
    if (calMatch) {
      if (req.method === 'PATCH') {
        const input = await body(req);
        const updated = db.toggleCalendarEvent(user.id, calMatch[1], Boolean(input?.completed));
        if (!updated) { json(res, 404, { error: 'Event not found' }); return true; }
        json(res, 200, { ok: true });
        return true;
      }
      if (req.method === 'DELETE') {
        if (!db.deleteCalendarEvent(user.id, calMatch[1])) { json(res, 404, { error: 'Event not found' }); return true; }
        json(res, 200, { ok: true });
        return true;
      }
    }

    // ── Workspace Tasks & Notes ───────────────────────────────────────────
    if (url.pathname === '/api/workspace') {
      if (req.method === 'GET') { json(res, 200, { items: db.listWorkspaceItems(user.id) }); return true; }
      if (req.method === 'POST') {
        const input = await body(req);
        const title = typeof input?.title === 'string' ? input.title.trim().slice(0, 120) : '';
        if (!title) { json(res, 400, { error: 'Title is required' }); return true; }
        const id = randomBytes(16).toString('hex');
        const item = db.createWorkspaceItem({
          id, userId: user.id,
          kind: input?.kind === 'note' ? 'note' : 'task',
          title,
          body: typeof input?.body === 'string' ? input.body.slice(0, 4000) : '',
          status: ['todo', 'doing', 'done'].includes(input?.status) ? input.status : 'todo',
        });
        json(res, 201, { item });
        return true;
      }
    }
    const wsMatch = /^\/api\/workspace\/([a-f0-9]{32})$/.exec(url.pathname);
    if (wsMatch) {
      if (req.method === 'PATCH') {
        const input = await body(req);
        if (!db.updateWorkspaceItem(user.id, wsMatch[1], input ?? {})) { json(res, 404, { error: 'Item not found' }); return true; }
        json(res, 200, { ok: true });
        return true;
      }
      if (req.method === 'DELETE') {
        if (!db.deleteWorkspaceItem(user.id, wsMatch[1])) { json(res, 404, { error: 'Item not found' }); return true; }
        json(res, 200, { ok: true });
        return true;
      }
    }

    // ── Automate / Outgoing Webhooks ──────────────────────────────────────
    if (url.pathname === '/api/automate/webhooks') {
      if (req.method === 'GET') { json(res, 200, { webhooks: db.listWebhooks(user.id) }); return true; }
      if (req.method === 'POST') {
        const input = await body(req);
        const label = typeof input?.label === 'string' ? input.label.trim().slice(0, 60) : 'Webhook';
        const safeUrl = isSafeWebhookUrl(input?.url);
        if (!safeUrl) { json(res, 400, { error: 'Enter a valid external/LAN HTTP(S) webhook URL (localhost & cloud metadata IPs are blocked).' }); return true; }
        const allowedEvents = ['media.added', 'clip.created', 'share.created', 'calendar.reminder', 'login.failed'];
        const events = Array.isArray(input?.events) ? input.events.filter(e => allowedEvents.includes(e)) : ['media.added'];
        if (!events.length) { json(res, 400, { error: 'Select at least one trigger event' }); return true; }
        const id = randomBytes(16).toString('hex');
        const secret = randomBytes(24).toString('hex');
        db.createWebhook({ id, userId: user.id, label, url: safeUrl, events, secret });
        json(res, 201, { id, label, url: safeUrl, events, secret });
        return true;
      }
    }
    const whTest = /^\/api\/automate\/webhooks\/([a-f0-9]{32})\/test$/.exec(url.pathname);
    if (req.method === 'POST' && whTest) {
      const hook = db.getWebhookOwned(user.id, whTest[1]);
      if (!hook) { json(res, 404, { error: 'Webhook not found' }); return true; }
      const result = await dispatchWebhook(hook, 'locat.test', { message: 'Test ping from Locat Automate' });
      db.recordWebhookResult(user.id, hook.id, result.ok ? `OK ${result.status}` : `ERR ${result.status || result.error}`);
      json(res, 200, result);
      return true;
    }
    const whDel = /^\/api\/automate\/webhooks\/([a-f0-9]{32})$/.exec(url.pathname);
    if (req.method === 'DELETE' && whDel) {
      if (!db.deleteWebhook(user.id, whDel[1])) { json(res, 404, { error: 'Webhook not found' }); return true; }
      json(res, 200, { ok: true });
      return true;
    }

    // ── Expiring Share Links ──────────────────────────────────────────────
    if (url.pathname === '/api/share/links') {
      if (req.method === 'GET') { json(res, 200, { links: db.listShareLinks(user.id) }); return true; }
      if (req.method === 'POST') {
        const input = await body(req);
        const mediaId = typeof input?.mediaId === 'string' && /^[a-f0-9]{64}$/.test(input.mediaId) ? input.mediaId : null;
        if (!mediaId) { json(res, 400, { error: 'Select a valid server media item to share' }); return true; }
        const record = await mediaLibrary.resolveForUser(mediaId, user.id).catch(() => null);
        if (!record) { json(res, 404, { error: 'Media item not found or inaccessible' }); return true; }
        const hours = Math.max(1, Math.min(24 * 30, Math.floor(Number(input?.expiresHours) || 24)));
        const maxDownloads = Math.max(1, Math.min(100, Math.floor(Number(input?.maxDownloads) || 5)));
        const token = randomBytes(24).toString('hex');
        const id = randomBytes(16).toString('hex');
        const expiresAt = Date.now() + hours * 3600 * 1000;
        db.createShareLink({ id, tokenHash: hashShareToken(token), userId: user.id, mediaId, label: record.name, maxDownloads, expiresAt });
        json(res, 201, { id, url: `${trustedOrigin}/api/share/d/${token}`, label: record.name, maxDownloads, expiresAt });
        return true;
      }
    }
    const shDel = /^\/api\/share\/links\/([a-f0-9]{32})$/.exec(url.pathname);
    if (req.method === 'DELETE' && shDel) {
      if (!db.revokeShareLink(user.id, shDel[1])) { json(res, 404, { error: 'Share link not found' }); return true; }
      json(res, 200, { ok: true });
      return true;
    }

    // ── Extensions / Optional TMDB Metadata Lookup ────────────────────────
    if (req.method === 'GET' && url.pathname === '/api/extensions/status') {
      json(res, 200, {
        plugins: [
          { id: 'filename-parser', name: 'Smart Filename Parser', status: 'active', description: 'Extracts title, year, season/episode, 4K/HDR & codec tags locally.' },
          { id: 'sidecar-subs', name: 'Sidecar Subtitle Auto-Detect', status: 'active', description: 'Matches local .srt/.vtt files and converts to safe WebVTT.' },
          { id: 'opensubtitles-search', name: 'Subtitle Web Search', status: 'active', description: 'One-click OpenSubtitles & SubDL lookup from Cinema player.' },
          { id: 'eq-apo-export', name: 'Equalizer APO Exporter', status: 'active', description: 'Exports IEM/headset profiles to system-wide Windows Equalizer APO config.' },
          { id: 'webhooks', name: 'HMAC Outgoing Webhooks', status: 'active', description: 'Signed automation triggers for media, clips, shares, and reminders.' },
          { id: 'tmdb', name: 'TMDB Metadata & Posters', status: process.env.LOCAT_TMDB_API_KEY ? 'active' : 'needs-key', description: process.env.LOCAT_TMDB_API_KEY ? 'Connected via LOCAT_TMDB_API_KEY.' : 'Set LOCAT_TMDB_API_KEY in host environment to fetch live posters & synopses.' },
        ],
      });
      return true;
    }
    if (url.pathname === '/api/shared-albums') {
      if (req.method === 'GET') {
        const list = [...sharedAlbums.values()].filter(a => a.ownerId === user.id || a.contactIds.includes(user.id));
        json(res, 200, { albums: list });
        return true;
      }
      if (req.method === 'POST') {
        const input = await body(req, 8192);
        const title = typeof input?.title === 'string' ? input.title.trim().slice(0, 80) : '';
        const folder = typeof input?.folder === 'string' ? input.folder.trim().slice(0, 120) : '';
        const contactIds = Array.isArray(input?.contactIds) ? input.contactIds.filter(x => typeof x === 'string' && x.length <= 64).slice(0, 20) : [];
        if (!title || !folder) { json(res, 400, { error: 'Title and folder are required' }); return true; }
        const album = { id: randomBytes(12).toString('hex'), ownerId: user.id, ownerName: user.displayName || user.username || 'Host', title, folder, contactIds, createdAt: Date.now() };
        sharedAlbums.set(album.id, album);
        json(res, 201, { album });
        return true;
      }
    }
    const albumDel = /^\/api\/shared-albums\/([a-f0-9]{24})$/.exec(url.pathname);
    if (req.method === 'DELETE' && albumDel) {
      const existing = sharedAlbums.get(albumDel[1]);
      if (!existing || existing.ownerId !== user.id) { json(res, 404, { error: 'Shared album not found' }); return true; }
      sharedAlbums.delete(albumDel[1]);
      json(res, 200, { ok: true });
      return true;
    }

    if (url.pathname === '/api/clipboard') {
      if (req.method === 'GET') {
        json(res, 200, { clips: clipboards.get(user.id) ?? [] });
        return true;
      }
      if (req.method === 'POST') {
        const input = await body(req, 32768);
        const text = typeof input?.text === 'string' ? input.text.trim() : '';
        if (!text || text.length > 16384) { json(res, 400, { error: 'Enter text up to 16 KB' }); return true; }
        const list = [{ id: randomBytes(8).toString('hex'), text, createdAt: Date.now() }, ...(clipboards.get(user.id) ?? [])].slice(0, 15);
        clipboards.set(user.id, list);
        json(res, 200, { clips: list });
        return true;
      }
      if (req.method === 'DELETE') {
        clipboards.delete(user.id);
        json(res, 200, { clips: [] });
        return true;
      }
    }

    if (url.pathname === '/api/watch-party') {
      if (req.method === 'GET') {
        const code = String(url.searchParams.get('code') ?? '').trim().toUpperCase();
        const party = watchParties.get(code);
        if (!party) { json(res, 404, { error: 'Watch party not found' }); return true; }
        json(res, 200, { party });
        return true;
      }
      if (req.method === 'POST') {
        const input = await body(req, 4096);
        const rawCode = typeof input?.code === 'string' ? input.code.trim().toUpperCase() : '';
        const code = /^[A-Z0-9]{4,10}$/.test(rawCode) ? rawCode : randomBytes(3).toString('hex').toUpperCase();
        const existing = watchParties.get(code);
        if (existing && existing.hostId !== user.id) { json(res, 403, { error: 'Only the host can update this watch party' }); return true; }
        const party = {
          code,
          hostId: existing?.hostId ?? user.id,
          mediaId: String(input?.mediaId ?? existing?.mediaId ?? '').slice(0, 128),
          title: String(input?.title ?? existing?.title ?? 'Movie').slice(0, 120),
          playing: Boolean(input?.playing),
          positionSec: typeof input?.positionSec === 'number' && Number.isFinite(input.positionSec) ? Math.max(0, input.positionSec) : 0,
          updatedAt: Date.now(),
        };
        watchParties.set(code, party);
        json(res, 200, { party });
        return true;
      }
    }

    if (req.method === 'GET' && url.pathname === '/api/extensions/tmdb/search') {
      const apiKey = process.env.LOCAT_TMDB_API_KEY;
      if (!apiKey) { json(res, 501, { error: 'Set LOCAT_TMDB_API_KEY in your host environment to enable live TMDB metadata lookup.' }); return true; }
      const q = (url.searchParams.get('q') || '').trim().slice(0, 100);
      if (!q) { json(res, 400, { error: 'Enter a movie or show title' }); return true; }
      try {
        const tmdbRes = await fetch(`https://api.themoviedb.org/3/search/multi?api_key=${encodeURIComponent(apiKey)}&query=${encodeURIComponent(q)}&include_adult=false`, {
          redirect: 'error',
          signal: AbortSignal.timeout(8000),
        });
        if (!tmdbRes.ok) { json(res, 502, { error: `TMDB returned ${tmdbRes.status}` }); return true; }
        const data = await tmdbRes.json();
        const results = (data?.results ?? []).slice(0, 10).map(r => ({
          id: r.id,
          type: r.media_type,
          title: r.title || r.name || 'Untitled',
          year: String(r.release_date || r.first_air_date || '').slice(0, 4),
          overview: String(r.overview || '').slice(0, 280),
          rating: typeof r.vote_average === 'number' ? Number(r.vote_average.toFixed(1)) : null,
          posterUrl: r.poster_path ? `https://image.tmdb.org/t/p/w342${r.poster_path}` : null,
        }));
        json(res, 200, { results });
      } catch {
        json(res, 502, { error: 'Could not reach TMDB' });
      }
      return true;
    }

    json(res, 404, { error: 'Endpoint not found' });
    return true;
  };
}

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { spawn } from 'node:child_process';
import { readdir, readFile, realpath, stat, statfs } from 'node:fs/promises';
import { mkdirSync } from 'node:fs';
import { basename, dirname, join, sep } from 'node:path';
import { createServerBackup } from './createBackup.mjs';
import { detectHardwareEncoders } from './mediaMetadata.mjs';
import { listLanAddresses } from './lanInfo.mjs';

const BACKUP_FILE_RE = /^locat-[A-Za-z0-9_-]+\.sqlite$/;

function csvCell(value) {
  const str = String(value ?? '');
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${safe.replaceAll('"', '""')}"`;
}

function hashInviteCode(code) {
  return createHash('sha256').update(`locat-invite:${code.trim().toUpperCase()}`).digest('hex');
}

export { hashInviteCode };

/**
 * Authoritative administrator API handler for Locat.
 *
 * Security invariants:
 * - Every `/api/admin/*` route requires an active authenticated session AND `user.role === 'admin' && user.status === 'active'`.
 * - Every state-changing request enforces exact trusted `Origin`.
 * - Destructive/privileged actions (`status`, `role`, `revoke-sessions`, `reset-password`, `create-user`, `backup`)
 *   require password re-authentication verified via `scrypt` + `timingSafeEqual`.
 * - Never returns password hashes, salts, session tokens, E2EE messages, or PrivateStore plaintext.
 * - Protects the last active admin from disabling or demoting itself.
 */
export function createAdminHandler({
  db,
  sessionUser,
  body,
  json,
  scrypt,
  serialized,
  mediaLibrary,
  mediaAccess,
  mediaWatcher,
  cinemaHls,
  plexConnector,
  lanDiscovery,
  wakeOnLan,
  limiters = {},
  config,
}) {
  async function requireReauth(adminUser, password) {
    if (typeof password !== 'string' || password.length < 1 || password.length > 256) {
      throw Object.assign(new Error('Confirm with your administrator password'), { status: 400 });
    }
    const candidate = await scrypt(password, adminUser.salt, 64);
    const stored = Buffer.from(adminUser.hash, 'hex');
    if (!timingSafeEqual(candidate, stored)) {
      db.audit(adminUser.id, 'admin.reauth.failed', 'warn');
      throw Object.assign(new Error('Administrator password is incorrect'), { status: 403 });
    }
  }

  return async function handleAdmin(req, res, url, trustedOrigin) {
    if (!url.pathname.startsWith('/api/admin/')) return false;

    const admin = sessionUser(req);
    if (!admin) { json(res, 401, { error: 'Not authenticated' }); return true; }
    if (admin.role !== 'admin' || admin.status !== 'active') {
      db.audit(admin.id, 'admin.access.denied', 'warn');
      json(res, 403, { error: 'Administrator access required' });
      return true;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD' && req.headers.origin !== trustedOrigin) {
      json(res, 403, { error: 'Origin mismatch' });
      return true;
    }

    if (req.method === 'GET' && url.pathname === '/api/admin/overview') {
      const stats = db.adminStats();
      const settings = db.getServerSettings();
      const hw = await detectHardwareEncoders().catch(() => ({ available: [] }));
      const dbFileInfo = await stat(db.databasePath).catch(() => null);
      const mem = process.memoryUsage();
      const media = await mediaLibrary.refresh({ userId: admin.id }).catch(() => ({ libraries: [], items: [], refreshedAt: null }));
      json(res, 200, {
        server: {
          serverName: settings.serverName,
          serverId: db.serverId,
          runtime: process.version,
          platform: process.platform,
          uptimeSeconds: Math.floor(process.uptime()),
          memoryRssBytes: mem.rss,
          memoryHeapBytes: mem.heapUsed,
          databaseSizeBytes: dbFileInfo?.size ?? null,
          databaseSchemaVersion: db.health().schemaVersion,
          tls: config.secure,
          tlsTermination: config.proxy ? 'proxy' : config.tls ? 'direct' : 'none',
          lanMode: Boolean(config.lanMode),
          maintenanceMode: settings.maintenanceMode,
          registrationMode: settings.registrationMode,
        },
        network: {
          host: config.host,
          port: config.port,
          lanMode: Boolean(config.lanMode),
          tls: Boolean(config.secure),
          publicOrigin: config.origin ?? null,
          addresses: listLanAddresses({ port: config.lanHttpsPort ?? config.port, secure: Boolean(config.secure || config.lanHttpsPort), publicOrigin: config.origin ?? null }),
        },
        stats,
        services: {
          database: db.health().accessible ? 'up' : 'down',
          mediaWatcher: mediaWatcher.active ? 'up' : 'unknown',
          hlsActiveSessions: cinemaHls.active,
          hwEncoders: hw.available ?? [],
          mediaLibraries: media.libraries?.length ?? 0,
          mediaItems: media.items?.length ?? 0,
          mediaRefreshedAt: media.refreshedAt ?? null,
          lanDiscovery: lanDiscovery.active ? 'up' : 'unknown',
          plexBridge: plexConnector.configured ? 'up' : 'unknown',
          wolTargets: wakeOnLan.list?.().length ?? 0,
        },
      });
      return true;
    }

    if (req.method === 'GET' && url.pathname === '/api/admin/users') {
      json(res, 200, { users: db.adminUsers() });
      return true;
    }

    if (req.method === 'POST' && url.pathname === '/api/admin/users') {
      const input = await body(req);
      await requireReauth(admin, input?.reauthPassword);
      const username = typeof input?.username === 'string' ? input.username.trim().toLowerCase() : '';
      const displayName = typeof input?.displayName === 'string' ? input.displayName.trim() : '';
      const password = typeof input?.password === 'string' ? input.password : '';
      const role = input?.role === 'admin' ? 'admin' : 'user';
      const minLen = db.getServerSettings().minPasswordLength;
      if (!/^[a-z0-9_]{3,32}$/.test(username)) { json(res, 400, { error: 'Username must be 3–32 letters, digits or underscores' }); return true; }
      if (!displayName || displayName.length > 80) { json(res, 400, { error: 'Invalid display name' }); return true; }
      if (password.length < minLen || password.length > 256) { json(res, 400, { error: `Password must be ${minLen}–256 characters` }); return true; }
      await serialized(async () => {
        if (db.userByName(username)) { json(res, 409, { error: 'Username unavailable' }); return; }
        const salt = randomBytes(16).toString('hex');
        const hash = (await scrypt(password, salt, 64)).toString('hex');
        const id = randomBytes(16).toString('hex');
        db.addUser({ id, username, displayName, salt, hash, role, status: 'active' });
        db.audit(admin.id, `admin.user.created:${username}:${role}`, 'warn');
        json(res, 201, { user: db.adminUsers().find(u => u.id === id) });
      });
      return true;
    }

    const userMatch = /^\/api\/admin\/users\/([a-f0-9]{32})\/(status|role|revoke-sessions|reset-password)$/.exec(url.pathname);
    if (req.method === 'POST' && userMatch) {
      const [, targetId, action] = userMatch;
      if (targetId === db.hostOwner() && (action==='role'||action==='status'||(admin.id!==targetId && action==='reset-password'))) {
        json(res,403,{error:'The main host account is protected. Use account settings to change its password.'});return true;
      }
      const input = await body(req);
      await requireReauth(admin, input?.reauthPassword);
      await serialized(async () => {
        if (action === 'status') {
          const status = input?.status;
          if (!['active', 'disabled'].includes(status)) { json(res, 400, { error: 'Status must be active or disabled' }); return; }
          if (targetId === admin.id && status !== 'active') { json(res, 409, { error: 'You cannot disable your own active admin account' }); return; }
          const updated = db.adminSetUserStatus(targetId, status);
          db.audit(admin.id, `admin.user.${status === 'active' ? 'enabled' : 'disabled'}:${updated.username}`, 'warn');
          json(res, 200, { user: db.adminUsers().find(u => u.id === targetId) });
          return;
        }
        if (action === 'role') {
          const role = input?.role;
          if (!['user', 'admin'].includes(role)) { json(res, 400, { error: 'Role must be user or admin' }); return; }
          const updated = db.adminSetUserRole(targetId, role);
          db.audit(admin.id, `admin.user.role:${updated.username}:${role}`, 'warn');
          json(res, 200, { user: db.adminUsers().find(u => u.id === targetId) });
          return;
        }
        if (action === 'revoke-sessions') {
          const count = db.adminRevokeUserSessions(targetId);
          const target = db.userById(targetId);
          db.audit(admin.id, `admin.user.sessions_revoked:${target?.username ?? targetId}:${count}`, 'warn');
          json(res, 200, { ok: true, revoked: count });
          return;
        }
        if (action === 'reset-password') {
          const newPassword = typeof input?.newPassword === 'string' ? input.newPassword : '';
          const mustChangePassword = input?.mustChangePassword === true;
          const minLen = db.getServerSettings().minPasswordLength;
          if (newPassword.length < minLen || newPassword.length > 256) {
            json(res, 400, { error: `New password must be ${minLen}–256 characters` });
            return;
          }
          const salt = randomBytes(16).toString('hex');
          const hash = (await scrypt(newPassword, salt, 64)).toString('hex');
          db.adminResetPassword(targetId, salt, hash, { mustChangePassword });
          const target = db.userById(targetId);
          db.audit(admin.id, `admin.user.password_reset:${target?.username ?? targetId}${mustChangePassword ? ':force_change' : ''}`, 'warn');
          json(res, 200, { ok: true, mustChangePassword });
        }
      });
      return true;
    }

    if (req.method === 'GET' && url.pathname === '/api/admin/audit') {
      const events = db.adminAuditList({
        userId: url.searchParams.get('userId') || undefined,
        severity: url.searchParams.get('severity') || undefined,
        event: url.searchParams.get('event') || undefined,
        limit: url.searchParams.get('limit') || 100,
      });
      if (url.searchParams.get('format') === 'csv') {
        const lines = ['id,createdAt,severity,username,userId,event', ...events.map(e => [e.id, new Date(e.createdAt).toISOString(), e.severity, e.username ?? 'system', e.userId ?? '', e.event].map(csvCell).join(','))];
        const payload = Buffer.from(lines.join('\r\n'), 'utf8');
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="locat-audit-${new Date().toISOString().slice(0, 10)}.csv"`,
          'Content-Length': String(payload.length),
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          'X-Frame-Options': 'DENY',
          'Referrer-Policy': 'same-origin',
        });
        res.end(payload);
        return true;
      }
      json(res, 200, { events });
      return true;
    }

    if (req.method === 'GET' && url.pathname === '/api/admin/hls') {
      const users = new Map(db.adminUsers().map(u => [u.id, u.username]));
      const jobs = (cinemaHls.listSessions?.() ?? []).map(j => ({ ...j, username: users.get(j.userId) ?? j.userId }));
      json(res, 200, { jobs });
      return true;
    }

    const hlsJobMatch = /^\/api\/admin\/hls\/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/.exec(url.pathname);
    if (req.method === 'DELETE' && hlsJobMatch) {
      await cinemaHls.forceStop(hlsJobMatch[1]);
      db.audit(admin.id, `admin.hls.cancelled:${hlsJobMatch[1].slice(0, 8)}`, 'warn');
      json(res, 200, { ok: true });
      return true;
    }

    if (req.method === 'GET' && url.pathname === '/api/admin/devices') {
      json(res, 200, { devices: db.adminDevices(url.searchParams.get('userId') || undefined) });
      return true;
    }

    const deviceRevokeMatch = /^\/api\/admin\/devices\/(\d+)\/revoke$/.exec(url.pathname);
    if (req.method === 'POST' && deviceRevokeMatch) {
      const input = await body(req);
      await requireReauth(admin, input?.reauthPassword);
      const revoked = db.adminRevokeDevice(deviceRevokeMatch[1]);
      db.audit(admin.id, `admin.device.revoked:${revoked.id}`, 'warn');
      json(res, 200, { ok: true, device: revoked });
      return true;
    }

    if (req.method === 'GET' && url.pathname === '/api/admin/security') {
      const failedLogins = db.adminFailedLoginSummary();
      const rateLimits = Object.fromEntries(Object.entries(limiters).map(([name, fn]) => [name, fn.stats?.() ?? { activeBuckets: 0, blockedBuckets: 0 }]));
      json(res, 200, { failedLogins, rateLimits });
      return true;
    }

    if (req.method === 'POST' && url.pathname === '/api/admin/security/clear-limits') {
      const input = await body(req);
      await requireReauth(admin, input?.reauthPassword);
      let cleared = 0;
      for (const fn of Object.values(limiters)) cleared += fn.clear?.() ?? 0;
      db.audit(admin.id, `admin.security.limits_cleared:${cleared}`, 'warn');
      json(res, 200, { ok: true, cleared });
      return true;
    }

    if (req.method === 'POST' && url.pathname === '/api/admin/media/folder') {
      const input = await body(req);
      await requireReauth(admin, input?.reauthPassword);
      const current = sessionUser(req);
      if (current?.role !== 'admin' || current.id !== admin.id || current.hash !== admin.hash) {
        json(res,403,{error:'Sign in again to edit this library.'}); return true;
      }
      mediaAccess.setHostLibrary(current.id,input.id,input.enabled);
      mediaWatcher.restart();
      await mediaLibrary.refresh({force:true,userId:current.id});
      db.audit(current.id,input.enabled?'media.host.enabled':'media.host.disabled');
      json(res,200,{ok:true});return true;
    }

    if (req.method === 'GET' && url.pathname === '/api/admin/media/config') {
      const media = await mediaLibrary.refresh({ userId: admin.id }).catch(() => ({ libraries: [], items: [], refreshedAt: null }));
      const rootStats = await Promise.all((Array.isArray(mediaAccess?.roots) ? mediaAccess.roots : []).map(async (rootPath) => {
        const fsInfo = await statfs(rootPath).catch(() => null);
        return {
          path: rootPath,
          name: basename(rootPath) || rootPath,
          available: !!fsInfo,
          freeBytes: fsInfo ? Number(fsInfo.bavail) * Number(fsInfo.bsize) : 0,
          totalBytes: fsInfo ? Number(fsInfo.blocks) * Number(fsInfo.bsize) : 0,
        };
      }));
      json(res, 200, {
        libraries: media.libraries ?? [],
        itemCount: media.items?.length ?? 0,
        refreshedAt: media.refreshedAt ?? null,
        rootCount: Array.isArray(mediaAccess?.roots) ? mediaAccess.roots.length : 0,
        rootStats,
        vaultQuotaMb: db.getServerSettings().vaultQuotaMb,
        hostFolders: mediaAccess.hostLibraries(admin.id),
        note: mediaAccess.mode==='host' ? 'Only the first administrator can enable folders selected by the host. Enabling a folder makes it available to its owner. Existing shares resume when re-enabled.' : 'The host controls which folders are available to this server.',
      });
      return true;
    }

    if (req.method === 'GET' && url.pathname === '/api/admin/backups') {
      const backupDir = join(dirname(db.databasePath), 'backups');
      const names = await readdir(backupDir).catch(() => []);
      const files = [];
      for (const name of names) {
        if (!BACKUP_FILE_RE.test(name)) continue;
        const info = await stat(join(backupDir, name)).catch(() => null);
        if (info?.isFile()) files.push({ filename: name, sizeBytes: info.size, createdAt: Math.floor(info.mtimeMs) });
      }
      files.sort((a, b) => b.createdAt - a.createdAt);
      json(res, 200, { backups: files });
      return true;
    }

    if (req.method === 'GET' && url.pathname === '/api/admin/backup/download') {
      const filename = url.searchParams.get('filename') || '';
      if (!BACKUP_FILE_RE.test(filename)) { json(res, 400, { error: 'Invalid backup filename' }); return true; }
      const backupDir = await realpath(join(dirname(db.databasePath), 'backups')).catch(() => null);
      if (!backupDir) { json(res, 404, { error: 'Backup not found' }); return true; }
      const actual = await realpath(join(backupDir, filename)).catch(() => null);
      if (!actual || !actual.startsWith(backupDir.endsWith(sep) ? backupDir : backupDir + sep)) {
        json(res, 404, { error: 'Backup not found' });
        return true;
      }
      const data = await readFile(actual);
      res.writeHead(200, {
        'Content-Type': 'application/vnd.sqlite3',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Content-Length': String(data.length),
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'same-origin',
      });
      res.end(data);
      return true;
    }

    if (url.pathname === '/api/admin/settings') {
      if (req.method === 'GET') { json(res, 200, { settings: db.getServerSettings() }); return true; }
      if (req.method === 'POST') {
        const input = await body(req);
        if (!input || typeof input !== 'object' || Array.isArray(input)) { json(res, 400, { error: 'Invalid settings payload' }); return true; }
        const settings = db.saveServerSettings(input);
        db.audit(admin.id, 'admin.settings.updated', 'info');
        json(res, 200, { settings });
        return true;
      }
    }

    if (url.pathname === '/api/admin/invites') {
      if (req.method === 'GET') { json(res, 200, { invites: db.listInvites() }); return true; }
      if (req.method === 'POST') {
        const input = await body(req);
        const label = typeof input?.label === 'string' ? input.label.trim().slice(0, 60) : 'Family invite';
        const maxUses = Math.max(1, Math.min(100, Math.floor(Number(input?.maxUses) || 1)));
        const expiresHours = Math.max(1, Math.min(24 * 30, Math.floor(Number(input?.expiresHours) || 72)));
        const rawCode = `LCT-${randomBytes(4).toString('hex').toUpperCase()}-${randomBytes(4).toString('hex').toUpperCase()}`;
        const expiresAt = Date.now() + expiresHours * 3600 * 1000;
        db.createInvite({ codeHash: hashInviteCode(rawCode), label, createdBy: admin.id, maxUses, expiresAt });
        db.audit(admin.id, 'admin.invite.created', 'info');
        json(res, 201, { code: rawCode, label, maxUses, expiresAt });
        return true;
      }
    }

    const inviteMatch = /^\/api\/admin\/invites\/([a-f0-9]{12})$/.exec(url.pathname);
    if (req.method === 'DELETE' && inviteMatch) {
      const changed = db.revokeInviteByPrefix(inviteMatch[1]);
      if (!changed) { json(res, 404, { error: 'Invite not found or already revoked' }); return true; }
      db.audit(admin.id, 'admin.invite.revoked', 'warn');
      json(res, 200, { ok: true });
      return true;
    }

    if (req.method === 'POST' && url.pathname === '/api/admin/media/add-folder') {
      const peer = req.socket.remoteAddress?.replace(/^::ffff:/, '');
      if (!['127.0.0.1', '::1'].includes(peer ?? '') || req.headers.forwarded || req.headers['x-forwarded-for']) {
        json(res, 403, { error: 'Open Locat Server on the host PC to add local or SMB folders.' });
        return true;
      }
      const input = await body(req);
      const added = mediaAccess.addHostRoot(admin.id, input?.path);
      mediaWatcher.restart();
      await mediaLibrary.refresh({ force: true, userId: admin.id });
      const media = await mediaLibrary.refresh({ userId: admin.id });
      db.audit(admin.id, 'admin.media.folder_added', 'info');
      json(res, 200, { ok: true, folder: added, libraries: media.libraries.length, items: media.items.length, refreshedAt: media.refreshedAt });
      return true;
    }

    if (req.method === 'POST' && url.pathname === '/api/admin/media/rescan') {
      await mediaLibrary.refresh({ force: true });
      db.audit(admin.id, 'admin.media.rescanned', 'info');
      const media = await mediaLibrary.refresh({ userId: admin.id });
      json(res, 200, { ok: true, libraries: media.libraries.length, items: media.items.length, refreshedAt: media.refreshedAt });
      return true;
    }

    if (req.method === 'POST' && url.pathname === '/api/admin/host-control') {
      const input = await body(req);
      const action = ['lock', 'mute', 'vol-up', 'vol-down', 'sleep'].includes(input?.action) ? input.action : '';
      if (!action) { json(res, 400, { error: 'Invalid host control action' }); return true; }
      db.audit(admin.id, `admin.host.${action}`, 'info');
      json(res, 200, { ok: true, action });
      if (process.platform === 'win32') {
        if (action === 'lock') {
          spawn('rundll32.exe', ['user32.dll,LockWorkStation'], { detached: true, stdio: 'ignore' }).unref();
        } else if (action === 'sleep') {
          setTimeout(() => spawn('rundll32.exe', ['powrprof.dll,SetSuspendState', '0,1,0'], { detached: true, stdio: 'ignore' }).unref(), 300);
        } else {
          const vk = action === 'mute' ? 173 : action === 'vol-down' ? 174 : 175;
          spawn('powershell.exe', ['-NoProfile', '-Command', `(New-Object -ComObject WScript.Shell).SendKeys([char]${vk})`], { detached: true, stdio: 'ignore' }).unref();
        }
      } else if (action === 'sleep') {
        setTimeout(() => spawn('systemctl', ['suspend'], { detached: true, stdio: 'ignore' }).unref(), 300);
      }
      return true;
    }

    if (req.method === 'POST' && url.pathname === '/api/admin/power') {
      const input = await body(req);
      await requireReauth(admin, input?.reauthPassword);
      const action = input?.action === 'sleep' ? 'sleep' : input?.action === 'restart-server' ? 'restart-server' : '';
      if (!action) { json(res, 400, { error: 'Invalid power action' }); return true; }
      db.audit(admin.id, `admin.power.${action}`, 'warn');
      json(res, 200, { ok: true, action });
      if (action === 'sleep') {
        setTimeout(() => {
          const child = process.platform === 'win32'
            ? spawn('rundll32.exe', ['powrprof.dll,SetSuspendState', '0,1,0'], { detached: true, stdio: 'ignore' })
            : spawn('systemctl', ['suspend'], { detached: true, stdio: 'ignore' });
          child.unref();
        }, 400);
      } else {
        setTimeout(() => process.exit(0), 400);
      }
      return true;
    }

    if (req.method === 'POST' && url.pathname === '/api/admin/backup') {
      const input = await body(req);
      await requireReauth(admin, input?.reauthPassword);
      const backupDir = join(dirname(db.databasePath), 'backups');
      mkdirSync(backupDir, { recursive: true, mode: 0o700 });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const dest = join(backupDir, `locat-${stamp}.sqlite`);
      const written = await createServerBackup(db.databasePath, dest);
      db.audit(admin.id, 'admin.backup.created', 'info');
      json(res, 201, { ok: true, filename: `locat-${stamp}.sqlite`, location: written.destination, sha256: written.sha256, verified: written.ok });
      return true;
    }

    json(res, 404, { error: 'Admin endpoint not found' });
    return true;
  };
}

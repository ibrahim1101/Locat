import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { openDatabase } from './database.mjs';

test('admin API enforces auth, RBAC, re-auth, last-admin safety, invites, approval, and maintenance mode', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'locat-admin-test-'));
  const dbFile = join(dir, 'locat.sqlite');
  const port = 18821;
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['server/index.mjs'], {
    env: { ...process.env, LOCAT_HOST: '127.0.0.1', LOCAT_PORT: String(port), LOCAT_DATABASE_FILE: dbFile, LOCAT_ORIGINS: base },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const req = async (method, path, body, cookie) => {
    const res = await fetch(base + path, {
      method,
      headers: {
        origin: base,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(cookie ? { cookie } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* ignore */ }
    return { status: res.status, json, cookie: res.headers.get('set-cookie')?.split(';')[0] ?? null };
  };

  try {
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('Server startup timeout')), 8000);
      child.stdout.on('data', chunk => {
        if (String(chunk).includes(String(port))) { clearTimeout(t); resolve(); }
      });
      child.once('exit', code => { clearTimeout(t); reject(new Error(`Server exited early: ${code}`)); });
    });

    // Unauthenticated admin access rejected
    assert.equal((await req('GET', '/api/admin/users')).status, 401);
    assert.equal((await req('GET', '/api/server/info')).status, 200);

    // Register two normal accounts
    const rAdmin = await req('POST', '/api/auth/register', { username: 'boss', displayName: 'Boss', password: 'AdminPass@1' });
    assert.equal(rAdmin.status, 201);
    const rUser = await req('POST', '/api/auth/register', { username: 'alice', displayName: 'Alice', password: 'AlicePass@1' });
    assert.equal(rUser.status, 201);

    // Normal user cannot sign in as admin
    const deniedAdminLogin = await req('POST', '/api/auth/login', { username: 'boss', password: 'AdminPass@1', adminOnly: true });
    assert.equal(deniedAdminLogin.status, 403);
    assert.equal(deniedAdminLogin.cookie, null);

    // Normal user cannot access /api/admin/*
    const userLogin = await req('POST', '/api/auth/login', { username: 'alice', password: 'AlicePass@1' });
    assert.equal(userLogin.status, 200);
    assert.equal(userLogin.json.user.isAdmin, false);
    assert.equal((await req('GET', '/api/admin/users', undefined, userLogin.cookie)).status, 403);

    // Promote boss via SQLite (same path as admin-cli.mjs)
    const db = openDatabase(dbFile);
    db.adminSetUserRole(rAdmin.json.user.id, 'admin');
    db.close();

    // Admin login succeeds with isAdmin: true
    const adminLogin = await req('POST', '/api/auth/login', { username: '@Boss', password: 'AdminPass@1', adminOnly: true });
    assert.equal(adminLogin.status, 200);
    assert.equal(adminLogin.json.user.isAdmin, true);

    // Directory search must NOT leak role/isAdmin/status to other users
    const search = await req('GET', '/api/users/search?q=boss', undefined, userLogin.cookie);
    assert.equal(search.status, 200);
    assert.equal(search.json.users[0].isAdmin, undefined);
    assert.equal(search.json.users[0].role, undefined);
    assert.equal(search.json.users[0].status, undefined);

    // Admin overview & users never expose hashes/salts
    const overview = await req('GET', '/api/admin/overview', undefined, adminLogin.cookie);
    assert.equal(overview.status, 200);
    assert.equal(overview.json.stats.users.total, 2);
    const list = await req('GET', '/api/admin/users', undefined, adminLogin.cookie);
    assert.equal(list.status, 200);
    for (const u of list.json.users) {
      assert.equal(u.hash, undefined);
      assert.equal(u.salt, undefined);
    }

    // Wrong re-auth password blocked
    const badReauth = await req('POST', `/api/admin/users/${rUser.json.user.id}/status`, { status: 'disabled', reauthPassword: 'WrongPassword' }, adminLogin.cookie);
    assert.equal(badReauth.status, 403);

    // Last active admin cannot demote or disable itself
    assert.equal((await req('POST', `/api/admin/users/${rAdmin.json.user.id}/role`, { role: 'user', reauthPassword: 'AdminPass@1' }, adminLogin.cookie)).status, 409);
    assert.equal((await req('POST', `/api/admin/users/${rAdmin.json.user.id}/status`, { status: 'disabled', reauthPassword: 'AdminPass@1' }, adminLogin.cookie)).status, 409);

    // Disabling alice revokes her active session immediately
    assert.equal((await req('POST', `/api/admin/users/${rUser.json.user.id}/status`, { status: 'disabled', reauthPassword: 'AdminPass@1' }, adminLogin.cookie)).status, 200);
    assert.equal((await req('GET', '/api/auth/me', undefined, userLogin.cookie)).status, 401);
    assert.equal((await req('POST', '/api/auth/login', { username: 'alice', password: 'AlicePass@1' })).status, 403);

    // Re-enable alice
    assert.equal((await req('POST', `/api/admin/users/${rUser.json.user.id}/status`, { status: 'active', reauthPassword: 'AdminPass@1' }, adminLogin.cookie)).status, 200);

    // Approval registration mode holds new user in pending until allowed
    assert.equal((await req('POST', '/api/admin/settings', { registrationMode: 'approval', maintenanceMode: true }, adminLogin.cookie)).status, 200);
    const pendingReg = await req('POST', '/api/auth/register', { username: 'charlie', displayName: 'Charlie', password: 'Charlie@123' });
    assert.equal(pendingReg.status, 201);
    assert.equal(pendingReg.json.pendingApproval, true);
    assert.equal((await req('POST', '/api/auth/login', { username: 'charlie', password: 'Charlie@123' })).status, 403);

    // Maintenance mode blocks normal user alice (503) while admin still works
    assert.equal((await req('POST', '/api/auth/login', { username: 'alice', password: 'AlicePass@1' })).status, 503);
    assert.equal((await req('POST', '/api/admin/users/' + pendingReg.json.user.id + '/status', { status: 'active', reauthPassword: 'AdminPass@1' }, adminLogin.cookie)).status, 200);

    // Invite-only mode validates one-time invite code atomically
    assert.equal((await req('POST', '/api/admin/settings', { registrationMode: 'invite', maintenanceMode: false }, adminLogin.cookie)).status, 200);
    assert.equal((await req('POST', '/api/auth/register', { username: 'dana', displayName: 'Dana', password: 'DanaPass@1' })).status, 403);
    const inv = await req('POST', '/api/admin/invites', { label: 'One-time', maxUses: 1, expiresHours: 24 }, adminLogin.cookie);
    assert.equal(inv.status, 201);
    assert.equal((await req('POST', '/api/auth/register', { username: 'dana', displayName: 'Dana', password: 'DanaPass@1', inviteCode: inv.json.code })).status, 201);
    // Second use of same 1-use code rejected
    assert.equal((await req('POST', '/api/auth/register', { username: 'evan', displayName: 'Evan', password: 'EvanPass@1', inviteCode: inv.json.code })).status, 403);

    // Audit log has recorded actions without plaintext secrets
    const audit = await req('GET', '/api/admin/audit?limit=50', undefined, adminLogin.cookie);
    assert.equal(audit.status, 200);
    const serializedAudit = JSON.stringify(audit.json);
    assert.equal(serializedAudit.includes('AdminPass@1'), false);
    assert.equal(serializedAudit.includes(inv.json.code), false);

    // Closed signup mode blocks new public registrations completely
    assert.equal((await req('POST', '/api/admin/settings', { registrationMode: 'closed', sessionTimeoutHours: 24, vaultQuotaMb: 256, enableWol: false, enablePlexBridge: false, allowLocalMode: false }, adminLogin.cookie)).status, 200);
    assert.equal((await req('POST', '/api/auth/register', { username: 'frank', displayName: 'Frank', password: 'FrankPass@1' })).status, 403);
    const pubInfo = await req('GET', '/api/server/info');
    assert.equal(pubInfo.json.registrationMode, 'closed');
    assert.equal(pubInfo.json.allowLocalMode, false);
    // Feature toggles enforced at runtime
    assert.equal((await req('GET', '/api/media/plex/libraries', undefined, adminLogin.cookie)).status, 403);
    assert.equal((await req('POST', '/api/control/wol', { id: 'pc1' }, adminLogin.cookie)).status, 403);

    // Force password change on next login works and clears after changing password
    assert.equal((await req('POST', `/api/admin/users/${rUser.json.user.id}/reset-password`, { newPassword: 'TempPass@1', reauthPassword: 'AdminPass@1', mustChangePassword: true }, adminLogin.cookie)).status, 200);
    const tempLogin = await req('POST', '/api/auth/login', { username: 'alice', password: 'TempPass@1' });
    assert.equal(tempLogin.status, 200);
    assert.equal(tempLogin.json.user.mustChangePassword, true);
    assert.equal((await req('POST', '/api/auth/password', { currentPassword: 'TempPass@1', newPassword: 'FinalPass@1' }, tempLogin.cookie)).status, 200);
    const finalLogin = await req('POST', '/api/auth/login', { username: 'alice', password: 'FinalPass@1' });
    assert.equal(finalLogin.status, 200);
    assert.equal(finalLogin.json.user.mustChangePassword, false);

    // HLS jobs, devices, media config, security summary & clear-limits
    assert.equal((await req('GET', '/api/admin/hls', undefined, adminLogin.cookie)).status, 200);
    assert.equal((await req('GET', '/api/admin/devices', undefined, adminLogin.cookie)).status, 200);
    const mediaCfg = await req('GET', '/api/admin/media/config', undefined, adminLogin.cookie);
    assert.equal(mediaCfg.status, 200);
    assert.equal(mediaCfg.json.vaultQuotaMb, 256);
    const sec = await req('GET', '/api/admin/security', undefined, adminLogin.cookie);
    assert.equal(sec.status, 200);
    assert.ok(sec.json.failedLogins.total >= 1);
    assert.equal((await req('POST', '/api/admin/security/clear-limits', { reauthPassword: 'AdminPass@1' }, adminLogin.cookie)).status, 200);

    // CSV audit export returns attachment with CSV content
    const csvRes = await fetch(base + '/api/admin/audit?format=csv&limit=20', { headers: { cookie: adminLogin.cookie, origin: base } });
    assert.equal(csvRes.status, 200);
    assert.match(csvRes.headers.get('content-type') || '', /text\/csv/);
    assert.match(await csvRes.text(), /^id,createdAt,severity,username,userId,event/);

    const backup = await req('POST', '/api/admin/backup', {reauthPassword:'AdminPass@1'}, adminLogin.cookie);
    assert.equal(backup.status, 201);
    assert.equal(backup.json.verified, true);
    assert.match(backup.json.sha256, /^[a-f0-9]{64}$/);
    // Backup list & path traversal rejection
    assert.equal((await req('GET', '/api/admin/backups', undefined, adminLogin.cookie)).status, 200);
    assert.equal((await req('GET', '/api/admin/backup/download?filename=../locat.sqlite', undefined, adminLogin.cookie)).status, 400);
  } finally {
    child.kill();
    await new Promise(r => child.once('exit', r));
    await rm(dir, { recursive: true, force: true });
  }
});

test('first administrator is exclusive across host connections and cannot claim a user', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'locat-first-'));
  const file = join(dir, 'server.sqlite');
  const first = openDatabase(file), second = openDatabase(file);
  try {
    const account = {id:'1', username:'taken', displayName:'User', salt:'test', hash:'test'};
    first.addUser(account);
    assert.throws(() => second.createFirstAdmin({...account,id:'2'}), /already in use/);
    first.createFirstAdmin({...account, id:'2', username:'owner'});
    assert.throws(() => second.createFirstAdmin({...account,id:'3',username:'other'}), /already exists/);
    assert.equal(second.userByName('owner').role, 'admin');
    assert.equal(first.userByName('taken').role, 'user');
  } finally {
    first.close(); second.close();
    await rm(dir,{recursive:true,force:true});
  }
});

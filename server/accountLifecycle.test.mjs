import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase, DATABASE_SCHEMA_VERSION } from './database.mjs';
import { computeTotpCode, generateTotpSecret, totpOtpAuthUri, verifyTotpCode } from './totp.mjs';

test('TOTP secret generation, code verification, and otpauth URI', () => {
  const secret = generateTotpSecret();
  assert.match(secret, /^[A-Z2-7]{32}$/);
  const now = 1_700_000_000_000;
  const counter = Math.floor(now / 1000 / 30);
  const code = computeTotpCode(secret, counter);
  assert.match(code, /^\d{6}$/);
  assert.equal(verifyTotpCode(secret, code, now), true);
  assert.equal(verifyTotpCode(secret, code, now + 30_000), true);
  assert.equal(verifyTotpCode(secret, code, now + 120_000), false);
  assert.equal(verifyTotpCode(secret, '000000', now) && code !== '000000', false);
  const uri = totpOtpAuthUri(secret, 'alice');
  assert.ok(uri.startsWith('otpauth://totp/Locat:alice?secret='));
});

test('database schema 23 supports MFA lifecycle, avatar updates, and safe account closure', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'locat-lifecycle-test-'));
  const db = openDatabase(join(dir, 'locat.sqlite'));
  try {
    assert.equal(db.health().schemaVersion, DATABASE_SCHEMA_VERSION);

    db.addUser({ id: 'admin1', username: 'admin', displayName: 'Admin', salt: 's1', hash: 'h1', role: 'admin', status: 'active' });
    db.addUser({ id: 'user1', username: 'alice', displayName: 'Alice', salt: 's2', hash: 'h2', role: 'user', status: 'active' });
    db.addSession('sess-admin', 'admin1', Date.now() + 60_000);
    db.addSession('sess-alice', 'user1', Date.now() + 60_000);

    // MFA lifecycle
    assert.deepEqual(db.mfaStatus('user1'), { enabled: false, pending: false });
    const secret = generateTotpSecret();
    db.mfaBeginSetup('user1', secret);
    assert.deepEqual(db.mfaStatus('user1'), { enabled: false, pending: true });
    db.mfaEnable('user1');
    assert.deepEqual(db.mfaStatus('user1'), { enabled: true, pending: false });
    assert.throws(() => db.mfaBeginSetup('user1', generateTotpSecret()), { status: 409 });
    db.mfaDisable('user1');
    assert.deepEqual(db.mfaStatus('user1'), { enabled: false, pending: false });

    // Avatar update & removal
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    db.updateAvatar('user1', png);
    assert.equal(db.userById('user1').avatarDataUrl, png);
    db.updateAvatar('user1', '');
    assert.equal(db.userById('user1').avatarDataUrl, '');

    // Last active admin cannot close their own account
    assert.throws(
      () => db.closeOwnedAccount('admin1', { sessionHash: 'sess-admin', expectedPasswordHash: 'h1' }),
      { status: 409 },
    );

    // Wrong password hash or session is rejected
    assert.throws(
      () => db.closeOwnedAccount('user1', { sessionHash: 'sess-alice', expectedPasswordHash: 'wrong' }),
      { status: 401 },
    );

    // Standard user closure disables account and clears sessions
    db.closeOwnedAccount('user1', { sessionHash: 'sess-alice', expectedPasswordHash: 'h2' });
    const closed = db.userById('user1');
    assert.equal(closed.status, 'disabled');
    assert.equal(closed.displayName, 'Closed account');
    assert.equal(db.sessions('user1', Date.now()).length, 0);
  } finally {
    db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

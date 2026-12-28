import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createSign, generateKeyPairSync, randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase, DATABASE_SCHEMA_VERSION } from './database.mjs';
import {
  createChallengeStore,
  toBase64Url,
  verifyPasskeyAssertion,
  verifyPasskeyRegistration,
} from './webauthn.mjs';

function encodeCborMap(entries) {
  // Simple CBOR encoder for test fixtures (positive/negative ints, bytes, strings, maps)
  const encodeInt = (n) => {
    if (n >= 0) {
      if (n < 24) return Buffer.from([n]);
      if (n < 256) return Buffer.from([24, n]);
      const b = Buffer.alloc(3);
      b[0] = 25;
      b.writeUInt16BE(n, 1);
      return b;
    }
    const v = -1 - n;
    if (v < 24) return Buffer.from([0x20 | v]);
    throw new Error('Unsupported test negative int');
  };
  const encodeItem = (item) => {
    if (typeof item === 'number') return encodeInt(item);
    if (Buffer.isBuffer(item)) {
      const len = item.length < 24 ? Buffer.from([0x40 | item.length]) : Buffer.from([0x58, item.length]);
      return Buffer.concat([len, item]);
    }
    if (typeof item === 'string') {
      const raw = Buffer.from(item, 'utf8');
      const len = raw.length < 24 ? Buffer.from([0x60 | raw.length]) : Buffer.from([0x78, raw.length]);
      return Buffer.concat([len, raw]);
    }
    if (Array.isArray(item)) {
      const header = Buffer.from([0xa0 | item.length]);
      return Buffer.concat([header, ...item.flatMap(([k, v]) => [encodeItem(k), encodeItem(v)])]);
    }
    throw new Error('Unsupported test CBOR item');
  };
  return encodeItem(entries);
}

test('WebAuthn ES256 registration, assertion verification, replay protection, and SQLite persistence', async () => {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const x = Buffer.from(jwk.x, 'base64url');
  const y = Buffer.from(jwk.y, 'base64url');

  const coseKey = encodeCborMap([
    [1, 2],
    [3, -7],
    [-1, 1],
    [-2, x],
    [-3, y],
  ]);

  const rpId = 'locat.example';
  const origin = 'https://locat.example';
  const rpIdHash = createHash('sha256').update(rpId).digest();
  const credId = randomBytes(16);
  const credIdLen = Buffer.alloc(2);
  credIdLen.writeUInt16BE(credId.length, 0);

  const authDataReg = Buffer.concat([
    rpIdHash,
    Buffer.from([0x45]), // UP | UV | AT
    Buffer.from([0, 0, 0, 1]), // signCount = 1
    Buffer.alloc(16), // aaguid
    credIdLen,
    credId,
    coseKey,
  ]);
  const attestationObject = encodeCborMap([
    ['fmt', 'none'],
    ['attStmt', []],
    ['authData', authDataReg],
  ]);

  const challenges = createChallengeStore();
  const regChallenge = challenges.issue({ kind: 'register', userId: 'u1' });
  const regClientData = Buffer.from(JSON.stringify({
    type: 'webauthn.create',
    challenge: regChallenge.challenge,
    origin,
  }));

  const registered = verifyPasskeyRegistration({
    attestationObjectB64: toBase64Url(attestationObject),
    clientDataJsonB64: toBase64Url(regClientData),
    expectedChallenge: regChallenge.challenge,
    expectedOrigin: origin,
    expectedRpId: rpId,
  });
  assert.equal(registered.credentialId, toBase64Url(credId));
  assert.equal(registered.alg, -7);
  assert.equal(registered.signCount, 1);

  // Store in SQLite schema 24
  const dir = await mkdtemp(join(tmpdir(), 'locat-passkey-test-'));
  const db = openDatabase(join(dir, 'locat.sqlite'));
  try {
    assert.equal(db.health().schemaVersion, DATABASE_SCHEMA_VERSION);
    db.addUser({ id: 'u1', username: 'alice', displayName: 'Alice', salt: 's', hash: 'h', role: 'user', status: 'active' });
    db.addPasskey({
      id: registered.credentialId,
      userId: 'u1',
      label: 'Test Key',
      publicKeySpki: registered.publicKeySpki,
      alg: registered.alg,
      signCount: registered.signCount,
    });
    assert.equal(db.listPasskeys('u1').length, 1);

    // Valid assertion with incremented signCount = 2
    const loginChallenge = challenges.issue({ kind: 'login', userId: 'u1' });
    const loginClientData = Buffer.from(JSON.stringify({
      type: 'webauthn.get',
      challenge: loginChallenge.challenge,
      origin,
    }));
    const authDataLogin = Buffer.concat([
      rpIdHash,
      Buffer.from([0x05]), // UP | UV
      Buffer.from([0, 0, 0, 2]), // signCount = 2
    ]);
    const signer = createSign('SHA256');
    signer.update(Buffer.concat([authDataLogin, createHash('sha256').update(loginClientData).digest()]));
    const signature = signer.sign(privateKey);

    const stored = db.getPasskey(registered.credentialId);
    const verified = verifyPasskeyAssertion({
      authenticatorDataB64: toBase64Url(authDataLogin),
      clientDataJsonB64: toBase64Url(loginClientData),
      signatureB64: toBase64Url(signature),
      expectedChallenge: loginChallenge.challenge,
      expectedOrigin: origin,
      expectedRpId: rpId,
      storedPublicKeySpki: stored.publicKeySpki,
      storedAlg: stored.alg,
      storedSignCount: stored.signCount,
    });
    assert.equal(verified.nextSignCount, 2);
    db.touchPasskey(stored.id, verified.nextSignCount);

    // Replay with stale signCount = 2 must be rejected
    assert.throws(
      () => verifyPasskeyAssertion({
        authenticatorDataB64: toBase64Url(authDataLogin),
        clientDataJsonB64: toBase64Url(loginClientData),
        signatureB64: toBase64Url(signature),
        expectedChallenge: loginChallenge.challenge,
        expectedOrigin: origin,
        expectedRpId: rpId,
        storedPublicKeySpki: stored.publicKeySpki,
        storedAlg: stored.alg,
        storedSignCount: 2,
      }),
      { status: 401 },
    );

    db.deletePasskey(registered.credentialId, 'u1');
    assert.equal(db.listPasskeys('u1').length, 0);
  } finally {
    db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

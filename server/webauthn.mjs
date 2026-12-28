import { createHash, createPublicKey, createVerify, randomBytes } from "node:crypto";

export function toBase64Url(buf) {
  return Buffer.from(buf).toString("base64url");
}

export function fromBase64Url(str) {
  if (typeof str !== "string" || !/^[A-Za-z0-9_-]+$/.test(str)) {
    throw Object.assign(new Error("Invalid base64url encoding"), { status: 400 });
  }
  return Buffer.from(str, "base64url");
}

function sha256(data) {
  return createHash("sha256").update(data).digest();
}

/** Minimal strict CBOR decoder for WebAuthn attestationObject and COSE keys. */
export function decodeCbor(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  let offset = 0;

  function readUint(additional) {
    if (additional < 24) return additional;
    if (additional === 24) {
      if (offset + 1 > buf.length) throw new Error("CBOR truncated");
      return buf[offset++];
    }
    if (additional === 25) {
      if (offset + 2 > buf.length) throw new Error("CBOR truncated");
      const val = buf.readUInt16BE(offset);
      offset += 2;
      return val;
    }
    if (additional === 26) {
      if (offset + 4 > buf.length) throw new Error("CBOR truncated");
      const val = buf.readUInt32BE(offset);
      offset += 4;
      return val;
    }
    throw new Error("Unsupported CBOR integer length");
  }

  function readItem() {
    if (offset >= buf.length) throw new Error("CBOR unexpected end");
    const initial = buf[offset++];
    const major = initial >>> 5;
    const additional = initial & 0x1f;
    if (additional === 31) throw new Error("Indefinite-length CBOR is not supported");

    switch (major) {
      case 0:
        return readUint(additional);
      case 1:
        return -1 - readUint(additional);
      case 2: {
        const len = readUint(additional);
        if (offset + len > buf.length) throw new Error("CBOR byte string truncated");
        const slice = buf.subarray(offset, offset + len);
        offset += len;
        return slice;
      }
      case 3: {
        const len = readUint(additional);
        if (offset + len > buf.length) throw new Error("CBOR text string truncated");
        const text = buf.subarray(offset, offset + len).toString("utf8");
        offset += len;
        return text;
      }
      case 4: {
        const len = readUint(additional);
        const arr = [];
        for (let i = 0; i < len; i++) arr.push(readItem());
        return arr;
      }
      case 5: {
        const len = readUint(additional);
        const map = new Map();
        for (let i = 0; i < len; i++) {
          const k = readItem();
          const v = readItem();
          map.set(k, v);
        }
        return map;
      }
      case 7: {
        if (additional === 20) return false;
        if (additional === 21) return true;
        if (additional === 22) return null;
        throw new Error("Unsupported CBOR simple value");
      }
      default:
        throw new Error(`Unsupported CBOR major type ${major}`);
    }
  }

  const value = readItem();
  return { value, bytesRead: offset };
}

export function coseKeyToPublicKey(coseMap) {
  if (!(coseMap instanceof Map)) throw Object.assign(new Error("Invalid COSE key"), { status: 400 });
  const kty = coseMap.get(1);
  const alg = coseMap.get(3);

  if (kty === 2 && alg === -7) {
    // EC2 P-256 (ES256)
    const crv = coseMap.get(-1);
    const x = coseMap.get(-2);
    const y = coseMap.get(-3);
    if (crv !== 1 || !Buffer.isBuffer(x) || !Buffer.isBuffer(y) || x.length !== 32 || y.length !== 32) {
      throw Object.assign(new Error("Unsupported EC2 passkey parameters"), { status: 400 });
    }
    const keyObj = createPublicKey({
      key: { kty: "EC", crv: "P-256", x: toBase64Url(x), y: toBase64Url(y) },
      format: "jwk",
    });
    return { alg: -7, publicKeySpki: keyObj.export({ type: "spki", format: "der" }).toString("base64") };
  }

  if (kty === 3 && alg === -257) {
    // RSA RS256
    const n = coseMap.get(-1);
    const e = coseMap.get(-2);
    if (!Buffer.isBuffer(n) || !Buffer.isBuffer(e) || n.length < 256) {
      throw Object.assign(new Error("Unsupported RSA passkey parameters"), { status: 400 });
    }
    const keyObj = createPublicKey({
      key: { kty: "RSA", n: toBase64Url(n), e: toBase64Url(e) },
      format: "jwk",
    });
    return { alg: -257, publicKeySpki: keyObj.export({ type: "spki", format: "der" }).toString("base64") };
  }

  throw Object.assign(new Error("Unsupported passkey algorithm; use ES256 or RS256"), { status: 400 });
}

export function parseAuthData(authData) {
  if (!Buffer.isBuffer(authData) || authData.length < 37) {
    throw Object.assign(new Error("Invalid authenticator data"), { status: 400 });
  }
  const rpIdHash = authData.subarray(0, 32);
  const flags = authData[32];
  const userPresent = Boolean(flags & 0x01);
  const userVerified = Boolean(flags & 0x04);
  const hasAttestedCredential = Boolean(flags & 0x40);
  const signCount = authData.readUInt32BE(33);

  let credentialId = null;
  let coseKey = null;
  if (hasAttestedCredential) {
    if (authData.length < 55) throw Object.assign(new Error("Truncated attested credential data"), { status: 400 });
    const credIdLen = authData.readUInt16BE(53);
    const credEnd = 55 + credIdLen;
    if (authData.length <= credEnd) throw Object.assign(new Error("Truncated credential ID or public key"), { status: 400 });
    credentialId = authData.subarray(55, credEnd);
    const decoded = decodeCbor(authData.subarray(credEnd));
    coseKey = decoded.value;
  }

  return { rpIdHash, userPresent, userVerified, hasAttestedCredential, signCount, credentialId, coseKey };
}

function parseClientData(clientDataJsonB64, expectedType, expectedChallenge, expectedOrigin) {
  const bytes = fromBase64Url(clientDataJsonB64);
  let parsed;
  try {
    parsed = JSON.parse(bytes.toString("utf8"));
  } catch {
    throw Object.assign(new Error("Invalid clientDataJSON"), { status: 400 });
  }
  if (!parsed || typeof parsed !== "object") throw Object.assign(new Error("Invalid clientDataJSON"), { status: 400 });
  if (parsed.type !== expectedType) throw Object.assign(new Error("WebAuthn ceremony type mismatch"), { status: 400 });
  if (parsed.challenge !== expectedChallenge) throw Object.assign(new Error("WebAuthn challenge mismatch"), { status: 400 });
  if (parsed.origin !== expectedOrigin) throw Object.assign(new Error("WebAuthn origin mismatch"), { status: 403 });
  return bytes;
}

export function verifyPasskeyRegistration({
  attestationObjectB64,
  clientDataJsonB64,
  expectedChallenge,
  expectedOrigin,
  expectedRpId,
}) {
  parseClientData(clientDataJsonB64, "webauthn.create", expectedChallenge, expectedOrigin);
  const attestationBuf = fromBase64Url(attestationObjectB64);
  const { value: attObj } = decodeCbor(attestationBuf);
  if (!(attObj instanceof Map) || !Buffer.isBuffer(attObj.get("authData"))) {
    throw Object.assign(new Error("Invalid attestationObject"), { status: 400 });
  }
  const parsed = parseAuthData(attObj.get("authData"));
  if (!parsed.rpIdHash.equals(sha256(Buffer.from(expectedRpId, "utf8")))) {
    throw Object.assign(new Error("Passkey RP ID mismatch"), { status: 403 });
  }
  if (!parsed.userPresent || !parsed.hasAttestedCredential || !parsed.credentialId || !parsed.coseKey) {
    throw Object.assign(new Error("Passkey attestation missing user presence or credential"), { status: 400 });
  }
  const { alg, publicKeySpki } = coseKeyToPublicKey(parsed.coseKey);
  return {
    credentialId: toBase64Url(parsed.credentialId),
    publicKeySpki,
    alg,
    signCount: parsed.signCount,
  };
}

export function verifyPasskeyAssertion({
  authenticatorDataB64,
  clientDataJsonB64,
  signatureB64,
  expectedChallenge,
  expectedOrigin,
  expectedRpId,
  storedPublicKeySpki,
  storedAlg,
  storedSignCount,
}) {
  const clientDataBytes = parseClientData(clientDataJsonB64, "webauthn.get", expectedChallenge, expectedOrigin);
  const authDataBytes = fromBase64Url(authenticatorDataB64);
  const signatureBytes = fromBase64Url(signatureB64);

  const parsed = parseAuthData(authDataBytes);
  if (!parsed.rpIdHash.equals(sha256(Buffer.from(expectedRpId, "utf8")))) {
    throw Object.assign(new Error("Passkey RP ID mismatch"), { status: 403 });
  }
  if (!parsed.userPresent) {
    throw Object.assign(new Error("Passkey assertion missing user presence"), { status: 400 });
  }
  if (storedAlg !== -7 && storedAlg !== -257) {
    throw Object.assign(new Error("Unsupported stored passkey algorithm"), { status: 400 });
  }

  const keyObj = createPublicKey({
    key: Buffer.from(storedPublicKeySpki, "base64"),
    format: "der",
    type: "spki",
  });
  const signedData = Buffer.concat([authDataBytes, sha256(clientDataBytes)]);
  const verifier = createVerify("SHA256");
  verifier.update(signedData);
  if (!verifier.verify(keyObj, signatureBytes)) {
    throw Object.assign(new Error("Invalid passkey signature"), { status: 401 });
  }

  if ((storedSignCount > 0 || parsed.signCount > 0) && parsed.signCount <= storedSignCount) {
    throw Object.assign(new Error("Passkey sign counter did not advance; possible cloned authenticator"), { status: 401 });
  }

  return { nextSignCount: parsed.signCount };
}

export function createChallengeStore(ttlMs = 300_000) {
  const challenges = new Map();
  return {
    issue(payload) {
      const now = Date.now();
      for (const [k, v] of challenges) {
        if (v.expiresAt <= now) challenges.delete(k);
      }
      if (challenges.size > 1000) {
        const oldest = challenges.keys().next().value;
        if (oldest) challenges.delete(oldest);
      }
      const challengeId = randomBytes(16).toString("hex");
      const challenge = toBase64Url(randomBytes(32));
      challenges.set(challengeId, { ...payload, challenge, expiresAt: now + ttlMs });
      return { challengeId, challenge };
    },
    consume(challengeId, expectedKind) {
      const entry = challenges.get(challengeId);
      challenges.delete(challengeId);
      if (!entry || entry.expiresAt <= Date.now() || entry.kind !== expectedKind) {
        return null;
      }
      return entry;
    },
  };
}

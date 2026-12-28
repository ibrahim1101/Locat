import type { AppLockView, OperationResult } from "../contracts";

export type AppLockAutoLock = AppLockView["autoLock"];

const STORAGE_PREFIX = "locat:appLock:v1:";
const VALID_AUTO_LOCK: readonly AppLockAutoLock[] = ["immediate", "1m", "5m", "15m", "1h", "never"];

type StoredAppLock = {
  version: 1;
  saltHex: string;
  hashHex: string;
  autoLock: AppLockAutoLock;
  updatedAt: number;
};

function keyFor(accountId: string): string {
  return `${STORAGE_PREFIX}${accountId}`;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function fromHex(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function deriveHashHex(passcode: string, salt: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  const encoded = new TextEncoder().encode(passcode);
  if (!subtle) {
    throw new Error("Web Crypto is unavailable in this environment");
  }
  const key = await subtle.importKey("raw", encoded, "PBKDF2", false, ["deriveBits"]);
  const saltBuf = new Uint8Array(salt).buffer;
  const bits = await subtle.deriveBits(
    { name: "PBKDF2", salt: saltBuf, iterations: 100_000, hash: "SHA-256" },
    key,
    256,
  );
  return toHex(new Uint8Array(bits));
}

function readRecord(accountId: string): StoredAppLock | null {
  if (!accountId) return null;
  try {
    const raw = globalThis.localStorage?.getItem(keyFor(accountId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredAppLock>;
    if (
      parsed.version !== 1 ||
      typeof parsed.saltHex !== "string" ||
      !/^[0-9a-f]{32}$/.test(parsed.saltHex) ||
      typeof parsed.hashHex !== "string" ||
      !/^[0-9a-f]{64}$/.test(parsed.hashHex)
    ) {
      return null;
    }
    const autoLock = VALID_AUTO_LOCK.includes(parsed.autoLock as AppLockAutoLock)
      ? (parsed.autoLock as AppLockAutoLock)
      : "5m";
    return {
      version: 1,
      saltHex: parsed.saltHex,
      hashHex: parsed.hashHex,
      autoLock,
      updatedAt: typeof parsed.updatedAt === "number" ? parsed.updatedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

function writeRecord(accountId: string, record: StoredAppLock): void {
  globalThis.localStorage?.setItem(keyFor(accountId), JSON.stringify(record));
}

export function getAppLockStatus(accountId: string): { configured: boolean; autoLock: AppLockAutoLock } {
  const rec = readRecord(accountId);
  return rec ? { configured: true, autoLock: rec.autoLock } : { configured: false, autoLock: "5m" };
}

export function autoLockTimeoutMs(autoLock: AppLockAutoLock): number | null {
  switch (autoLock) {
    case "immediate":
      return 0;
    case "1m":
      return 60_000;
    case "5m":
      return 300_000;
    case "15m":
      return 900_000;
    case "1h":
      return 3_600_000;
    case "never":
      return null;
  }
}

export async function setAppLockPasscode(
  accountId: string,
  passcode: string,
  autoLock?: AppLockAutoLock,
): Promise<OperationResult> {
  if (!accountId) {
    return { status: "error", code: "AUTH_REQUIRED", message: "Sign in to configure App Lock." };
  }
  if (passcode.length < 6 || passcode.length > 128) {
    return { status: "error", code: "INVALID_PASSCODE", message: "Passcode must be 6 to 128 characters." };
  }
  const existing = readRecord(accountId);
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const hashHex = await deriveHashHex(passcode, salt);
  const nextAutoLock = autoLock && VALID_AUTO_LOCK.includes(autoLock)
    ? autoLock
    : existing?.autoLock ?? "5m";
  writeRecord(accountId, {
    version: 1,
    saltHex: toHex(salt),
    hashHex,
    autoLock: nextAutoLock,
    updatedAt: Date.now(),
  });
  return { status: "ok", value: undefined };
}

export function setAppLockAutoLock(accountId: string, autoLock: AppLockAutoLock): OperationResult {
  const existing = readRecord(accountId);
  if (!existing) {
    return { status: "error", code: "NOT_CONFIGURED", message: "Set an App Lock passcode first." };
  }
  if (!VALID_AUTO_LOCK.includes(autoLock)) {
    return { status: "error", code: "INVALID_AUTO_LOCK", message: "Invalid auto-lock interval." };
  }
  writeRecord(accountId, { ...existing, autoLock, updatedAt: Date.now() });
  return { status: "ok", value: undefined };
}

export async function verifyAppLockPasscode(accountId: string, passcode: string): Promise<OperationResult> {
  const existing = readRecord(accountId);
  if (!existing) {
    return { status: "error", code: "NOT_CONFIGURED", message: "App Lock is not configured." };
  }
  if (!passcode) {
    return { status: "error", code: "INVALID_PASSCODE", message: "Enter your passcode." };
  }
  const candidateHex = await deriveHashHex(passcode, fromHex(existing.saltHex));
  if (!constantTimeEqualHex(candidateHex, existing.hashHex)) {
    return { status: "error", code: "INVALID_PASSCODE", message: "Incorrect passcode." };
  }
  return { status: "ok", value: undefined };
}

export async function removeAppLockPasscode(accountId: string, passcode: string): Promise<OperationResult> {
  const check = await verifyAppLockPasscode(accountId, passcode);
  if (check.status !== "ok") return check;
  globalThis.localStorage?.removeItem(keyFor(accountId));
  return { status: "ok", value: undefined };
}

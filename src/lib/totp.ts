/**
 * Pure Web Crypto RFC 6238 TOTP authenticator (HMAC-SHA1/256/512).
 * Secrets never leave the browser.
 */
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function decodeBase32(input: string): Uint8Array<ArrayBuffer> {
  const cleaned = input.toUpperCase().replace(/[\s=-]+/g, "");
  if (!cleaned) throw new Error("Enter a Base32 authenticator secret");
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of cleaned) {
    const idx = BASE32.indexOf(ch);
    if (idx < 0) throw new Error("Invalid Base32 character in TOTP secret");
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  const buffer = new ArrayBuffer(out.length);
  const view = new Uint8Array(buffer);
  view.set(out);
  return view;
}

export async function generateTotp(
  secretBase32: string,
  {
    timestampMs = Date.now(),
    stepSeconds = 30,
    digits = 6,
    algorithm = "SHA-1",
  }: {
    timestampMs?: number;
    stepSeconds?: number;
    digits?: 6 | 8;
    algorithm?: "SHA-1" | "SHA-256" | "SHA-512";
  } = {},
): Promise<{ code: string; remainingSeconds: number }> {
  if (![6, 8].includes(digits)) throw new Error("TOTP digits must be 6 or 8");
  if (!Number.isFinite(stepSeconds) || stepSeconds < 10 || stepSeconds > 120) {
    throw new Error("TOTP step must be 10–120 seconds");
  }
  const keyBytes = decodeBase32(secretBase32);
  const counter = Math.floor(timestampMs / 1000 / stepSeconds);
  const remainingSeconds = stepSeconds - (Math.floor(timestampMs / 1000) % stepSeconds);

  const counterBuf = new ArrayBuffer(8);
  const view = new DataView(counterBuf);
  view.setUint32(0, Math.floor(counter / 0x100000000), false);
  view.setUint32(4, counter >>> 0, false);

  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: algorithm },
    false,
    ["sign"],
  );
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", cryptoKey, counterBuf));
  const offset = sig[sig.length - 1] & 0x0f;
  const binary =
    ((sig[offset] & 0x7f) << 24) |
    ((sig[offset + 1] & 0xff) << 16) |
    ((sig[offset + 2] & 0xff) << 8) |
    (sig[offset + 3] & 0xff);
  const code = String(binary % 10 ** digits).padStart(digits, "0");
  return { code, remainingSeconds };
}

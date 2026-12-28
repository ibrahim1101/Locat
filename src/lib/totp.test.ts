import { webcrypto } from "node:crypto";
import { expect, it, vi } from "vitest";
import { decodeBase32, generateTotp } from "./totp";

it("decodes Base32 and matches official RFC 6238 SHA-1 test vector", async () => {
  vi.stubGlobal("crypto", webcrypto);
  // RFC 6238 Appendix B secret "12345678901234567890" in Base32
  const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
  expect(decodeBase32(secret)).toHaveLength(20);
  // At T = 59s, RFC 6238 8-digit SHA-1 vector is 94287082 (6-digit: 287082)
  const res = await generateTotp(secret, { timestampMs: 59_000, digits: 8, algorithm: "SHA-1" });
  expect(res.code).toBe("94287082");
  expect(() => decodeBase32("INVALID!1")).toThrow();
  vi.unstubAllGlobals();
});

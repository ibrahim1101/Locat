import { describe, expect, it } from "vitest";
import { encodeQrMatrix } from "./qrCode";

describe("encodeQrMatrix", () => {
  it("encodes a short LAN URL into a valid square matrix with finder patterns", () => {
    const m = encodeQrMatrix("http://192.168.1.6:8787");
    expect(m).not.toBeNull();
    const n = m!.length;
    expect(n).toBe(25); // Version 2 (23 bytes <= 32)
    expect(m!.every(row => row.length === n)).toBe(true);
    // Top-left 7x7 finder corners must be dark
    expect(m![0][0]).toBe(true);
    expect(m![0][6]).toBe(true);
    expect(m![6][0]).toBe(true);
    expect(m![6][6]).toBe(true);
    // Top-right & bottom-left finder corners
    expect(m![0][n - 1]).toBe(true);
    expect(m![n - 1][0]).toBe(true);
    // Center of top-left finder (3,3) is dark, ring (1,1) is light
    expect(m![3][3]).toBe(true);
    expect(m![1][1]).toBe(false);
    // Mandatory dark module at (4*version + 9, 8) = (17, 8)
    expect(m![17][8]).toBe(true);
    // Split format strips must mirror the primary top-left format strip
    for (let i = 0; i <= 5; i++) expect(m![n - 1 - i][8]).toBe(m![8][i]); // b14..b9
    expect(m![n - 7][8]).toBe(m![8][7]); // b8
    expect(m![8][n - 8]).toBe(m![8][8]); // b7
    expect(m![8][n - 7]).toBe(m![7][8]); // b6
    for (let i = 0; i <= 5; i++) expect(m![8][n - 6 + i]).toBe(m![5 - i][8]); // b5..b0
  });

  it("scales up to Version 3 for longer Tailscale URLs", () => {
    const m = encodeQrMatrix("https://my-raspberry-pi-home.tail12345.ts.net");
    expect(m).not.toBeNull();
    expect(m!.length).toBe(29);
  });

  it("returns null for payloads beyond Version 5 capacity", () => {
    expect(encodeQrMatrix("a".repeat(120))).toBeNull();
  });
});

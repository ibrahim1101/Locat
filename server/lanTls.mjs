import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/**
 * Ensures a persistent self-signed LAN HTTPS PKCS#12 (.pfx) bundle exists in `dir`
 * so PC servers in LAN mode can serve HTTPS on port 18443 for Android WebView.
 */
export async function readLanTlsPair(dir, lanIps = []) {
  const pfxFile = join(dir, "lan-tls.pfx");
  const passFile = join(dir, "lan-tls.pass");
  if (existsSync(pfxFile) && existsSync(passFile)) {
    const [pfx, passphrase] = await Promise.all([readFile(pfxFile), readFile(passFile, "utf8")]);
    return { pfx, passphrase: passphrase.trim() };
  }
  if (process.platform !== "win32") return null;

  mkdirSync(dir, { recursive: true });
  const passphrase = randomBytes(24).toString("hex");
  const dnsNames = ["localhost", ...lanIps.filter((ip) => /^[0-9.]+$/.test(ip))];
  const uniqueDns = [...new Set(dnsNames)];
  const script = [
    "$ErrorActionPreference = 'Stop'",
    `$cert = New-SelfSignedCertificate -DnsName @(${uniqueDns.map((n) => `'${n}'`).join(",")}) -CertStoreLocation 'Cert:\\CurrentUser\\My' -NotAfter (Get-Date).AddYears(3) -KeyAlgorithm RSA -KeyLength 2048 -KeyExportPolicy Exportable -HashAlgorithm SHA256 -FriendlyName 'Locat LAN HTTPS'`,
    "try {",
    `  $pfxBytes = $cert.Export([System.Security.Cryptography.X509Certificates.X509ContentType]::Pfx, '${passphrase}')`,
    "  Write-Output ('PFX:' + [System.Convert]::ToBase64String($pfxBytes))",
    "} finally {",
    "  Remove-Item -LiteralPath ('Cert:\\CurrentUser\\My\\' + $cert.Thumbprint) -Force -ErrorAction SilentlyContinue",
    "}",
  ].join("; ");

  try {
    const { stdout } = await execFileAsync("powershell.exe", ["-NoProfile", "-Command", script], {
      timeout: 15000,
    });
    const pfxLine = stdout.split(/\r?\n/).find((l) => l.startsWith("PFX:"));
    if (!pfxLine) return null;
    const pfx = Buffer.from(pfxLine.slice(4), "base64");
    await writeFile(passFile, passphrase, { mode: 0o600 });
    await writeFile(pfxFile, pfx, { mode: 0o600 });
    return { pfx, passphrase };
  } catch {
    return null;
  }
}

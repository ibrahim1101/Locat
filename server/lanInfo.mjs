import { networkInterfaces } from 'node:os';

const VIRTUAL_IF_RE = /vmware|virtualbox|vbox|hyper-v|vethernet|wsl|docker|br-|veth|virbr|tun|tap|loopback/i;

function isPrivateOrTailscaleIpv4(ip) {
  const parts = String(ip).split('.').map(Number);
  if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b] = parts;
  if (a === 10) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // Tailscale CGNAT range
  return false;
}

/**
 * Returns non-loopback private LAN / Tailscale IPv4 addresses sorted so physical
 * Ethernet/Wi-Fi adapters come first (virtual hypervisor adapters last).
 */
export function listLanAddresses({ port = 8787, secure = false, publicOrigin = null } = {}) {
  const scheme = secure ? 'https' : 'http';
  const results = [];
  const seen = new Set();

  if (publicOrigin) {
    seen.add(publicOrigin);
    results.push({ label: 'Public / Tailscale HTTPS', address: publicOrigin, url: publicOrigin, kind: 'https' });
  }

  let interfaces = {};
  try { interfaces = networkInterfaces() ?? {}; } catch { interfaces = {}; }

  const physical = [];
  const tailscale = [];
  const virtual = [];

  for (const [name, addrs] of Object.entries(interfaces)) {
    for (const info of addrs ?? []) {
      const family = info.family === 4 || info.family === 'IPv4';
      if (!family || info.internal) continue;
      if (!isPrivateOrTailscaleIpv4(info.address)) continue;
      const url = `${scheme}://${info.address}:${port}`;
      if (seen.has(url)) continue;
      seen.add(url);
      const isTs = /^100\./.test(info.address) || /tailscale/i.test(name);
      const isVirt = VIRTUAL_IF_RE.test(name);
      const entry = {
        label: name,
        address: info.address,
        url,
        kind: isTs ? 'tailscale' : isVirt ? 'virtual' : 'lan',
      };
      if (isTs) tailscale.push(entry);
      else if (isVirt) virtual.push(entry);
      else physical.push(entry);
    }
  }

  results.push(...physical, ...tailscale, ...virtual);
  return results;
}

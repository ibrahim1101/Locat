import { createSocket } from 'node:dgram';

const MULTICAST_GROUP = '239.255.77.77';
const MULTICAST_PORT = 48787;
const MAX_PACKET_BYTES = 512;
const MAX_PEERS = 32;
const PEER_TTL_MS = 35_000;
const UUID_RE = /^[a-f0-9-]{36}$/;

/**
 * Validates an incoming LAN discovery beacon strictly.
 * Discovered peers are NEVER auto-trusted or auto-connected; users always review & verify.
 */
export function parseLanBeacon(buffer, remoteAddress) {
  if (!buffer || buffer.length === 0 || buffer.length > MAX_PACKET_BYTES) return null;
  let data;
  try { data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer)); } catch { return null; }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  if (data.app !== 'Locat' || data.protocolVersion !== 1) return null;
  if (typeof data.serverId !== 'string' || !UUID_RE.test(data.serverId)) return null;
  if (!Number.isInteger(data.port) || data.port < 1 || data.port > 65535) return null;
  if (typeof data.tls !== 'boolean') return null;
  const name = typeof data.name === 'string' && data.name.trim() ? data.name.trim().slice(0, 64) : 'Locat Server';
  const address = String(remoteAddress ?? '').replace(/^::ffff:/, '').slice(0, 64);
  if (!address) return null;
  return { serverId: data.serverId, name, address, port: data.port, tls: data.tls };
}

/**
 * Optional zero-dependency UDP multicast LAN discovery for home networks.
 * Disabled by default; opt in with LOCAT_LAN_DISCOVERY=1.
 */
export function createLanDiscovery({
  enabled = process.env.LOCAT_LAN_DISCOVERY === '1',
  serverId,
  name = 'Locat Server',
  port,
  tls = false,
  intervalMs = 10_000,
} = {}) {
  const peers = new Map();
  if (!enabled || !serverId || !Number.isInteger(port)) {
    return { active: false, list: () => [], stop() {} };
  }
  const socket = createSocket({ type: 'udp4', reuseAddr: true });
  const payload = Buffer.from(JSON.stringify({ app: 'Locat', protocolVersion: 1, serverId, name: String(name).slice(0, 64), port, tls }));
  let timer = null;
  let active = false;

  socket.on('error', () => {});
  socket.on('message', (msg, rinfo) => {
    const peer = parseLanBeacon(msg, rinfo.address);
    if (!peer || peer.serverId === serverId) return;
    const now = Date.now();
    for (const [id, entry] of peers) if (now - entry.lastSeenAt > PEER_TTL_MS) peers.delete(id);
    if (!peers.has(peer.serverId) && peers.size >= MAX_PEERS) return;
    peers.set(peer.serverId, { ...peer, lastSeenAt: now });
  });

  socket.bind(MULTICAST_PORT, () => {
    try {
      socket.addMembership(MULTICAST_GROUP);
      socket.setMulticastTTL(1); // Link-local LAN only — never cross routers.
      active = true;
      const send = () => {
        try { socket.send(payload, 0, payload.length, MULTICAST_PORT, MULTICAST_GROUP); } catch {}
      };
      send();
      timer = setInterval(send, intervalMs);
      timer.unref?.();
    } catch {
      active = false;
    }
  });

  return {
    get active() { return active; },
    list() {
      const now = Date.now();
      for (const [id, entry] of peers) if (now - entry.lastSeenAt > PEER_TTL_MS) peers.delete(id);
      return [...peers.values()];
    },
    stop() {
      active = false;
      if (timer) { clearInterval(timer); timer = null; }
      try { socket.close(); } catch {}
    },
  };
}

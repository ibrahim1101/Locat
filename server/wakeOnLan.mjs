import { createSocket } from 'node:dgram';

const MAC_RE = /^([0-9a-fA-F]{2}[:-]){5}[0-9a-fA-F]{2}$/;

/** Builds the standard 102-byte Wake-on-LAN magic packet for a validated MAC address. */
export function buildMagicPacket(mac) {
  if (typeof mac !== 'string' || !MAC_RE.test(mac.trim())) {
    throw Object.assign(new Error('Invalid MAC address (use AA:BB:CC:DD:EE:FF)'), { status: 400 });
  }
  const bytes = mac.trim().split(/[:-]/).map(hex => Number.parseInt(hex, 16));
  const packet = Buffer.alloc(6 + 16 * 6);
  packet.fill(0xff, 0, 6);
  for (let i = 0; i < 16; i++) {
    for (let j = 0; j < 6; j++) packet[6 + i * 6 + j] = bytes[j];
  }
  return packet;
}

/**
 * Operator-configured Wake-on-LAN allowlist sender.
 * Only MAC addresses explicitly registered in LOCAT_WOL_TARGETS JSON may be woken,
 * preventing arbitrary LAN broadcast abuse.
 */
export function createWakeOnLan(env = process.env) {
  const raw = env.LOCAT_WOL_TARGETS?.trim() ?? '[]';
  let parsed = [];
  try { parsed = JSON.parse(raw); } catch { throw new Error('Invalid LOCAT_WOL_TARGETS JSON'); }
  if (!Array.isArray(parsed) || parsed.length > 32) throw new Error('Invalid LOCAT_WOL_TARGETS list');
  const targets = new Map();
  for (const row of parsed) {
    if (!row || typeof row !== 'object' || typeof row.id !== 'string' || !/^[a-z0-9_-]{1,32}$/.test(row.id) || typeof row.name !== 'string' || !MAC_RE.test(row.mac ?? '')) {
      throw new Error('Invalid LOCAT_WOL_TARGETS entry');
    }
    targets.set(row.id, { id: row.id, name: row.name.trim().slice(0, 64), mac: row.mac.trim().toUpperCase() });
  }
  return {
    list: () => [...targets.values()].map(({ id, name }) => ({ id, name })), // Never leak MACs unnecessarily
    async wake(id) {
      const target = targets.get(id);
      if (!target) throw Object.assign(new Error('Wake target not found'), { status: 404 });
      const packet = buildMagicPacket(target.mac);
      const socket = createSocket('udp4');
      try {
        await new Promise((resolve, reject) => {
          socket.once('error', reject);
          socket.bind(0, () => {
            socket.setBroadcast(true);
            socket.send(packet, 0, packet.length, 9, '255.255.255.255', err => err ? reject(err) : resolve());
          });
        });
      } finally {
        try { socket.close(); } catch {}
      }
      return { ok: true, id: target.id, name: target.name };
    },
  };
}

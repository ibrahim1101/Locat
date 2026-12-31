import {NearbyDrop} from "./NearbyDrop";
import { useCallback, useEffect, useMemo, useState } from "react";
import { CheckCircle2, HardDrive, Network, Power, QrCode, Radio, RefreshCw, Server, Wifi, WifiOff } from "lucide-react";
import { encodeQrMatrix } from "@/lib/qrCode";
import { useSession } from "@/app/session";
import { Screen } from "@/layouts/Screen";
import { Badge, Banner, Button, ListRow, Section, SectionTitle } from "@/ui";

type LanPeer = { serverId: string; origin?: string; host?: string; port?: number; tls?: boolean; lastSeenAt?: number };
type WolTarget = { id: string; label: string };

export function LiveOfflineLan() {
  const { connection, user } = useSession();
  const [peers, setPeers] = useState<LanPeer[]>([]);
  const [lanActive, setLanActive] = useState(false);
  const [wolTargets, setWolTargets] = useState<WolTarget[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  const online = connection.mode === "server" && connection.server === "connected";
  const shareOrigin = useMemo(() => {
    const raw = connection.origin ?? window.location.origin;
    try {
      const parsed = new URL(raw);
      if (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost" || parsed.hostname === "::1") {
        const lan = peers.find(p => p.tls && p.origin && !p.origin.includes("127.0.0.1")) ?? peers.find(p => p.origin && !p.origin.includes("127.0.0.1"));
        if (lan?.origin) return lan.origin;
      }
    } catch { /* fallback to raw */ }
    return raw;
  }, [connection.origin, peers]);
  const joinDeepLink = useMemo(() => `locat://connect?url=${encodeURIComponent(shareOrigin)}`, [shareOrigin]);
  const qrMatrix = useMemo(() => encodeQrMatrix(joinDeepLink), [joinDeepLink]);

  const refresh = useCallback(async () => {
    if (!user || connection.mode === "local-only") return;
    setBusy(true);
    try {
      const [pRes, wRes] = await Promise.all([
        fetch("/api/connect/lan-peers", { credentials: "same-origin", cache: "no-store" }).then(r => (r.ok ? r.json() : null)).catch(() => null),
        fetch("/api/control/wol", { credentials: "same-origin", cache: "no-store" }).then(r => (r.ok ? r.json() : null)).catch(() => null),
      ]);
      if (pRes) { setLanActive(Boolean(pRes.active)); setPeers(Array.isArray(pRes.peers) ? pRes.peers : []); }
      if (wRes) { setWolTargets(Array.isArray(wRes.targets) ? wRes.targets : []); }
    } finally {
      setBusy(false);
    }
  }, [user, connection.mode]);

  useEffect(() => {
    if (!user || connection.mode === "local-only") return;
    let active = true;
    void Promise.all([
      fetch("/api/connect/lan-peers", { credentials: "same-origin", cache: "no-store" }).then(r => (r.ok ? r.json() : null)).catch(() => null),
      fetch("/api/control/wol", { credentials: "same-origin", cache: "no-store" }).then(r => (r.ok ? r.json() : null)).catch(() => null),
    ]).then(([pRes, wRes]) => {
      if (!active) return;
      if (pRes) { setLanActive(Boolean(pRes.active)); setPeers(Array.isArray(pRes.peers) ? pRes.peers : []); }
      if (wRes) { setWolTargets(Array.isArray(wRes.targets) ? wRes.targets : []); }
    });
    return () => { active = false; };
  }, [user, connection.mode]);

  const wake = async (target: WolTarget) => {
    setBusy(true); setNotice("");
    try {
      const res = await fetch("/api/control/wol", {
        method: "POST", credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: target.id }),
      });
      const data = await res.json().catch(() => null) as { error?: string } | null;
      if (!res.ok) throw new Error(data?.error || "Wake failed");
      setNotice(`Wake-on-LAN magic packet sent to ${target.label}.`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Could not send Wake-on-LAN packet.");
    } finally { setBusy(false); }
  };

  return (
    <Screen
      title="Offline & LAN"
      subtitle="Zero-internet operation, local network peers, Raspberry Pi access, and Wake-on-LAN"
      testId="offline-lan-screen"
      actions={<Button size="sm" variant="ghost" icon={RefreshCw} loading={busy} onClick={() => void refresh()}>Refresh LAN</Button>}
    >
      <div className="mx-auto max-w-5xl space-y-6">
        {notice && <Banner tone="info" icon={CheckCircle2} title={notice} />}
        <NearbyDrop />

        <div className="grid gap-4 md:grid-cols-3">
          <div className="rounded-2xl p-4 surface-card">
            {online ? <Wifi className="size-5 text-ok" /> : <WifiOff className="size-5 text-warn" />}
            <p className="mt-3 text-sm font-bold">{online ? "Connected to Local Server" : connection.mode === "local-only" ? "Offline Local Mode" : "Server Unreachable"}</p>
            <p className="mt-1 truncate font-mono text-2xs text-ink-3">{connection.origin ?? "No server configured"}</p>
          </div>
          <div className="rounded-2xl p-4 surface-card">
            <Radio className="size-5 text-ember" />
            <p className="mt-3 text-sm font-bold">LAN Discovery: {lanActive ? "Active" : "Standby"}</p>
            <p className="mt-1 text-2xs text-ink-3">{peers.length} discovered peer(s) on your Wi-Fi/Ethernet</p>
          </div>
          <div className="rounded-2xl p-4 surface-card">
            <HardDrive className="size-5 text-info" />
            <p className="mt-3 text-sm font-bold">Direct LAN Transfer</p>
            <p className="mt-1 text-2xs text-ink-3">HTTP Byte-Range streams straight off disk with resume</p>
          </div>
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          {qrMatrix && (
            <section className="rounded-2xl p-5 surface-card lg:col-span-2">
              <div className="flex flex-wrap items-center gap-5">
                <div className="inline-block shrink-0 rounded-xl bg-white p-2.5">
                  <svg width={qrMatrix.length * 4} height={qrMatrix.length * 4} viewBox={`0 0 ${qrMatrix.length} ${qrMatrix.length}`} role="img" aria-label="Server join QR code">
                    {qrMatrix.map((row, y) => row.map((cell, x) => cell ? <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill="#0A0A0B" /> : null))}
                  </svg>
                </div>
                <div className="min-w-0 flex-1 space-y-1.5">
                  <p className="flex items-center gap-2 text-base font-bold"><QrCode className="size-4 text-ember" />Scan QR to join on phone</p>
                  <p className="text-xs text-ink-3">Open your phone camera or tap <strong>Scan QR</strong> in the Locat Android app to connect to this server.</p>
                  <p className="break-all font-mono text-xs text-ink-2">{shareOrigin}</p>
                </div>
              </div>
            </section>
          )}
          <section>
            <SectionTitle>What works with ZERO internet</SectionTitle>
            <Section>
              <ListRow icon={CheckCircle2} title="Cinema, Music & Photos" subtitle="Play all local/LAN files, 4K MKV, HLS transcoding & Scene Studio" trailing={<Badge tone="ok">Offline</Badge>} />
              <ListRow icon={CheckCircle2} title="Equalizer Studio" subtitle="31-band EQ, IEM/headset profiles, tone generator & APO export" trailing={<Badge tone="ok">Offline</Badge>} />
              <ListRow icon={CheckCircle2} title="Vault & Secrets" subtitle="AES-256-GCM encryption runs locally on your device" trailing={<Badge tone="ok">LAN only</Badge>} />
              <ListRow icon={CheckCircle2} title="Calendar, Workspace & Share links" subtitle="Stored in local SQLite — works on Wi-Fi without ISP" trailing={<Badge tone="ok">LAN only</Badge>} />
              <ListRow icon={Server} title="Online subtitle & TMDB lookups" subtitle="Only external web lookups need internet access" trailing={<Badge>Internet</Badge>} />
            </Section>
          </section>

          <section className="space-y-4">
            <div>
              <SectionTitle>LAN peers ({peers.length})</SectionTitle>
              <Section>
                {!peers.length ? (
                  <div className="p-5 text-xs text-ink-3">No peers advertising yet. Start another Locat server with <code className="font-mono">LOCAT_LAN_DISCOVERY=1</code> on the same Wi-Fi/Ethernet.</div>
                ) : peers.map(p => (
                  <ListRow
                    key={p.serverId}
                    icon={Network}
                    title={p.origin || `${p.host ?? "LAN peer"}:${p.port ?? 8787}`}
                    subtitle={`ID ${p.serverId.slice(0, 8)}${p.lastSeenAt ? ` · seen ${new Date(p.lastSeenAt).toLocaleTimeString()}` : ""}`}
                    trailing={<Badge tone={p.tls ? "ok" : "warn"}>{p.tls ? "HTTPS" : "HTTP"}</Badge>}
                  />
                ))}
              </Section>
            </div>

            <div>
              <SectionTitle>Wake-on-LAN ({wolTargets.length})</SectionTitle>
              <Section>
                {!wolTargets.length ? (
                  <div className="p-5 text-xs text-ink-3">No wake targets configured. Set <code className="font-mono">LOCAT_WOL_TARGETS</code> on the server host to wake your PC/Pi with one click.</div>
                ) : wolTargets.map(t => (
                  <ListRow key={t.id} icon={Power} title={t.label} trailing={<Button size="sm" variant="primary" disabled={busy} onClick={() => void wake(t)}>Wake</Button>} />
                ))}
              </Section>
            </div>
          </section>
        </div>

        <Banner tone="info" icon={Server} title="Accessing Raspberry Pi files without SSH">
          Run <code className="font-mono">node server/index.mjs</code> on your Raspberry Pi (with <code className="font-mono">LOCAT_MEDIA_AUTHORIZED_ROOTS=/mnt/seagate</code> or your folders), then open <code className="font-mono">http://&lt;pi-ip&gt;:8787</code> (or connect via Tailscale) from your PC, phone, or tablet to stream and download 20–50+ GB files directly with zero SSH.
        </Banner>
      </div>
    </Screen>
  );
}

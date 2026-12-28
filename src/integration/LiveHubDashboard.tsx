import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router";
import {
  Activity,
  Check,
  Copy,
  Database,
  HardDrive,
  MemoryStick,
  Network,
  QrCode,
  Radio,
  RefreshCw,
  Server,
  ShieldAlert,
  Smartphone,
  Timer,
  Users,
} from "lucide-react";
import { liveAdminApi, type AdminOverview } from "./liveAdminApi";
import { encodeQrMatrix } from "@/lib/qrCode";
import { Screen } from "@/layouts/Screen";
import { Badge, Banner, Button, ListRow, Section, SectionTitle } from "@/ui";

function formatBytes(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes)) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatUptime(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

export function LiveHubDashboard() {
  const nav = useNavigate();
  const [data, setData] = useState<AdminOverview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [selectedUrl, setSelectedUrl] = useState("");
  const [copiedUrl, setCopiedUrl] = useState("");

  const addresses = useMemo(() => {
    const list = data?.network?.addresses ?? [];
    if (list.length > 0) return list;
    const origin = typeof window !== "undefined" ? window.location.origin : "http://127.0.0.1:8787";
    return [{ label: "Current address", address: origin, url: origin, kind: "lan" as const }];
  }, [data]);

  const activeUrl = useMemo(() => {
    if (selectedUrl && addresses.some(a => a.url === selectedUrl)) return selectedUrl;
    return addresses[0]?.url ?? "";
  }, [addresses, selectedUrl]);

  const qrMatrix = useMemo(() => (activeUrl ? encodeQrMatrix(activeUrl) : null), [activeUrl]);

  const copyUrl = useCallback((url: string) => {
    void navigator.clipboard?.writeText(url).then(() => {
      setCopiedUrl(url);
      window.setTimeout(() => setCopiedUrl(prev => (prev === url ? "" : prev)), 1800);
    }).catch(() => {});
  }, []);

  const load = useCallback(async () => {
    setBusy(true);
    setError("");
    try {
      setData(await liveAdminApi.overview());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load server health");
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const poll = () => {
      void liveAdminApi.overview()
        .then(result => { if (active) { setData(result); setError(""); } })
        .catch(err => { if (active) setError(err instanceof Error ? err.message : "Could not load server health"); });
    };
    poll();
    const timer = window.setInterval(poll, 15000);
    return () => { active = false; clearInterval(timer); };
  }, []);

  const metrics = data ? [
    { icon: Users, label: "Users", value: String(data.stats.users.total), note: `${data.stats.users.active} active · ${data.stats.users.pending} pending` },
    { icon: Network, label: "Active sessions", value: String(data.stats.sessions), note: `${data.stats.users.admins} active admin(s)` },
    { icon: Smartphone, label: "Linked devices", value: String(data.stats.devices), note: "Non-revoked Link records" },
    { icon: ShieldAlert, label: "Account activity", value: String(data.stats.auditEvents), note: "Recorded audit events" },
    { icon: Database, label: "SQLite size", value: formatBytes(data.server.databaseSizeBytes), note: `Schema v${data.server.databaseSchemaVersion}` },
    { icon: MemoryStick, label: "Node memory", value: formatBytes(data.server.memoryRssBytes), note: `Heap ${formatBytes(data.server.memoryHeapBytes)}` },
    { icon: Timer, label: "Uptime", value: formatUptime(data.server.uptimeSeconds), note: `${data.server.runtime} · ${data.server.platform}` },
    { icon: HardDrive, label: "Media library", value: String(data.services.mediaItems), note: `${data.services.mediaLibraries} folders · ${data.services.hlsActiveSessions} HLS active` },
  ] : [];

  return (
    <Screen
      title="Hub"
      subtitle="Live server health · administrator only"
      testId="hub-screen"
      actions={
        <div className="flex items-center gap-2">
          <Button size="sm" variant="ghost" icon={RefreshCw} loading={busy} onClick={() => void load()}>Refresh</Button>
          <Button size="sm" variant="primary" onClick={() => nav("/admin")}>Manage users</Button>
        </div>
      }
    >
      <div className="mx-auto max-w-6xl space-y-6">
        {error && <Banner tone="danger" icon={ShieldAlert} title={error} />}
        {data?.server.maintenanceMode && <Banner tone="warn" icon={Activity} title="Maintenance mode is ON">Non-admin logins are blocked until you disable maintenance mode in Administration.</Banner>}

        {data && (
          <section id="connect" className="rounded-2xl p-5 surface-card">
            <div className="flex flex-col gap-5 md:flex-row md:items-center md:justify-between">
              <div className="min-w-0 flex-1 space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <QrCode className="size-4 text-ember" />
                  <h2 className="text-base font-bold text-ink">Connect devices</h2>
                  <Badge tone={data.network?.tls ? "ok" : data.network?.lanMode ? "warn" : "neutral"} dot>
                    {data.network?.tls ? "HTTPS ready" : data.network?.lanMode ? "Home Wi-Fi (LAN)" : "This PC only"}
                  </Badge>
                  {data.services.lanDiscovery === "up" && (
                    <Badge tone="ok" dot>Auto-discovery ON</Badge>
                  )}
                </div>
                <p className="text-xs leading-relaxed text-ink-3">
                  {data.network?.lanMode
                    ? "Open Locat on your phone, tablet, or TV on the same Wi-Fi — it will appear automatically, or scan this QR code."
                    : data.network?.tls
                      ? "Scan this QR code or open the address below on any phone, tablet, or PC."
                      : "Right-click the Locat tray icon → enable \"Allow home Wi-Fi devices (LAN)\" so your phone and tablet can connect over Wi-Fi."}
                </p>
                <div className="space-y-1.5">
                  {addresses.map(addr => {
                    const selected = addr.url === activeUrl;
                    return (
                      <div
                        key={addr.url}
                        className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs transition ${
                          selected ? "border-ember/50 bg-ember/10" : "border-white/10 bg-white/[0.02]"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setSelectedUrl(addr.url)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <span className="font-mono font-semibold text-ink">{addr.url}</span>
                          <span className="ml-2 text-2xs text-ink-3">{addr.label}</span>
                        </button>
                        <Button
                          size="sm"
                          variant="ghost"
                          icon={copiedUrl === addr.url ? Check : Copy}
                          onClick={() => copyUrl(addr.url)}
                        >
                          {copiedUrl === addr.url ? "Copied" : "Copy"}
                        </Button>
                      </div>
                    );
                  })}
                </div>
              </div>
              {qrMatrix && (
                <div className="flex shrink-0 flex-col items-center gap-2">
                  <div className="rounded-xl bg-white p-2.5 shadow-lg">
                    <svg
                      width="148"
                      height="148"
                      viewBox={`0 0 ${qrMatrix.length + 8} ${qrMatrix.length + 8}`}
                      role="img"
                      aria-label={`QR code for ${activeUrl}`}
                    >
                      <rect width="100%" height="100%" fill="#ffffff" />
                      {qrMatrix.map((row, r) =>
                        row.map((dark, c) =>
                          dark ? <rect key={`${r}-${c}`} x={c + 4} y={r + 4} width="1" height="1" fill="#0d0f13" /> : null,
                        ),
                      )}
                    </svg>
                  </div>
                  <span className="max-w-[164px] truncate font-mono text-2xs text-ink-3">{activeUrl}</span>
                </div>
              )}
            </div>
          </section>
        )}

        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {metrics.map((m, i) => {
            const Icon = m.icon;
            return (
              <div key={m.label} className="rounded-2xl p-4 surface-card" data-testid={`metric-${i}`}>
                <Icon className="size-4 text-ember" />
                <p className="mt-4 font-mono text-2xl font-bold">{m.value}</p>
                <p className="text-xs font-semibold text-ink-2">{m.label}</p>
                <p className="mt-1 text-2xs text-ink-3">{m.note}</p>
              </div>
            );
          })}
        </div>

        {data && (
          <div className="grid gap-6 lg:grid-cols-2">
            <section>
              <SectionTitle>Services & subsystems</SectionTitle>
              <Section>
                <ListRow icon={Database} title="SQLite database" subtitle={`Schema v${data.server.databaseSchemaVersion}`} trailing={<Badge tone={data.services.database === "up" ? "ok" : "danger"} dot>{data.services.database}</Badge>} />
                <ListRow icon={HardDrive} title="Auto media watcher" subtitle={`${data.services.mediaLibraries} root folder(s)`} trailing={<Badge tone={data.services.mediaWatcher === "up" ? "ok" : "neutral"} dot>{data.services.mediaWatcher === "up" ? "active" : "idle"}</Badge>} />
                <ListRow icon={Activity} title="Hardware video encoders" subtitle={data.services.hwEncoders.length ? data.services.hwEncoders.join(", ") : "Software libx264 fallback"} trailing={<Badge tone={data.services.hwEncoders.length ? "ok" : "neutral"}>{data.services.hwEncoders.length ? "HW ready" : "CPU"}</Badge>} />
                <ListRow icon={Radio} title="LAN multicast discovery" subtitle="Opt-in via LOCAT_LAN_DISCOVERY=1" trailing={<Badge tone={data.services.lanDiscovery === "up" ? "ok" : "neutral"} dot>{data.services.lanDiscovery === "up" ? "on" : "off"}</Badge>} />
                <ListRow icon={Server} title="Plex bridge" subtitle="Optional read-only connector" trailing={<Badge tone={data.services.plexBridge === "up" ? "ok" : "neutral"} dot>{data.services.plexBridge === "up" ? "configured" : "off"}</Badge>} />
              </Section>
            </section>
            <section>
              <SectionTitle>Identity & transport</SectionTitle>
              <Section>
                <ListRow icon={Server} title="Server name" subtitle={data.server.serverName} trailing={<Badge>{data.server.registrationMode}</Badge>} />
                <ListRow icon={Network} title="TLS / transport" subtitle={`Termination: ${data.server.tlsTermination}`} trailing={<Badge tone={data.server.tls ? "ok" : "warn"}>{data.server.tls ? "HTTPS" : "Local HTTP"}</Badge>} />
                <ListRow icon={ShieldAlert} title="Encrypted objects & queue" subtitle={`${data.stats.privateObjects} Vault/Secrets objects · ${data.stats.envelopesQueued} legacy envelopes`} trailing={<Badge>Metadata only</Badge>} />
                <ListRow icon={Server} title="Server ID" subtitle={<span className="font-mono text-2xs">{data.server.serverId}</span>} />
              </Section>
            </section>
          </div>
        )}
      </div>
    </Screen>
  );
}

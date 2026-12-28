import { useEffect, useState } from "react";
import { Screen } from "../layouts/Screen";
import { Button, formatBytes } from "../ui";
import { useSession } from "../app/session";
type Snapshot = { serverId?:string; tlsTermination?:string; runtime: string; uptimeSeconds: number; tls: boolean; origin: string; database: { schemaVersion: number; accessible: boolean }; media: { itemCount: number; truncated: boolean; hlsSupported?: boolean; hlsActiveSessions?: number; autoWatchActive?: number; hwEncoders?: string[]; plexConfigured?: boolean; libraries: { name: string; count: number; available: boolean }[] }; lanDiscoveryActive?: boolean; privateMessaging: string; nativeClients: string };
export function LiveDiagnostics({ offline = false }: { offline?: boolean }) {
  const { connection } = useSession();
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [storage, setStorage] = useState<StorageEstimate | null>(null);
  const [error, setError] = useState("");
  async function load() {
    const response = await fetch("/api/diagnostics", { credentials: "same-origin", cache: "no-store" });
    const data = await response.json(); if (!response.ok) throw new Error(data.error ?? "Diagnostics unavailable");
    return data as Snapshot;
  }
  useEffect(() => {
    let active = true;
    if (connection.mode !== "local-only") void load().then(data => { if (active) setSnapshot(data); }).catch(error => { if (active) setError(error.message); });
    if (navigator.storage?.estimate) void navigator.storage.estimate().then(data => { if (active) setStorage(data); }).catch(() => {});
    return () => { active = false; };
  }, [connection.mode]);
  return <Screen title={offline ? "Offline management" : "Diagnostics"} subtitle="Measured service and browser state" actions={connection.mode !== "local-only" ? <Button onClick={() => void load().then(data => { setSnapshot(data); setError(""); }).catch(error => setError(error.message))}>Refresh</Button> : undefined}>
    <div className="mx-auto max-w-5xl space-y-5">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-2xl p-4 surface-card"><p className="text-xs font-medium text-ink-3">Connection</p><p className="mt-1 text-base font-bold capitalize"><strong>{connection.server}</strong></p></div>
        <div className="rounded-2xl p-4 surface-card"><p className="text-xs font-medium text-ink-3">Real-time session</p><p className="mt-1 text-base font-bold"><strong>{connection.realtime ?? "Not active"}</strong></p></div>
      </div>
      <div className="rounded-2xl bg-s1/60 px-4 py-3 text-xs leading-relaxed text-ink-3 hairline">Device media remains in this browser. It is not part of the server database backup. Readiness checks run every 15 seconds when connected, retry with backoff after failures, and react to browser network changes.</div>
      {error && <p role="alert" className="rounded-xl bg-danger/10 px-4 py-3 text-sm text-danger hairline">{error}</p>}
      {snapshot && <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{[["Server instance", snapshot.serverId ?? "Not reported"], ["TLS termination", snapshot.tlsTermination ?? "Not reported"], ["Runtime", snapshot.runtime], ["Database schema", snapshot.database.schemaVersion], ["Database access", snapshot.database.accessible ? "Available" : "Failed"], ["HTTPS", snapshot.tls ? "Enabled" : "Loopback HTTP"], ["Server uptime", `${snapshot.uptimeSeconds}s`], ["Indexed server media", snapshot.media.itemCount], ["Scan cap reached", snapshot.media.truncated ? "Yes" : "No"], ["Cinema HLS engine", snapshot.media.hlsSupported ? `Ready · ${snapshot.media.hlsActiveSessions ?? 0} active` : "Unavailable"], ["Auto media watcher", snapshot.media.autoWatchActive ? `${snapshot.media.autoWatchActive} folder${snapshot.media.autoWatchActive === 1 ? "" : "s"}` : "Off (no folders)"], ["HW video encoders", snapshot.media.hwEncoders?.length ? snapshot.media.hwEncoders.join(", ") : "Software (libx264)"], ["Plex bridge", snapshot.media.plexConfigured ? "Configured (read-only)" : "Not configured"], ["LAN auto-discovery", snapshot.lanDiscoveryActive ? "Active (UDP multicast)" : "Off (opt-in)"], ["Private messaging", snapshot.privateMessaging], ["Native clients", snapshot.nativeClients]].map(([label, value]) => <div key={label} className="rounded-2xl p-4 surface-card"><dt className="text-[11px] font-semibold uppercase tracking-wider text-ink-3">{label}</dt><dd className="mt-1.5 break-all font-mono text-sm font-semibold text-ink">{value}</dd></div>)}</dl>}
      {storage && <p className="rounded-2xl p-4 text-sm text-ink-2 surface-card">Origin storage: <strong className="text-ink">{formatBytes(storage.usage ?? 0)}</strong> used of an estimated <strong className="text-ink">{formatBytes(storage.quota ?? 0)}</strong> quota. This includes all application storage for this origin.</p>}
      <p className="text-xs text-ink-3">Self-hosting and recovery instructions are in docs/SELF_HOSTING.md and server/README.md. No credentials or absolute host paths are included in this diagnostic response.</p>
    </div>
  </Screen>;
}

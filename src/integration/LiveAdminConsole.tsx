import {StoragePanel} from './StoragePanel';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  Ban,
  CheckCircle2,
  Copy,
  DatabaseBackup,
  Download,
  Film,
  HardDrive,
  KeyRound,
  LogOut,
  RefreshCw,
  ScrollText,
  Settings,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Ticket,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
} from "lucide-react";
import { useSession } from "@/app/session";
import {
  liveAdminApi,
  type AdminAuditEvent,
  type AdminBackupFile,
  type AdminDeviceRecord,
  type AdminHlsJob,
  type AdminInvite,
  type AdminMediaConfig,
  type AdminSecuritySummary,
  type AdminSettings,
  type AdminUserRecord,
} from "./liveAdminApi";
import { Screen } from "@/layouts/Screen";
import { Avatar, Badge, Banner, Button, ListRow, SearchField, Section, SectionTitle, Sheet, TextField, cn, relTime } from "@/ui";

type TabId = "users" | "settings" | "media" | "audit";
type StatusFilter = "all" | "pending" | "active" | "disabled" | "admin";

type PendingAction =
  | { kind: "status"; user: AdminUserRecord; status: "active" | "disabled" }
  | { kind: "role"; user: AdminUserRecord; role: "user" | "admin" }
  | { kind: "revoke"; user: AdminUserRecord }
  | { kind: "reset-password"; user: AdminUserRecord }
  | { kind: "create-user" }
  | { kind: "revoke-device"; device: AdminDeviceRecord }
  | { kind: "clear-limits" }
  | { kind: "host-folder"; id:string; name:string; enabled:boolean }
  | { kind: "backup" };

function fmtBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function LiveAdminConsole() {
  const { user: self } = useSession();
  const [tab, setTab] = useState<TabId>("users");
  const [users, setUsers] = useState<AdminUserRecord[]>([]);
  const [settings, setSettings] = useState<AdminSettings | null>(null);
  const [invites, setInvites] = useState<AdminInvite[]>([]);
  const [events, setEvents] = useState<AdminAuditEvent[]>([]);
  const [hlsJobs, setHlsJobs] = useState<AdminHlsJob[]>([]);
  const [devices, setDevices] = useState<AdminDeviceRecord[]>([]);
  const [security, setSecurity] = useState<AdminSecuritySummary | null>(null);
  const [mediaConfig, setMediaConfig] = useState<AdminMediaConfig | null>(null);
  const [backups, setBackups] = useState<AdminBackupFile[]>([]);

  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<StatusFilter>("all");
  const [auditSeverity, setAuditSeverity] = useState("");
  const [auditUserId, setAuditUserId] = useState("");
  const [auditEvent, setAuditEvent] = useState("");
  const [loadedAt, setLoadedAt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [folderPath, setFolderPath] = useState("");
  const [powerPassword, setPowerPassword] = useState("");
  const [dupScan, setDupScan] = useState<{ totalReclaimable: number; groups: { hash: string; size: number; reclaimableBytes: number; items: { id: string; name: string; album: string; kind: string; size: number; path: string }[] }[] } | null>(null);
  const [dupBusy, setDupBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: "info" | "danger" | "warn"; text: string } | null>(null);

  const [pending, setPending] = useState<PendingAction | null>(null);
  const [reauth, setReauth] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [forceChange, setForceChange] = useState(true);
  const [createForm, setCreateForm] = useState({ username: "", displayName: "", password: "", role: "user" as "user" | "admin" });

  const [inviteLabel, setInviteLabel] = useState("Household invite");
  const [inviteMaxUses, setInviteMaxUses] = useState(1);
  const [inviteHours, setInviteHours] = useState(72);
  const [createdCode, setCreatedCode] = useState<string | null>(null);

  const fetchSnapshot = useCallback(async () => {
    const [u, s, i, a, h, d, sec, mc, bks] = await Promise.all([
      liveAdminApi.users(),
      liveAdminApi.settings(),
      liveAdminApi.invites(),
      liveAdminApi.audit({
        severity: auditSeverity || undefined,
        userId: auditUserId || undefined,
        event: auditEvent.trim() || undefined,
        limit: 150,
      }),
      liveAdminApi.hlsJobs(),
      liveAdminApi.devices(),
      liveAdminApi.security(),
      liveAdminApi.mediaConfig(),
      liveAdminApi.backups(),
    ]);
    return { u, s, i, a, h, d, sec, mc, bks };
  }, [auditSeverity, auditUserId, auditEvent]);

  const applySnapshot = useCallback((snap: Awaited<ReturnType<typeof fetchSnapshot>>) => {
    setUsers(snap.u);
    setSettings(snap.s);
    setInvites(snap.i);
    setEvents(snap.a);
    setHlsJobs(snap.h);
    setDevices(snap.d);
    setSecurity(snap.sec);
    setMediaConfig(snap.mc);
    setBackups(snap.bks);
    setLoadedAt(Date.now());
  }, []);

  const loadAll = useCallback(async () => {
    setBusy(true);
    try {
      applySnapshot(await fetchSnapshot());
    } catch (error) {
      setNotice({ tone: "danger", text: error instanceof Error ? error.message : "Failed to load admin data" });
    } finally {
      setBusy(false);
    }
  }, [fetchSnapshot, applySnapshot]);

  useEffect(() => {
    let active = true;
    void fetchSnapshot()
      .then(snap => { if (active) applySnapshot(snap); })
      .catch(error => { if (active) setNotice({ tone: "danger", text: error instanceof Error ? error.message : "Failed to load admin data" }); });
    return () => { active = false; };
  }, [fetchSnapshot, applySnapshot]);

  const counts = useMemo(() => ({
    all: users.length,
    pending: users.filter(u => u.status === "pending").length,
    active: users.filter(u => u.status === "active").length,
    disabled: users.filter(u => u.status === "disabled").length,
    admin: users.filter(u => u.role === "admin").length,
  }), [users]);

  const visibleUsers = useMemo(() => users.filter(u => {
    if (filter === "admin" && u.role !== "admin") return false;
    if (filter !== "all" && filter !== "admin" && u.status !== filter) return false;
    if (!q.trim()) return true;
    return `${u.username} ${u.displayName} LC-${u.lcCode}`.toLowerCase().includes(q.trim().toLowerCase());
  }), [users, filter, q]);

  const closeSheet = () => {
    setPending(null);
    setReauth("");
    setNewPassword("");
    setForceChange(true);
  };

  const runPending = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!pending || !reauth) return;
    setBusy(true);
    setNotice(null);
    try {
      if (pending.kind === "status") {
        await liveAdminApi.setUserStatus(pending.user.id, pending.status, reauth);
        setNotice({ tone: "info", text: `@${pending.user.username} is now ${pending.status === "active" ? "allowed (active)" : "blocked and signed out"}.` });
      } else if (pending.kind === "role") {
        await liveAdminApi.setUserRole(pending.user.id, pending.role, reauth);
        setNotice({ tone: "info", text: `@${pending.user.username} role updated to ${pending.role}.` });
      } else if (pending.kind === "revoke") {
        const res = await liveAdminApi.revokeSessions(pending.user.id, reauth);
        setNotice({ tone: "info", text: `Revoked ${res.revoked} active session(s) for @${pending.user.username}.` });
      } else if (pending.kind === "reset-password") {
        await liveAdminApi.resetPassword(pending.user.id, newPassword, reauth, forceChange);
        setNotice({ tone: "info", text: `Password reset for @${pending.user.username}${forceChange ? " (forced change on next sign-in)" : ""}. All sessions revoked.` });
      } else if (pending.kind === "create-user") {
        const created = await liveAdminApi.createUser({ ...createForm, reauthPassword: reauth });
        setCreateForm({ username: "", displayName: "", password: "", role: "user" });
        setNotice({ tone: "info", text: `Created @${created.username} (${created.role}).` });
      } else if (pending.kind === "revoke-device") {
        await liveAdminApi.revokeDevice(pending.device.id, reauth);
        setNotice({ tone: "info", text: `Revoked device "${pending.device.name}" (@${pending.device.username}).` });
      } else if (pending.kind === "clear-limits") {
        const res = await liveAdminApi.clearRateLimits(reauth);
        setNotice({ tone: "info", text: `Cleared ${res.cleared} rate-limit / IP lockout bucket(s).` });
      } else if (pending.kind === "host-folder") {
        await liveAdminApi.setHostFolder(pending.id,pending.enabled,reauth);
        setNotice({tone:"info",text:pending.name+(pending.enabled?" enabled.":" disabled.")});
      } else if (pending.kind === "backup") {
        const bk = await liveAdminApi.backup(reauth);
        setNotice({ tone: "info", text: bk.verified ? `Verified and saved ${bk.filename}` : `Saved ${bk.filename}. This server did not report verification.` });
      }
      closeSheet();
      await loadAll();
    } catch (error) {
      setNotice({ tone: "danger", text: error instanceof Error ? error.message : "Action failed" });
    } finally {
      setBusy(false);
    }
  };

  const saveSettings = async (patch: Partial<AdminSettings>) => {
    setBusy(true);
    try {
      const updated = await liveAdminApi.saveSettings(patch);
      setSettings(updated);
      setNotice({ tone: "info", text: "Server settings saved." });
    } catch (error) {
      setNotice({ tone: "danger", text: error instanceof Error ? error.message : "Could not save settings" });
    } finally {
      setBusy(false);
    }
  };

  const createInvite = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const created = await liveAdminApi.createInvite({ label: inviteLabel, maxUses: inviteMaxUses, expiresHours: inviteHours });
      setCreatedCode(created.code);
      setNotice({ tone: "info", text: "Invite code created. Copy it now — it won't be shown again." });
      await loadAll();
    } catch (error) {
      setNotice({ tone: "danger", text: error instanceof Error ? error.message : "Could not create invite" });
    } finally {
      setBusy(false);
    }
  };

  const cancelHls = async (sessionId: string) => {
    setBusy(true);
    try {
      await liveAdminApi.cancelHlsJob(sessionId);
      setNotice({ tone: "info", text: "HLS transcode job cancelled." });
      await loadAll();
    } catch (error) {
      setNotice({ tone: "danger", text: error instanceof Error ? error.message : "Could not cancel HLS job" });
    } finally {
      setBusy(false);
    }
  };

  const addMediaFolder = async () => {
    const trimmed = folderPath.trim();
    if (!trimmed) return;
    setBusy(true);
    try {
      const res = await fetch("/api/admin/media/add-folder", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: trimmed }),
      });
      const data = await res.json().catch(() => null) as { items?: number; error?: string } | null;
      if (!res.ok) throw new Error(data?.error || "Could not add folder");
      setFolderPath("");
      setNotice({ tone: "info", text: `Added folder and indexed ${data?.items ?? 0} item(s).` });
      await loadAll();
    } catch (err) {
      setNotice({ tone: "danger", text: err instanceof Error ? err.message : "Could not add folder" });
    } finally { setBusy(false); }
  };

  const rescanMedia = async () => {
    setBusy(true);
    try {
      const r = await liveAdminApi.rescanMedia();
      setNotice({ tone: "info", text: `Media rescanned: ${r.items} items across ${r.libraries} libraries.` });
      await loadAll();
    } catch (error) {
      setNotice({ tone: "danger", text: error instanceof Error ? error.message : "Rescan failed" });
    } finally {
      setBusy(false);
    }
  };

  const exportAuditJson = () => {
    const blob = new Blob([JSON.stringify(events, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `locat-audit-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const minLen = settings?.minPasswordLength ?? 8;
  const blockedRateBuckets = security ? Object.values(security.rateLimits).reduce((s, r) => s + r.blockedBuckets, 0) : 0;

  return (
    <Screen
      title="Administration"
      subtitle="Locat Server · Accounts, access, media jobs and backups"
      testId="admin-screen"
      actions={
        <div className="flex items-center gap-2">
          <Button size="sm" variant="ghost" icon={RefreshCw} onClick={() => void loadAll()} loading={busy}>Refresh</Button>
          <Button size="sm" variant="primary" icon={UserPlus} onClick={() => setPending({ kind: "create-user" })} data-testid="admin-create-user">Create user</Button>
        </div>
      }
    >
      <div className="mx-auto max-w-5xl space-y-5">
        {self&&<StoragePanel account={self.id}/>}
        {notice && <Banner tone={notice.tone} icon={notice.tone === "danger" ? Ban : CheckCircle2} title={notice.text} />}
        <Banner tone="info" icon={ShieldCheck} title="Privacy & step-up security">
          Sensitive actions require your administrator password again. Store database backups privately because they contain account data.
        </Banner>

        <div className="flex flex-wrap gap-2">
          {([
            ["users", "Users & Access", Users, counts.pending ? `${counts.pending} pending` : String(counts.all)],
            ["settings", "Policy & Invites", Settings, settings?.registrationMode ?? ""],
            ["media", "Media & Security", ShieldAlert, hlsJobs.length + (security?.failedLogins.total ?? 0) > 0 ? `${hlsJobs.length} HLS · ${security?.failedLogins.total ?? 0} warn` : ""],
            ["audit", "Backups & Audit", ScrollText, String(events.length)],
          ] as const).map(([id, label, Icon, badge]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={cn(
                "inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition-all",
                tab === id ? "bg-ember/15 text-ember ring-1 ring-ember/40" : "surface-card text-ink-2 hover:text-ink"
              )}
              data-testid={`admin-tab-${id}`}
            >
              <Icon className="size-4" />
              {label}
              {badge && <Badge tone={id === "users" && counts.pending > 0 ? "warn" : id === "media" && (security?.failedLogins.total ?? 0) > 0 ? "danger" : "neutral"}>{badge}</Badge>}
            </button>
          ))}
        </div>

        {tab === "users" && (
          <div className="space-y-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <SearchField value={q} onChange={setQ} placeholder="Search username, display name, or LC code" className="sm:max-w-sm" />
              <div className="flex flex-wrap gap-1.5">
                {([
                  ["all", `All (${counts.all})`],
                  ["pending", `Pending (${counts.pending})`],
                  ["active", `Active (${counts.active})`],
                  ["disabled", `Blocked (${counts.disabled})`],
                  ["admin", `Admins (${counts.admin})`],
                ] as const).map(([k, label]) => (
                  <button key={k} type="button" onClick={() => setFilter(k)} className={cn("rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors", filter === k ? "bg-s3 text-ink" : "text-ink-3 hover:text-ink")}>
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <Section title={`${visibleUsers.length} accounts`}>
              {visibleUsers.length === 0 ? (
                <div className="p-6 text-center text-sm text-ink-3">No accounts match this filter.</div>
              ) : visibleUsers.map(u => {
                const isSelf = u.id === self?.id;
                const createdStr = u.createdAt ? new Date(u.createdAt).toLocaleDateString() : "—";
                return (
                  <ListRow
                    key={u.id}
                    testId={`admin-user-${u.id}`}
                    title={
                      <span className="flex flex-wrap items-center gap-2">
                        <span>{u.displayName}</span>
                        <span className="font-mono text-xs font-normal text-ink-3">@{u.username}</span>
                        {u.role === "admin" && <Badge tone="info">Admin</Badge>}
                        {u.status === "pending" && <Badge tone="warn">Pending</Badge>}
                        {u.status === "disabled" && <Badge tone="danger">Blocked</Badge>}
                        {u.mustChangePassword && <Badge tone="warn">Reset req</Badge>}
                        {isSelf && <Badge>You</Badge>}
                      </span>
                    }
                    subtitle={`LC-${u.lcCode} · ${u.sessions} session(s) · ${u.devices} device(s) · Created ${createdStr} · ${u.lastLoginAt ? `Last login ${relTime(u.lastLoginAt)}` : "Never signed in"}`}
                    trailing={
                      <div className="flex flex-wrap items-center justify-end gap-1">
                        <Avatar name={u.displayName} size={28} className="mr-1 hidden sm:inline-grid" />
                        {u.status === "pending" && (
                          <Button size="sm" variant="primary" icon={UserCheck} onClick={() => setPending({ kind: "status", user: u, status: "active" })}>Allow</Button>
                        )}
                        <Button size="sm" variant="ghost" icon={KeyRound} title="Reset password" onClick={() => setPending({ kind: "reset-password", user: u })}>Reset</Button>
                        <Button size="sm" variant="ghost" icon={LogOut} disabledReason={u.sessions === 0 ? "No active sessions" : null} onClick={() => setPending({ kind: "revoke", user: u })}>Kick</Button>
                        <Button size="sm" variant="ghost" icon={Shield} onClick={() => setPending({ kind: "role", user: u, role: u.role === "admin" ? "user" : "admin" })}>
                          {u.role === "admin" ? "Demote" : "Make admin"}
                        </Button>
                        {u.status !== "pending" && (
                          <Button
                            size="sm"
                            variant={u.status === "disabled" ? "secondary" : "danger"}
                            icon={u.status === "disabled" ? UserCheck : Ban}
                            disabledReason={isSelf ? "Cannot disable your own admin account" : null}
                            onClick={() => setPending({ kind: "status", user: u, status: u.status === "disabled" ? "active" : "disabled" })}
                            data-testid={`admin-toggle-${u.id}`}
                          >
                            {u.status === "disabled" ? "Enable" : "Block"}
                          </Button>
                        )}
                      </div>
                    }
                  />
                );
              })}
            </Section>
          </div>
        )}

        {tab === "settings" && settings && (
          <div className="grid gap-6 lg:grid-cols-2">
            <section className="space-y-4">
              <SectionTitle>Server policy & feature toggles</SectionTitle>
              <div className="space-y-4 rounded-2xl p-5 surface-card">
                <TextField label="Server name" value={settings.serverName} onChange={e => setSettings({ ...settings, serverName: e.target.value })} />
                <label className="block text-sm font-semibold">
                  New account registration mode
                  <select className="premium-select mt-2 w-full" value={settings.registrationMode} onChange={e => setSettings({ ...settings, registrationMode: e.target.value as AdminSettings["registrationMode"] })}>
                    <option value="open">Open — anyone on LAN can sign up immediately</option>
                    <option value="approval">Approval required — waits in Pending queue</option>
                    <option value="invite">Invite-only — requires a valid invite code</option>
                    <option value="closed">Closed — no new public registrations</option>
                  </select>
                </label>
                <div className="grid grid-cols-3 gap-3">
                  <TextField label="Min pw (8–64)" type="number" min={8} max={64} value={String(settings.minPasswordLength)} onChange={e => setSettings({ ...settings, minPasswordLength: Math.max(8, Math.min(64, Number(e.target.value) || 8)) })} />
                  <TextField label="Session (hrs)" type="number" min={1} max={720} value={String(settings.sessionTimeoutHours)} onChange={e => setSettings({ ...settings, sessionTimeoutHours: Math.max(1, Math.min(720, Number(e.target.value) || 168)) })} />
                  <TextField label="Vault quota MB" type="number" min={10} max={102400} value={String(settings.vaultQuotaMb)} onChange={e => setSettings({ ...settings, vaultQuotaMb: Math.max(10, Math.min(102400, Number(e.target.value) || 512)) })} />
                </div>
                <TextField label="Announcement banner (shown on login & in-app)" placeholder="Optional notice, e.g. Restarting at 11 PM" value={settings.bannerMessage} onChange={e => setSettings({ ...settings, bannerMessage: e.target.value })} />
                <div className="space-y-2">
                  {([
                    ["maintenanceMode", "Maintenance mode", "Blocks non-admin logins until disabled"],
                    ["allowLocalMode", "Allow local device mode", "Show 'Use locally' on the sign-in screen"],
                    ["enableLanDiscovery", "LAN peer discovery API", "Allow querying discovered LAN peers"],
                    ["enableWol", "Wake-on-LAN API", "Allow sending magic packets to allowlisted PCs"],
                    ["enablePlexBridge", "Plex connector API", "Allow read-only Plex library bridge"],
                  ] as const).map(([key, title, desc]) => (
                    <label key={key} className="flex items-center justify-between gap-3 rounded-xl bg-s2/60 p-3 text-sm">
                      <span><span className="block font-semibold">{title}</span><span className="block text-xs text-ink-3">{desc}</span></span>
                      <input type="checkbox" checked={settings[key]} onChange={e => setSettings({ ...settings, [key]: e.target.checked })} className="size-5 accent-ember" />
                    </label>
                  ))}
                </div>
                <Button variant="primary" block loading={busy} onClick={() => void saveSettings(settings)}>Save server settings</Button>
              </div>
            </section>

            <section className="space-y-4">
              <SectionTitle>Invite codes</SectionTitle>
              <form onSubmit={e => void createInvite(e)} className="space-y-3 rounded-2xl p-5 surface-card">
                <TextField label="Label" value={inviteLabel} onChange={e => setInviteLabel(e.target.value)} />
                <div className="grid grid-cols-2 gap-3">
                  <TextField label="Max uses" type="number" min={1} max={100} value={String(inviteMaxUses)} onChange={e => setInviteMaxUses(Number(e.target.value) || 1)} />
                  <TextField label="Expires (hours)" type="number" min={1} max={720} value={String(inviteHours)} onChange={e => setInviteHours(Number(e.target.value) || 72)} />
                </div>
                <Button type="submit" variant="secondary" block icon={Ticket} loading={busy}>Generate invite code</Button>
                {createdCode && (
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-ember/40 bg-ember/10 p-3">
                    <code className="font-mono text-sm font-bold text-ember">{createdCode}</code>
                    <Button size="sm" variant="ghost" icon={Copy} onClick={() => void navigator.clipboard?.writeText(createdCode).catch(() => {})}>Copy</Button>
                  </div>
                )}
              </form>
              <Section title={`Active & recent invites (${invites.length})`}>
                {invites.length === 0 ? <div className="p-4 text-xs text-ink-3">No invite codes yet.</div> : invites.map(inv => {
                  const expired = loadedAt > 0 && inv.expiresAt <= loadedAt;
                  const exhausted = inv.uses >= inv.maxUses;
                  const inactive = inv.revokedAt !== null || expired || exhausted;
                  return (
                    <ListRow
                      key={inv.id}
                      icon={Ticket}
                      title={<span className="flex items-center gap-2">{inv.label}{inv.revokedAt ? <Badge tone="danger">Revoked</Badge> : expired ? <Badge>Expired</Badge> : exhausted ? <Badge>Used</Badge> : <Badge tone="ok">Active</Badge>}</span>}
                      subtitle={`ID ${inv.id} · ${inv.uses}/${inv.maxUses} used · expires ${new Date(inv.expiresAt).toLocaleString()}`}
                      trailing={!inactive ? <Button size="sm" variant="ghost" icon={Trash2} onClick={async () => { await liveAdminApi.revokeInvite(inv.id); await loadAll(); }}>Revoke</Button> : undefined}
                    />
                  );
                })}
              </Section>
            </section>
          </div>
        )}

        {tab === "media" && (
          <div className="space-y-6">
            <div className="grid gap-6 lg:grid-cols-2">
              <section className="space-y-3">
                <SectionTitle>Active HLS / transcode jobs ({hlsJobs.length})</SectionTitle>
                <Section>
                  {hlsJobs.length === 0 ? (
                    <div className="p-5 text-sm text-ink-3">No active HLS transcoding jobs right now.</div>
                  ) : hlsJobs.map(j => (
                    <ListRow
                      key={j.sessionId}
                      icon={Film}
                      title={<span className="flex items-center gap-2 font-mono text-xs">{j.mode} · {j.height ?? "auto"}p <Badge tone="info">@{j.username}</Badge></span>}
                      subtitle={`Session ${j.sessionId.slice(0, 8)} · ${fmtBytes(j.diskBytes)} temp · start ${j.startSeconds}s`}
                      trailing={<Button size="sm" variant="danger" onClick={() => void cancelHls(j.sessionId)}>Cancel</Button>}
                    />
                  ))}
                </Section>

                <SectionTitle>Media libraries & quota</SectionTitle>
                <div className="space-y-3 rounded-2xl p-4 surface-card">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-bold">{mediaConfig?.itemCount ?? 0} indexed item(s)</p>
                      <p className="text-xs text-ink-3">{mediaConfig?.rootCount ?? 0} host root(s) · Vault quota {mediaConfig?.vaultQuotaMb ?? settings?.vaultQuotaMb ?? 512} MB</p>
                    </div>
                    <Button size="sm" icon={RefreshCw} loading={busy} onClick={() => void rescanMedia()}>Rescan</Button>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <input
                      type="text"
                      value={folderPath}
                      onChange={e => setFolderPath(e.target.value)}
                      placeholder="Add folder or mapped SMB drive (e.g. Z:\ or \\server\Seagate)"
                      className="min-w-0 flex-1 rounded-xl bg-s2 px-3 py-2 text-xs text-ink outline-none hairline focus:shadow-[inset_0_0_0_1.5px_rgb(var(--ember))]"
                    />
                    <Button size="sm" variant="primary" loading={busy} disabled={!folderPath.trim()} onClick={() => void addMediaFolder()}>Add &amp; Scan</Button>
                  </div>
                  {mediaConfig?.note && <p className="text-2xs text-ink-3">{mediaConfig.note}</p>}
                  {mediaConfig?.hostFolders?.map(folder=><div key={folder.id} className="flex items-center justify-between gap-2 py-2">
                    <span className="min-w-0 truncate text-sm font-semibold">{folder.name}</span>
                    <Button size="sm" variant="secondary" onClick={()=>setPending({...folder,kind:"host-folder",enabled:!folder.enabled})}>{folder.enabled?"Disable folder":"Enable folder"}</Button>
                  </div>)}
                  {(mediaConfig?.libraries ?? []).map((lib, idx) => (
                    <div key={lib.id ?? idx} className="flex items-center justify-between rounded-xl bg-s2/60 px-3 py-2 text-xs">
                      <span className="flex items-center gap-2 font-semibold"><HardDrive className="size-3.5 text-ember" />{lib.name ?? `Library ${idx + 1}`}</span>
                      <Badge>{lib.kind ?? "media"}</Badge>
                    </div>
                  ))}
                  {((mediaConfig as { rootStats?: { path: string; name: string; available: boolean; freeBytes: number; totalBytes: number }[] } | null)?.rootStats ?? []).map((rs) => (
                    <div key={rs.path} className="flex items-center justify-between gap-2 rounded-xl bg-s2/60 px-3 py-2 text-xs">
                      <span className="min-w-0 truncate font-mono text-ink-2">{rs.path}</span>
                      <div className="flex shrink-0 items-center gap-2">
                        {rs.available && rs.totalBytes > 0 && <span className="text-[11px] text-ink-3">{fmtBytes(rs.freeBytes)} free / {fmtBytes(rs.totalBytes)}</span>}
                        <Badge tone={rs.available ? "ok" : "danger"}>{rs.available ? "Online" : "Offline"}</Badge>
                      </div>
                    </div>
                  ))}
                </div>

                <SectionTitle>Storage &amp; Duplicate Cleanup</SectionTitle>
                <div className="space-y-3 rounded-2xl p-4 surface-card">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-bold">Server Duplicate Scanner</p>
                      <p className="text-xs text-ink-3">
                        {dupScan ? `${dupScan.groups.length} duplicate group(s) · ${fmtBytes(dupScan.totalReclaimable)} reclaimable` : "Find exact duplicate videos, photos, and tracks across PC/SMB folders."}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={dupBusy}
                      onClick={() => {
                        setDupBusy(true);
                        void fetch("/api/media/duplicates", { credentials: "same-origin" })
                          .then(async r => { const d = await r.json().catch(() => null); if (!r.ok) throw new Error(d?.error || "Duplicate scan failed"); setDupScan(d); })
                          .catch(err => setNotice({ tone: "danger", text: err instanceof Error ? err.message : "Duplicate scan failed" }))
                          .finally(() => setDupBusy(false));
                      }}
                    >
                      Scan Duplicates
                    </Button>
                  </div>
                  {dupScan && dupScan.groups.length > 0 && (
                    <div className="max-h-64 space-y-2 overflow-y-auto pt-1">
                      {dupScan.groups.slice(0, 20).map(group => (
                        <div key={group.hash} className="space-y-1.5 rounded-xl bg-s2/60 p-2.5 text-xs">
                          <div className="flex items-center justify-between text-ink-3">
                            <span>{group.items.length} copies · {fmtBytes(group.size)} each</span>
                            <Badge tone="warn">Save {fmtBytes(group.reclaimableBytes)}</Badge>
                          </div>
                          {group.items.map((item, idx) => (
                            <div key={item.id} className="flex items-center justify-between gap-2">
                              <span className="min-w-0 truncate font-mono text-[11px] text-ink-2">{item.path}</span>
                              {idx > 0 && (
                                <Button
                                  size="sm"
                                  variant="danger"
                                  onClick={() => {
                                    void fetch("/api/media/duplicates/delete", {
                                      method: "POST",
                                      credentials: "same-origin",
                                      headers: { "Content-Type": "application/json" },
                                      body: JSON.stringify({ id: item.id }),
                                    })
                                      .then(async r => {
                                        if (!r.ok) throw new Error("Delete failed");
                                        setDupScan(old => old ? {
                                          ...old,
                                          totalReclaimable: Math.max(0, old.totalReclaimable - item.size),
                                          groups: old.groups.map(g => g.hash === group.hash ? { ...g, items: g.items.filter(x => x.id !== item.id) } : g).filter(g => g.items.length > 1),
                                        } : null);
                                        setNotice({ tone: "info", text: `Deleted duplicate ${item.name}` });
                                      })
                                      .catch(err => setNotice({ tone: "danger", text: err instanceof Error ? err.message : "Delete failed" }));
                                  }}
                                >
                                  Delete
                                </Button>
                              )}
                            </div>
                          ))}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <SectionTitle>Host Power &amp; Restart</SectionTitle>
                <div className="space-y-3 rounded-2xl p-4 surface-card">
                  <p className="text-xs text-ink-3">Sleep the host PC or restart the Locat Server process remotely. Requires your admin password.</p>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="password"
                      value={powerPassword}
                      onChange={e => setPowerPassword(e.target.value)}
                      placeholder="Admin password"
                      autoComplete="current-password"
                      className="min-w-0 flex-1 rounded-xl bg-s2 px-3 py-2 text-xs text-ink outline-none hairline focus:shadow-[inset_0_0_0_1.5px_rgb(var(--ember))]"
                    />
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={busy}
                      disabled={!powerPassword}
                      onClick={() => {
                        setBusy(true);
                        void fetch("/api/admin/power", {
                          method: "POST",
                          credentials: "same-origin",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ action: "sleep", reauthPassword: powerPassword }),
                        })
                          .then(async r => { const d = await r.json().catch(() => null); if (!r.ok) throw new Error(d?.error || "Sleep failed"); setPowerPassword(""); setNotice({ tone: "info", text: "Host PC sleep command sent." }); })
                          .catch(err => setNotice({ tone: "danger", text: err instanceof Error ? err.message : "Sleep failed" }))
                          .finally(() => setBusy(false));
                      }}
                    >
                      Sleep PC
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      loading={busy}
                      disabled={!powerPassword}
                      onClick={() => {
                        setBusy(true);
                        void fetch("/api/admin/power", {
                          method: "POST",
                          credentials: "same-origin",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ action: "restart-server", reauthPassword: powerPassword }),
                        })
                          .then(async r => { const d = await r.json().catch(() => null); if (!r.ok) throw new Error(d?.error || "Restart failed"); setPowerPassword(""); setNotice({ tone: "info", text: "Locat Server is restarting…" }); })
                          .catch(err => setNotice({ tone: "danger", text: err instanceof Error ? err.message : "Restart failed" }))
                          .finally(() => setBusy(false));
                      }}
                    >
                      Restart Server
                    </Button>
                  </div>
                </div>
              </section>

              <section className="space-y-3">
                <SectionTitle>Security alerts & rate-limit lockouts</SectionTitle>
                <div className="space-y-3 rounded-2xl p-4 surface-card">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-bold">{security?.failedLogins.total ?? 0} auth warnings (24h)</p>
                      <p className="text-xs text-ink-3">{blockedRateBuckets} currently rate-limited bucket(s)</p>
                    </div>
                    <Button size="sm" variant="secondary" icon={ShieldCheck} onClick={() => setPending({ kind: "clear-limits" })}>Clear lockouts</Button>
                  </div>
                  {(security?.failedLogins.byEvent ?? []).length > 0 && (
                    <div className="space-y-1.5 border-t border-line/60 pt-3">
                      {security!.failedLogins.byEvent.slice(0, 6).map((item, idx) => (
                        <div key={idx} className="flex items-center justify-between text-xs">
                          <span className="font-mono text-ink-2">{item.event} · {item.username ? `@${item.username}` : "unknown"}</span>
                          <Badge tone="warn">{item.count}×</Badge>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <SectionTitle>Paired Link devices ({devices.length})</SectionTitle>
                <Section>
                  {devices.length === 0 ? (
                    <div className="p-5 text-sm text-ink-3">No active Link devices paired yet.</div>
                  ) : devices.map(dev => (
                    <ListRow
                      key={dev.id}
                      icon={Smartphone}
                      title={<span className="flex items-center gap-2">{dev.name}<Badge>{dev.platform}</Badge></span>}
                      subtitle={`@${dev.username} · paired ${new Date(dev.createdAt).toLocaleDateString()}${dev.lastSeenAt ? ` · seen ${relTime(dev.lastSeenAt)}` : ""}`}
                      trailing={<Button size="sm" variant="danger" onClick={() => setPending({ kind: "revoke-device", device: dev })}>Revoke</Button>}
                    />
                  ))}
                </Section>
              </section>
            </div>
          </div>
        )}

        {tab === "audit" && (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3 rounded-2xl p-4 surface-card">
              <div>
                <p className="text-sm font-bold">SQLite database backups ({backups.length})</p>
                <p className="text-xs text-ink-3">Create consistent snapshots in server/data/backups and download them directly</p>
              </div>
              <Button size="sm" variant="primary" icon={DatabaseBackup} onClick={() => setPending({ kind: "backup" })}>Create backup</Button>
            </div>

            {backups.length > 0 && (
              <Section title="Saved backups">
                {backups.map(bk => (
                  <ListRow
                    key={bk.filename}
                    icon={DatabaseBackup}
                    title={<span className="font-mono text-xs">{bk.filename}</span>}
                    subtitle={`${fmtBytes(bk.sizeBytes)} · ${new Date(bk.createdAt).toLocaleString()}`}
                    trailing={<a href={liveAdminApi.backupDownloadUrl(bk.filename)} className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-s2 px-3 text-xs font-semibold text-ink hover:bg-s3"><Download className="size-3.5" />Download</a>}
                  />
                ))}
              </Section>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <select className="premium-select" value={auditSeverity} onChange={e => setAuditSeverity(e.target.value)}>
                <option value="">All severities</option>
                <option value="info">Info</option>
                <option value="warn">Warning</option>
                <option value="critical">Critical</option>
              </select>
              <select className="premium-select" value={auditUserId} onChange={e => setAuditUserId(e.target.value)}>
                <option value="">All users</option>
                {users.map(u => <option key={u.id} value={u.id}>@{u.username}</option>)}
              </select>
              <input
                type="text"
                value={auditEvent}
                onChange={e => setAuditEvent(e.target.value)}
                placeholder="Filter event prefix (e.g. login.)"
                className="h-10 rounded-xl bg-s2 px-3 text-xs text-ink placeholder:text-ink-3 hairline"
              />
              <div className="ml-auto flex items-center gap-2">
                <a href={liveAdminApi.auditCsvUrl({ severity: auditSeverity || undefined, userId: auditUserId || undefined, event: auditEvent.trim() || undefined, limit: 250 })} className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-s2 px-3 text-xs font-semibold text-ink hover:bg-s3"><Download className="size-3.5" />Export CSV</a>
                <Button size="sm" variant="ghost" icon={Download} onClick={exportAuditJson}>Export JSON</Button>
              </div>
            </div>

            <Section title={`Server audit log (${events.length} events · metadata only)`}>
              {events.length === 0 ? <div className="p-6 text-center text-sm text-ink-3">No audit events match these filters.</div> : events.map(ev => (
                <ListRow
                  key={ev.id}
                  icon={ScrollText}
                  title={<span className="flex items-center gap-2 font-mono text-xs">{ev.event}<Badge tone={ev.severity === "critical" ? "danger" : ev.severity === "warn" ? "warn" : "neutral"}>{ev.severity}</Badge></span>}
                  subtitle={`${ev.username ? `@${ev.username}` : "system"} · ${new Date(ev.createdAt).toLocaleString()}`}
                />
              ))}
            </Section>
          </div>
        )}
      </div>

      <Sheet
        open={!!pending}
        onClose={closeSheet}
        size="sm"
        testId="admin-confirm"
        title={
          pending?.kind === "create-user" ? "Create user account"
          : pending?.kind === "host-folder" ? (pending.enabled?"Enable ":"Disable ")+pending.name+"?"
          : pending?.kind === "backup" ? "Create database backup"
          : pending?.kind === "clear-limits" ? "Clear rate-limit lockouts?"
          : pending?.kind === "revoke-device" ? `Revoke "${pending.device.name}"?`
          : pending?.kind === "revoke" ? `Sign @${pending.user.username} out everywhere?`
          : pending?.kind === "reset-password" ? `Reset password for @${pending.user.username}`
          : pending?.kind === "role" ? `Change role for @${pending.user.username} to ${pending.role}?`
          : pending?.kind === "status" ? `${pending.status === "active" ? "Allow / enable" : "Block / disable"} @${pending.user.username}?`
          : "Confirm"
        }
        footer={
          <>
            <Button variant="ghost" onClick={closeSheet}>Cancel</Button>
            <Button
              variant={(pending?.kind === "status" && pending.status === "disabled") || pending?.kind === "revoke-device" ? "danger" : "primary"}
              loading={busy}
              disabledReason={
                !reauth ? "Enter your admin password"
                : pending?.kind === "reset-password" && newPassword.length < minLen ? `Minimum ${minLen} characters`
                : pending?.kind === "create-user" && (!createForm.username || !createForm.displayName || createForm.password.length < minLen) ? "Fill in all new-user fields"
                : null
              }
              onClick={() => void runPending()}
              data-testid="admin-confirm-submit"
            >
              Confirm
            </Button>
          </>
        }
      >
        <form onSubmit={e => void runPending(e)} className="space-y-4">
          {pending?.kind === "create-user" && (
            <>
              <TextField label="Username" value={createForm.username} onChange={e => setCreateForm({ ...createForm, username: e.target.value.toLowerCase() })} autoCapitalize="off" autoCorrect="off" spellCheck={false} />
              <TextField label="Display name" value={createForm.displayName} onChange={e => setCreateForm({ ...createForm, displayName: e.target.value })} />
              <TextField label={`Password (min ${minLen})`} reveal value={createForm.password} onChange={e => setCreateForm({ ...createForm, password: e.target.value })} autoComplete="new-password" />
              <label className="block text-sm font-semibold">
                Role
                <select className="premium-select mt-2 w-full" value={createForm.role} onChange={e => setCreateForm({ ...createForm, role: e.target.value as "user" | "admin" })}>
                  <option value="user">Standard user</option>
                  <option value="admin">Administrator</option>
                </select>
              </label>
            </>
          )}
          {pending?.kind === "reset-password" && (
            <>
              <TextField label={`New password (min ${minLen})`} reveal value={newPassword} onChange={e => setNewPassword(e.target.value)} autoComplete="new-password" />
              <label className="flex items-center gap-2.5 text-sm text-ink-2">
                <input type="checkbox" checked={forceChange} onChange={e => setForceChange(e.target.checked)} className="size-4 accent-ember" />
                Require password change on next sign-in
              </label>
            </>
          )}
          <TextField label="Your admin password (required)" reveal value={reauth} onChange={e => setReauth(e.target.value)} autoComplete="current-password" />
        </form>
      </Sheet>
    </Screen>
  );
}

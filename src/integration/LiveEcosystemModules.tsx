import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Bot, CalendarDays, CheckCircle2, Copy, Link2, Plus, Puzzle, Search, Share2, Trash2, Users } from "lucide-react";
import { Screen } from "@/layouts/Screen";
import { Badge, Banner, Button, ListRow, Section, SectionTitle, TextField } from "@/ui";

async function ecoApi<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    credentials: "same-origin",
    cache: "no-store",
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  const data = await res.json().catch(() => null) as (Record<string, unknown> | null);
  if (!res.ok) throw new Error(typeof data?.error === "string" ? data.error : `Request failed (${res.status})`);
  return data as T;
}

/* ── Calendar (M7) ─────────────────────────────────────────────────────── */
type CalEvent = { id: string; title: string; description: string; startsAt: number; category: string; completed: boolean };
export function LiveCalendar() {
  const [events, setEvents] = useState<CalEvent[]>([]);
  const [title, setTitle] = useState("");
  const [when, setWhen] = useState("");
  const [category, setCategory] = useState("reminder");
  const [error, setError] = useState("");
  const load = useCallback(() => ecoApi<{ events: CalEvent[] }>("/api/calendar").then(r => setEvents(r.events)).catch(e => setError(e.message)), []);
  useEffect(() => { let active = true; void ecoApi<{ events: CalEvent[] }>("/api/calendar").then(r => { if (active) setEvents(r.events); }).catch(e => { if (active) setError(e.message); }); return () => { active = false; }; }, []);
  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !when) return;
    setError("");
    try {
      await ecoApi("/api/calendar", { method: "POST", body: JSON.stringify({ title: title.trim(), startsAt: new Date(when).getTime(), category }) });
      setTitle(""); setWhen(""); await load();
    } catch (err) { setError(err instanceof Error ? err.message : "Could not save event"); }
  };
  return (
    <Screen title="Calendar" subtitle="Private events and reminders stored locally in SQLite" testId="calendar-screen">
      <div className="mx-auto max-w-4xl space-y-5">
        {error && <Banner tone="danger" title={error} />}
        <form onSubmit={e => void add(e)} className="grid gap-3 rounded-2xl p-5 surface-card sm:grid-cols-[1fr_200px_140px_auto] sm:items-end">
          <TextField label="Event or reminder" value={title} onChange={e => setTitle(e.target.value)} placeholder="Back up server, movie night…" />
          <TextField label="Date & time" type="datetime-local" value={when} onChange={e => setWhen(e.target.value)} />
          <label className="block text-xs font-semibold">Category
            <select className="premium-select mt-1.5 w-full" value={category} onChange={e => setCategory(e.target.value)}>
              <option value="reminder">Reminder</option><option value="personal">Personal</option><option value="media">Media</option><option value="server">Server</option>
            </select>
          </label>
          <Button type="submit" variant="primary" icon={Plus} disabledReason={!title.trim() || !when ? "Fill title and date" : null}>Add</Button>
        </form>
        <Section title={`${events.length} event(s)`}>
          {!events.length ? <div className="p-6 text-center text-sm text-ink-3">No events yet.</div> : events.map(ev => (
            <ListRow
              key={ev.id}
              icon={CalendarDays}
              title={<span className={ev.completed ? "line-through text-ink-3" : ""}>{ev.title}</span>}
              subtitle={`${new Date(ev.startsAt).toLocaleString()} · ${ev.category}`}
              trailing={
                <div className="flex items-center gap-1">
                  <Button size="sm" variant="ghost" icon={CheckCircle2} onClick={async () => { await ecoApi(`/api/calendar/${ev.id}`, { method: "PATCH", body: JSON.stringify({ completed: !ev.completed }) }); await load(); }}>{ev.completed ? "Undo" : "Done"}</Button>
                  <Button size="sm" variant="ghost" icon={Trash2} onClick={async () => { await ecoApi(`/api/calendar/${ev.id}`, { method: "DELETE" }); await load(); }} aria-label="Delete" />
                </div>
              }
            />
          ))}
        </Section>
      </div>
    </Screen>
  );
}

/* ── Workspace (M9) ────────────────────────────────────────────────────── */
type WsItem = { id: string; kind: "task" | "note"; title: string; body: string; status: "todo" | "doing" | "done" };
export function LiveWorkspace() {
  const [items, setItems] = useState<WsItem[]>([]);
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<"task" | "note">("task");
  const [bodyText, setBodyText] = useState("");
  const load = useCallback(() => ecoApi<{ items: WsItem[] }>("/api/workspace").then(r => setItems(r.items)).catch(() => {}), []);
  useEffect(() => { let active = true; void ecoApi<{ items: WsItem[] }>("/api/workspace").then(r => { if (active) setItems(r.items); }).catch(() => {}); return () => { active = false; }; }, []);
  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    await ecoApi("/api/workspace", { method: "POST", body: JSON.stringify({ title: title.trim(), kind, body: bodyText, status: "todo" }) });
    setTitle(""); setBodyText(""); await load();
  };
  const cols: { id: WsItem["status"]; label: string }[] = [{ id: "todo", label: "To do" }, { id: "doing", label: "In progress" }, { id: "done", label: "Done" }];
  return (
    <Screen title="Workspace" subtitle="Private tasks, Kanban board, and quick notes" testId="workspace-screen">
      <div className="mx-auto max-w-6xl space-y-6">
        <form onSubmit={e => void add(e)} className="grid gap-3 rounded-2xl p-5 surface-card sm:grid-cols-[1fr_1fr_120px_auto] sm:items-end">
          <TextField label="Title" value={title} onChange={e => setTitle(e.target.value)} placeholder="New task or note…" />
          <TextField label="Details (optional)" value={bodyText} onChange={e => setBodyText(e.target.value)} />
          <label className="block text-xs font-semibold">Type
            <select className="premium-select mt-1.5 w-full" value={kind} onChange={e => setKind(e.target.value as "task" | "note")}>
              <option value="task">Task</option><option value="note">Note</option>
            </select>
          </label>
          <Button type="submit" variant="primary" icon={Plus}>Add</Button>
        </form>
        <div className="grid gap-4 md:grid-cols-3">
          {cols.map(col => (
            <div key={col.id} className="space-y-2.5 rounded-2xl p-4 surface-card">
              <SectionTitle>{col.label} ({items.filter(i => i.kind === "task" && i.status === col.id).length})</SectionTitle>
              {items.filter(i => i.kind === "task" && i.status === col.id).map(item => (
                <div key={item.id} className="space-y-2 rounded-xl bg-s2/70 p-3">
                  <p className="text-sm font-semibold">{item.title}</p>
                  {item.body && <p className="text-xs text-ink-3">{item.body}</p>}
                  <div className="flex flex-wrap gap-1">
                    {cols.filter(c => c.id !== col.id).map(next => (
                      <Button key={next.id} size="sm" variant="ghost" onClick={async () => { await ecoApi(`/api/workspace/${item.id}`, { method: "PATCH", body: JSON.stringify({ status: next.id }) }); await load(); }}>→ {next.label}</Button>
                    ))}
                    <Button size="sm" variant="ghost" icon={Trash2} onClick={async () => { await ecoApi(`/api/workspace/${item.id}`, { method: "DELETE" }); await load(); }} aria-label="Delete" />
                  </div>
                </div>
              ))}
            </div>
          ))}
        </div>
        <Section title={`Notes (${items.filter(i => i.kind === "note").length})`}>
          {items.filter(i => i.kind === "note").map(n => (
            <ListRow key={n.id} icon={Users} title={n.title} subtitle={n.body || "Empty note"} trailing={<Button size="sm" variant="ghost" icon={Trash2} onClick={async () => { await ecoApi(`/api/workspace/${n.id}`, { method: "DELETE" }); await load(); }} />} />
          ))}
        </Section>
      </div>
    </Screen>
  );
}

/* ── Automate / Outgoing Webhooks (M7) ─────────────────────────────────── */
type WebhookRow = { id: string; label: string; url: string; events: string[]; lastStatus: string | null };
export function LiveAutomate() {
  const [hooks, setHooks] = useState<WebhookRow[]>([]);
  const [label, setLabel] = useState("");
  const [url, setUrl] = useState("");
  const [events, setEvents] = useState<string[]>(["media.added", "clip.created"]);
  const [secretOnce, setSecretOnce] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const load = useCallback(() => ecoApi<{ webhooks: WebhookRow[] }>("/api/automate/webhooks").then(r => setHooks(r.webhooks)).catch(() => {}), []);
  useEffect(() => { let active = true; void ecoApi<{ webhooks: WebhookRow[] }>("/api/automate/webhooks").then(r => { if (active) setHooks(r.webhooks); }).catch(() => {}); return () => { active = false; }; }, []);
  const add = async (e: FormEvent) => {
    e.preventDefault(); setError(""); setNotice("");
    try {
      const r = await ecoApi<{ secret: string }>("/api/automate/webhooks", { method: "POST", body: JSON.stringify({ label, url, events }) });
      setSecretOnce(r.secret); setLabel(""); setUrl(""); await load();
    } catch (err) { setError(err instanceof Error ? err.message : "Could not add webhook"); }
  };
  return (
    <Screen title="Automate" subtitle="HMAC-signed outgoing webhooks for media, clips, shares, and reminders" testId="automate-screen">
      <div className="mx-auto max-w-4xl space-y-5">
        {error && <Banner tone="danger" title={error} />}
        {notice && <Banner tone="info" title={notice} />}
        {secretOnce && <Banner tone="warn" title="Webhook signing secret (shown once)"><code className="font-mono text-xs break-all">{secretOnce}</code></Banner>}
        <Banner tone="info" icon={Bot} title="Discord & Slack webhooks work automatically">
          For Discord: open <strong>Server Settings → Integrations → Webhooks → New Webhook → Copy Webhook URL</strong>, paste it below, click <strong>Add webhook</strong>, then hit <strong>Test</strong>. Locat auto-formats Discord &amp; Slack payloads (other URLs receive HMAC-SHA256 signed JSON).
        </Banner>
        <form onSubmit={e => void add(e)} className="space-y-3 rounded-2xl p-5 surface-card">
          <div className="grid gap-3 sm:grid-cols-2">
            <TextField label="Label" value={label} onChange={e => setLabel(e.target.value)} placeholder="Home Assistant / Discord bridge" />
            <TextField label="Target URL (HTTP/HTTPS)" value={url} onChange={e => setUrl(e.target.value)} placeholder="https://example.com/webhook" />
          </div>
          <div className="flex flex-wrap gap-3 text-xs">
            {["media.added", "clip.created", "share.created", "calendar.reminder", "login.failed"].map(ev => (
              <label key={ev} className="flex items-center gap-1.5"><input type="checkbox" checked={events.includes(ev)} onChange={e => setEvents(old => e.target.checked ? [...old, ev] : old.filter(x => x !== ev))} className="accent-ember" />{ev}</label>
            ))}
          </div>
          <Button type="submit" variant="primary" icon={Plus}>Add webhook</Button>
        </form>
        <Section title={`${hooks.length} webhook(s)`}>
          {!hooks.length ? <div className="p-6 text-center text-sm text-ink-3">No webhooks configured yet.</div> : hooks.map(h => (
            <ListRow
              key={h.id}
              icon={Bot}
              title={<span className="flex items-center gap-2">{h.label}{h.lastStatus && <Badge tone={h.lastStatus.startsWith("OK") ? "ok" : "warn"}>{h.lastStatus}</Badge>}</span>}
              subtitle={`${h.url} · ${h.events.join(", ")}`}
              trailing={
                <div className="flex gap-1">
                  <Button size="sm" variant="secondary" onClick={async () => { const r = await ecoApi<{ ok: boolean; status: number }>(`/api/automate/webhooks/${h.id}/test`, { method: "POST", body: "{}" }); setNotice(r.ok ? `Test ping succeeded (${r.status})` : `Test ping failed (${r.status})`); await load(); }}>Test</Button>
                  <Button size="sm" variant="ghost" icon={Trash2} onClick={async () => { await ecoApi(`/api/automate/webhooks/${h.id}`, { method: "DELETE" }); await load(); }} />
                </div>
              }
            />
          ))}
        </Section>
      </div>
    </Screen>
  );
}

/* ── Share / Expiring Media Links (M8) ─────────────────────────────────── */
type ShareLinkRow = { id: string; label: string; maxDownloads: number; downloads: number; expiresAt: number; revokedAt: number | null };
type ServerMedia = { id: string; name: string; kind: string };
export function LiveShareHub() {
  const [links, setLinks] = useState<ShareLinkRow[]>([]);
  const [media, setMedia] = useState<ServerMedia[]>([]);
  const [mediaFilter, setMediaFilter] = useState("");
  const [kindFilter, setKindFilter] = useState("all");
  const [mediaId, setMediaId] = useState(() => {
    try { return new URLSearchParams(window.location.search).get("media") || ""; } catch { return ""; }
  });
  const [hours, setHours] = useState(24);
  const [maxDl, setMaxDl] = useState(5);
  const [createdUrl, setCreatedUrl] = useState("");
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    const [l, m] = await Promise.all([
      ecoApi<{ links: ShareLinkRow[] }>("/api/share/links"),
      ecoApi<{ items: ServerMedia[] }>("/api/media").catch(() => ({ items: [] })),
    ]);
    setLinks(l.links); setMedia(m.items ?? []);
  }, []);
  useEffect(() => {
    let active = true;
    void Promise.all([
      ecoApi<{ links: ShareLinkRow[] }>("/api/share/links"),
      ecoApi<{ items: ServerMedia[] }>("/api/media").catch(() => ({ items: [] })),
    ]).then(([l, m]) => { if (active) { setLinks(l.links); setMedia(m.items ?? []); } }).catch(() => {});
    return () => { active = false; };
  }, []);
  const create = async (e: FormEvent) => {
    e.preventDefault(); setError("");
    try {
      const r = await ecoApi<{ url: string }>("/api/share/links", { method: "POST", body: JSON.stringify({ mediaId, expiresHours: hours, maxDownloads: maxDl }) });
      setCreatedUrl(r.url); await load();
    } catch (err) { setError(err instanceof Error ? err.message : "Could not create link"); }
  };
  return (
    <Screen title="Share" subtitle="Expiring LAN/Tailscale download links with download limits" testId="share-screen">
      <div className="mx-auto max-w-4xl space-y-5">
        {error && <Banner tone="danger" title={error} />}
        {createdUrl && (
          <div className="flex items-center justify-between gap-2 rounded-2xl border border-ember/40 bg-ember/10 p-4">
            <code className="truncate font-mono text-xs text-ember">{createdUrl}</code>
            <Button size="sm" variant="primary" icon={Copy} onClick={() => void navigator.clipboard?.writeText(createdUrl).catch(() => {})}>Copy link</Button>
          </div>
        )}
        <form onSubmit={e => void create(e)} className="space-y-3 rounded-2xl p-5 surface-card">
          <div className="grid gap-3 sm:grid-cols-[1fr_140px]">
            <TextField label="Search files" value={mediaFilter} onChange={e => setMediaFilter(e.target.value)} placeholder="Filter by movie, song, or filename…" />
            <label className="block text-xs font-semibold">Type
              <select className="premium-select mt-1.5 w-full" value={kindFilter} onChange={e => setKindFilter(e.target.value)}>
                <option value="all">All types</option>
                <option value="video">Videos</option>
                <option value="audio">Music</option>
                <option value="photo">Photos</option>
              </select>
            </label>
          </div>
          <div className="grid gap-3 sm:grid-cols-[1fr_110px_110px_auto] sm:items-end">
            <label className="block text-xs font-semibold">Library item
              <select className="premium-select mt-1.5 w-full" value={mediaId} onChange={e => setMediaId(e.target.value)}>
                <option value="">Select a media file…</option>
                {media.filter(item => (kindFilter === "all" || item.kind === kindFilter) && (!mediaFilter.trim() || item.name.toLowerCase().includes(mediaFilter.trim().toLowerCase()))).slice(0, 200).map(item => <option key={item.id} value={item.id}>{item.name} ({item.kind})</option>)}
              </select>
            </label>
            <TextField label="Hours" type="number" min={1} max={720} value={String(hours)} onChange={e => setHours(Number(e.target.value) || 24)} />
            <TextField label="Max uses" type="number" min={1} max={100} value={String(maxDl)} onChange={e => setMaxDl(Number(e.target.value) || 5)} />
            <Button type="submit" variant="primary" icon={Link2} disabledReason={!mediaId ? "Pick a file first" : null}>Create link</Button>
          </div>
        </form>
        <Section title={`${links.length} share link(s)`}>
          {!links.length ? <div className="p-6 text-center text-sm text-ink-3">No share links yet.</div> : links.map(l => (
            <ListRow
              key={l.id}
              icon={Share2}
              title={<span className="flex items-center gap-2">{l.label}{l.revokedAt ? <Badge tone="danger">Revoked</Badge> : l.downloads >= l.maxDownloads ? <Badge>Exhausted</Badge> : <Badge tone="ok">Active</Badge>}</span>}
              subtitle={`${l.downloads}/${l.maxDownloads} downloads · expires ${new Date(l.expiresAt).toLocaleString()}`}
              trailing={!l.revokedAt ? <Button size="sm" variant="ghost" icon={Trash2} onClick={async () => { await ecoApi(`/api/share/links/${l.id}`, { method: "DELETE" }); await load(); }}>Revoke</Button> : undefined}
            />
          ))}
        </Section>
      </div>
    </Screen>
  );
}

/* ── Extensions & Metadata Plugins (M10) ───────────────────────────────── */
type PluginRow = { id: string; name: string; status: string; description: string };
type TmdbHit = { id: number; type: string; title: string; year: string; overview: string; rating: number | null; posterUrl: string | null };
export function LiveExtensions() {
  const [plugins, setPlugins] = useState<PluginRow[]>([]);
  const [query, setQuery] = useState(() => {
    try { return new URLSearchParams(window.location.search).get("q") || ""; } catch { return ""; }
  });
  const [results, setResults] = useState<TmdbHit[]>([]);
  const [tmdbMsg, setTmdbMsg] = useState("");
  useEffect(() => { void ecoApi<{ plugins: PluginRow[] }>("/api/extensions/status").then(r => setPlugins(r.plugins)).catch(() => {}); }, []);
  const lookup = async (e: FormEvent) => {
    e.preventDefault(); setTmdbMsg(""); setResults([]);
    try {
      const r = await ecoApi<{ results: TmdbHit[] }>(`/api/extensions/tmdb/search?q=${encodeURIComponent(query)}`);
      setResults(r.results);
    } catch (err) { setTmdbMsg(err instanceof Error ? err.message : "Lookup unavailable"); }
  };
  return (
    <Screen title="Extensions" subtitle="Metadata plugins, subtitle providers, APO exporters, and webhooks" testId="extensions-screen">
      <div className="mx-auto max-w-5xl space-y-6">
        <Section title={`Installed capabilities (${plugins.length})`}>
          {plugins.map(p => (
            <ListRow key={p.id} icon={Puzzle} title={p.name} subtitle={p.description} trailing={<Badge tone={p.status === "active" ? "ok" : "warn"}>{p.status === "active" ? "Active" : "Needs key"}</Badge>} />
          ))}
        </Section>
        <section className="space-y-3 rounded-2xl p-5 surface-card">
          <SectionTitle>TMDB Metadata &amp; Poster Lookup</SectionTitle>
          <form onSubmit={e => void lookup(e)} className="flex flex-wrap gap-2">
            <TextField label="Search movie or series" value={query} onChange={e => setQuery(e.target.value)} placeholder="Fast & Furious 2009" className="flex-1" />
            <div className="self-end"><Button type="submit" variant="primary" icon={Search}>Search</Button></div>
          </form>
          {tmdbMsg && <Banner tone="warn" title={tmdbMsg} />}
          {results.length > 0 && (
            <div className="grid gap-3 sm:grid-cols-2">
              {results.map(r => (
                <div key={r.id} className="flex gap-3 rounded-xl bg-s2/70 p-3">
                  {r.posterUrl && <img src={r.posterUrl} alt={r.title} className="h-24 w-16 shrink-0 rounded-lg object-cover" />}
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold">{r.title} {r.year && <span className="text-ink-3">({r.year})</span>}</p>
                    <p className="text-xs text-ember">{r.type}{r.rating !== null ? ` · ★ ${r.rating}` : ""}</p>
                    <p className="mt-1 line-clamp-3 text-xs text-ink-3">{r.overview}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </Screen>
  );
}

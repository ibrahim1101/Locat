import {TransferInbox} from "./TransferInbox";
import { useSession } from "../app/session";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router";
import { ArrowLeft, CheckCircle2, Copy, Download, File, Folder, FolderPlus, RefreshCw, Share2, Trash2, Upload } from "lucide-react";
import { Screen } from "@/layouts/Screen";
import { Badge, Banner, Button, InfoTip, TextField, cn, formatBytes } from "@/ui";

type FileEntry = { name: string; path: string; kind: "file" | "folder"; size: number; modifiedAt: number };

export function LiveFilesHub() {
  const {user}=useSession();
  const [params, setParams] = useSearchParams();
  const currentPath = params.get("path") || "";
  const droppedName = params.get("dropped") || "";

  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [sort, setSort] = useState<"name" | "size" | "recent">("name");
  const [fileFilter, setFileFilter] = useState<"all" | "docs" | "media">("all");
  const [view, setView] = useState<"list" | "grid">("list");
  const [folderName, setFolderName] = useState("");
  const [uploading, setUploading] = useState<{ name: string; pct: number; sent: number; total: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [clipDraft, setClipDraft] = useState("");
  const [clips, setClips] = useState<{ id: string; text: string; createdAt: number }[]>([]);
  useEffect(() => {
    if (!user) return;
    void fetch("/api/clipboard", { credentials: "same-origin", cache: "no-store" })
      .then(r => r.ok ? r.json() : null)
      .then((d: { clips?: { id: string; text: string; createdAt: number }[] } | null) => { if (d?.clips) setClips(d.clips); })
      .catch(() => {});
  }, [user]);
  const sendClip = async (e: FormEvent) => {
    e.preventDefault();
    if (!clipDraft.trim()) return;
    try {
      const res = await fetch("/api/clipboard", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: clipDraft.trim() }) });
      const d = await res.json().catch(() => null) as { clips?: { id: string; text: string; createdAt: number }[]; error?: string } | null;
      if (!res.ok) throw new Error(d?.error || "Could not send text");
      setClips(d?.clips ?? []);
      setClipDraft("");
      setNotice("Text sent to your other devices.");
    } catch (err) { setError(err instanceof Error ? err.message : "Could not send text"); }
  };

  const load = useCallback(async (path: string) => {
    setBusy(true); setError("");
    try {
      const res = await fetch(`/api/files?path=${encodeURIComponent(path)}`, { credentials: "same-origin", cache: "no-store" });
      const data = await res.json().catch(() => null) as { entries?: FileEntry[]; error?: string } | null;
      if (!res.ok) throw new Error(data?.error || "Could not load files");
      setEntries(data?.entries ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load files");
    } finally { setBusy(false); }
  }, []);

  useEffect(() => {
    let active = true;
    void fetch(`/api/files?path=${encodeURIComponent(currentPath)}`, { credentials: "same-origin", cache: "no-store" })
      .then(r => r.json())
      .then((data: { entries?: FileEntry[] }) => { if (active) setEntries(data?.entries ?? []); })
      .catch(() => {});
    return () => { active = false; };
  }, [currentPath]);

  const filteredEntries = entries.filter(e => {
    if (e.kind === "folder" || fileFilter === "all") return true;
    const ext = e.name.split(".").pop()?.toLowerCase() ?? "";
    const isDoc = ["pdf", "doc", "docx", "txt", "md", "csv", "xlsx", "pptx", "zip", "rar", "7z"].includes(ext);
    const isMedia = ["mp4", "mkv", "mov", "webm", "mp3", "flac", "wav", "ogg", "jpg", "jpeg", "png", "webp", "gif"].includes(ext);
    return fileFilter === "docs" ? isDoc : isMedia;
  });
  const sorted = [...filteredEntries].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "folder" ? -1 : 1;
    if (sort === "size") return b.size - a.size;
    if (sort === "recent") return b.modifiedAt - a.modifiedAt;
    return a.name.localeCompare(b.name);
  });

  const openFolder = (rel: string) => {
    setParams(prev => {
      const next = new URLSearchParams(prev);
      if (rel) next.set("path", rel); else next.delete("path");
      next.delete("dropped");
      return next;
    });
  };

  const parentPath = currentPath.includes("/") ? currentPath.slice(0, currentPath.lastIndexOf("/")) : "";

  const uploadFile = async (file: File) => {
    setError(""); setNotice("");
    try {
      const initRes = await fetch("/api/files/upload/init", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ folder: currentPath, name: file.name, size: file.size }),
      });
      const initData = await initRes.json().catch(() => null) as { uploadId?: string; chunkSize?: number; error?: string } | null;
      if (!initRes.ok || !initData?.uploadId) throw new Error(initData?.error || "Upload init failed");

      const chunkSize = initData.chunkSize ?? 8 * 1024 * 1024;
      let offset = 0;
      setUploading({ name: file.name, pct: 0, sent: 0, total: file.size });
      while (offset < file.size || file.size === 0) {
        const slice = file.slice(offset, offset + chunkSize);
        const putRes = await fetch(`/api/files/upload/${initData.uploadId}?offset=${offset}`, {
          method: "PUT",
          credentials: "same-origin",
          headers: { "Content-Type": "application/octet-stream" },
          body: slice,
        });
        if (!putRes.ok) throw new Error("Chunk upload interrupted — try again");
        offset += slice.size;
        const pct = file.size > 0 ? Math.min(100, Math.round((offset / file.size) * 100)) : 100;
        setUploading({ name: file.name, pct, sent: offset, total: file.size });
        if (file.size === 0) break;
      }

      const doneRes = await fetch(`/api/files/upload/${initData.uploadId}/complete`, { method: "POST", credentials: "same-origin", body: "{}" });
      if (!doneRes.ok) throw new Error("Could not finalize upload");
      setNotice(`Uploaded "${file.name}" (${formatBytes(file.size)}) — available in Files & Drop to accounts on this Locat server.`);
      await load(currentPath);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploading(null);
    }
  };

  const makeFolder = async (e: FormEvent) => {
    e.preventDefault();
    if (!folderName.trim()) return;
    setError("");
    const res = await fetch("/api/files/mkdir", {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ parent: currentPath, name: folderName.trim() }),
    });
    if (res.ok) { setFolderName(""); await load(currentPath); }
    else { const j = await res.json().catch(() => null) as { error?: string } | null; setError(j?.error || "Could not create folder"); }
  };

  const removeEntry = async (entry: FileEntry) => {
    const res = await fetch(`/api/files?path=${encodeURIComponent(entry.path)}`, { method: "DELETE", credentials: "same-origin" });
    if (res.ok) { setNotice(`Deleted "${entry.name}".`); await load(currentPath); }
  };

  const copyLanLink = async (entry: FileEntry) => {
    const link = `${window.location.origin}/api/files/download?path=${encodeURIComponent(entry.path)}`;
    try {
      if(navigator.share){
        await navigator.share({title:entry.name,url:link});
        return;
      }
      if(!navigator.clipboard)throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(link);
      setNotice('Download link copied. Open it while signed in to the same server.');
    } catch(error){
      if(error instanceof DOMException&&error.name==='AbortError')return;
      setError('Could not share the link. Open Files & Drop on the other device to download the file.');
    }
  };

  return (
    <Screen
      title="Files & Drop"
      subtitle="Transfer files between PC, Raspberry Pi, phone, and tablet — zero SSH"
      testId="files-screen"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="ghost" icon={RefreshCw} loading={busy} onClick={() => void load(currentPath)}>Refresh</Button>
          <label className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-xl px-4 text-[13px] font-semibold text-ember-ink ember-surface shadow-ember hover:brightness-110">
            <Upload className="size-4" />
            <span>Upload files</span>
            <input
              type="file"
              multiple
              className="sr-only"
              onChange={async e => {
                const list = e.target.files ? Array.from(e.target.files) : [];
                e.target.value = "";
                for (const f of list) await uploadFile(f);
              }}
            />
          </label>
        </div>
      }
    >
      <div className="mx-auto max-w-6xl space-y-5">
        {user&&<TransferInbox key={user.id} account={user.id}/> }
        {user && (
          <section className="space-y-3 rounded-2xl p-4 surface-card">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold tracking-tight">Quick Clipboard Drop</h2>
              {clips.length > 0 && <Button size="sm" variant="ghost" onClick={() => void fetch("/api/clipboard", { method: "DELETE", credentials: "same-origin" }).then(() => setClips([]))}>Clear</Button>}
            </div>
            <form className="flex flex-wrap gap-2" onSubmit={e => void sendClip(e)}>
              <input
                type="text"
                value={clipDraft}
                onChange={e => setClipDraft(e.target.value)}
                placeholder="Paste a link, OTP, or text to send to your other devices…"
                className="min-w-0 flex-1 rounded-xl bg-s2 px-3 py-2 text-xs text-ink outline-none hairline focus:shadow-[inset_0_0_0_1.5px_rgb(var(--ember))]"
              />
              <Button type="submit" size="sm" variant="primary" disabled={!clipDraft.trim()}>Send text</Button>
            </form>
            {clips.length > 0 && (
              <div className="space-y-1.5">
                {clips.slice(0, 4).map(c => (
                  <div key={c.id} className="flex items-center justify-between gap-2 rounded-xl bg-s2/70 px-3 py-2 text-xs">
                    <span className="min-w-0 flex-1 truncate font-mono text-ink-2">{c.text}</span>
                    <Button size="sm" variant="ghost" icon={Copy} onClick={() => { void navigator.clipboard.writeText(c.text); setNotice("Copied to clipboard."); }}>Copy</Button>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 rounded-full bg-s2/80 p-1 hairline">
            {([["all", "All files"], ["docs", "Docs & PDFs"], ["media", "Media"]] as const).map(([k, label]) => (
              <button key={k} type="button" onClick={() => setFileFilter(k)} className={cn("rounded-full px-3 py-1 text-xs font-bold transition-all", fileFilter === k ? "bg-ember text-ember-ink shadow-ember" : "text-ink-3 hover:text-ink")}>{label}</button>
            ))}
          </div>
          <InfoTip title="Shared server folder" body="Signed-in accounts on this server can access files added here across all connected devices. Use Share link to send a direct download link." />
        </div>
        {droppedName && (
          <Banner tone="info" icon={Share2} title={`Staged from Windows right-click: "${droppedName}"`}>
            Your file is hardlinked into <strong>Drops/</strong>. Open Files &amp; Drop on another device signed in to this server to download it, or use Share link beside the file.
          </Banner>
        )}
        {notice && <Banner tone="info" icon={CheckCircle2} title={notice} />}
        {error && <Banner tone="danger" title={error} />}
        {uploading && (
          <div className="space-y-2 rounded-2xl p-4 surface-card">
            <div className="flex justify-between text-xs font-semibold">
              <span className="truncate">Uploading {uploading.name}</span>
              <span className="font-mono text-ember">{uploading.pct}% · {formatBytes(uploading.sent)} / {formatBytes(uploading.total)}</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-s3"><div className="h-full bg-ember transition-all" style={{ width: `${uploading.pct}%` }} /></div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3 surface-card">
          <div className="flex items-center gap-2">
            {currentPath && <Button size="sm" variant="ghost" icon={ArrowLeft} onClick={() => openFolder(parentPath)}>Up</Button>}
            <span className="font-mono text-xs text-ink-2">SharedFiles{currentPath ? `/${currentPath}` : ""}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select aria-label="Sort files" className="premium-select" value={sort} onChange={e => setSort(e.target.value as "name" | "size" | "recent")}>
              <option value="name">Sort: Name</option>
              <option value="recent">Sort: Newest</option>
              <option value="size">Sort: Largest</option>
            </select>
            <select aria-label="Files view" className="premium-select" value={view} onChange={e => setView(e.target.value as "list" | "grid")}>
              <option value="list">View: List</option>
              <option value="grid">View: Grid</option>
            </select>
          </div>
        </div>

        <form onSubmit={e => void makeFolder(e)} className="flex flex-wrap items-end gap-2">
          <TextField label="New folder" value={folderName} onChange={e => setFolderName(e.target.value)} placeholder="Backups, APKs, Movies…" className="max-w-xs flex-1" />
          <Button type="submit" variant="secondary" icon={FolderPlus} disabledReason={!folderName.trim() ? "Enter folder name" : null}>Create</Button>
        </form>

        {!sorted.length ? (
          <div className="rounded-2xl p-10 text-center text-sm text-ink-3 surface-card">
            Folder is empty. Upload any file here, or enable <strong>Right-click 'Share with Locat'</strong> from the Windows system tray to drop files straight from File Explorer.
          </div>
        ) : view === "list" ? (
          <div className="divide-y divide-line overflow-hidden rounded-2xl surface-card">
            {sorted.map(entry => (
              <div key={entry.path} className={cn("flex flex-wrap items-center gap-3 px-4 py-3 hover:bg-s2/60", entry.name === droppedName && "bg-ember/10")}>
                {entry.kind === "folder" ? (
                  <button className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => openFolder(entry.path)}>
                    <Folder className="size-5 shrink-0 text-ember" />
                    <span className="truncate text-sm font-semibold">{entry.name}</span>
                    <Badge>Folder</Badge>
                  </button>
                ) : (
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <File className="size-5 shrink-0 text-ink-3" />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold">{entry.name}</p>
                      <p className="text-xs text-ink-3">{formatBytes(entry.size)} · {new Date(entry.modifiedAt).toLocaleString()}</p>
                    </div>
                  </div>
                )}
                <div className="flex items-center gap-1">
                  {entry.kind === "file" && (
                    <>
                      <a href={`/api/files/download?path=${encodeURIComponent(entry.path)}`} className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-s2 px-3 text-xs font-semibold text-ink hover:bg-s3"><Download className="size-3.5" />Download</a>
                      <Button size="sm" variant="ghost" icon={Copy} onClick={() => copyLanLink(entry)}>Share link</Button>
                    </>
                  )}
                  <Button size="sm" variant="ghost" icon={Trash2} onClick={() => void removeEntry(entry)} aria-label={`Delete ${entry.name}`} />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {sorted.map(entry => (
              <div key={entry.path} className={cn("flex flex-col gap-3 rounded-2xl p-4 surface-card", entry.name === droppedName && "ring-1 ring-ember")}>
                <button className="flex items-center gap-3 text-left" onClick={() => { if (entry.kind === "folder") openFolder(entry.path); }}>
                  {entry.kind === "folder" ? <Folder className="size-6 shrink-0 text-ember" /> : <File className="size-6 shrink-0 text-ink-3" />}
                  <span className="truncate text-sm font-semibold">{entry.name}</span>
                </button>
                <p className="text-xs text-ink-3">{entry.kind === "folder" ? "Folder" : formatBytes(entry.size)}</p>
                {entry.kind === "file" && (
                  <div className="mt-auto flex gap-1.5">
                    <a href={`/api/files/download?path=${encodeURIComponent(entry.path)}`} className="inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-lg bg-s2 text-xs font-semibold hover:bg-s3"><Download className="size-3.5" />Save</a>
                    <Button size="sm" variant="ghost" icon={Copy} onClick={() => copyLanLink(entry)} aria-label="Copy link" />
                    <Button size="sm" variant="ghost" icon={Trash2} onClick={() => void removeEntry(entry)} aria-label="Delete" />
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </Screen>
  );
}

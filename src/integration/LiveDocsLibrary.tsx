import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { Download, FileText, Folder, FolderOpen, RefreshCw, Search as SearchIcon } from "lucide-react";
import { Screen } from "../layouts/Screen";
import { Button, SearchField, StateView, cn, formatBytes } from "../ui";

type FileEntry = { name: string; path: string; kind: "file" | "folder"; size: number; modifiedAt: number; docId?: string; album?: string };

const MEDIA_EXTS = new Set(["mp4", "mkv", "mov", "webm", "avi", "mp3", "flac", "wav", "ogg", "m4a", "aac", "opus", "jpg", "jpeg", "png", "webp", "gif", "avif", "bmp", "heic"]);

function isDocOrOther(name: string) {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  return !MEDIA_EXTS.has(ext);
}

export function LiveDocsLibrary() {
  const navigate = useNavigate();
  const [path, setPath] = useState("");
  const [query, setQuery] = useState("");
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async (target: string) => {
    setBusy(true);
    setError("");
    try {
      const [filesRes, docsRes] = await Promise.all([
        fetch(`/api/files?path=${encodeURIComponent(target)}`, { credentials: "same-origin", cache: "no-store" }),
        target === "" ? fetch("/api/media/docs", { credentials: "same-origin", cache: "no-store" }).catch(() => null) : Promise.resolve(null),
      ]);
      const data = (await filesRes.json().catch(() => null)) as { entries?: FileEntry[]; error?: string } | null;
      if (!filesRes.ok) throw new Error(data?.error || "Could not load documents");
      const docsData = docsRes && docsRes.ok ? (await docsRes.json().catch(() => null)) as { docs?: { id: string; name: string; album: string; size: number; modifiedAt: number }[] } | null : null;
      const libDocs: FileEntry[] = (docsData?.docs ?? []).map(d => ({ name: d.name, path: d.album, kind: "file", size: d.size, modifiedAt: d.modifiedAt, docId: d.id, album: d.album }));
      setEntries([...(data?.entries ?? []), ...libDocs]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load documents");
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.all([
      fetch(`/api/files?path=${encodeURIComponent(path)}`, { credentials: "same-origin", cache: "no-store" }).then(r => r.json()).catch(() => ({ entries: [] })),
      path === "" ? fetch("/api/media/docs", { credentials: "same-origin", cache: "no-store" }).then(r => r.ok ? r.json() : { docs: [] }).catch(() => ({ docs: [] })) : Promise.resolve({ docs: [] }),
    ]).then(([data, docsData]: [{ entries?: FileEntry[] }, { docs?: { id: string; name: string; album: string; size: number; modifiedAt: number }[] }]) => {
      if (!active) return;
      const libDocs: FileEntry[] = (docsData?.docs ?? []).map(d => ({ name: d.name, path: d.album, kind: "file", size: d.size, modifiedAt: d.modifiedAt, docId: d.id, album: d.album }));
      setEntries([...(data?.entries ?? []), ...libDocs]);
    });
    return () => { active = false; };
  }, [path]);

  const filtered = entries.filter((e) => {
    if (e.kind === "folder") return !query.trim() || e.name.toLowerCase().includes(query.trim().toLowerCase());
    if (!isDocOrOther(e.name)) return false;
    return !query.trim() || e.name.toLowerCase().includes(query.trim().toLowerCase());
  });

  const parentPath = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";

  return (
    <Screen
      title="Docs"
      subtitle="PDFs, Word documents, spreadsheets, archives, and other files"
      actions={<Button size="sm" variant="ghost" icon={RefreshCw} loading={busy} onClick={() => void load(path)}>Refresh</Button>}
      toolbar={
        <div className="space-y-2.5">
          <div className="flex items-center gap-1.5 rounded-full bg-s2/80 p-1 hairline">
            {([["video", "/cinema", "Cinema"], ["audio", "/music", "Music"], ["photo", "/photos", "Photos"], ["docs", "/docs", "Docs"]] as const).map(([k, route, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => navigate(route)}
                className={cn("flex-1 rounded-full py-1.5 text-xs font-bold transition-all", k === "docs" ? "bg-ember text-ember-ink shadow-ember" : "text-ink-3 hover:text-ink")}
              >
                {label}
              </button>
            ))}
          </div>
          <SearchField value={query} onChange={setQuery} placeholder="Search documents & PDFs" />
        </div>
      }
    >
      <div className="mx-auto max-w-5xl space-y-4">
        {path && (
          <div className="flex items-center gap-2">
            <Button size="sm" variant="ghost" icon={FolderOpen} onClick={() => setPath(parentPath)}>Up</Button>
            <span className="truncate font-mono text-xs text-ink-3">/{path}</span>
          </div>
        )}
        {error && <p role="alert" className="rounded-xl bg-danger/10 px-4 py-3 text-sm text-danger hairline">{error}</p>}
        {!filtered.length && !busy ? (
          <StateView
            kind="empty"
            title="No documents here"
            body="Upload PDFs, Word docs, or other files in Files & Drop to view and download them here."
            action={<Button size="sm" variant="secondary" icon={SearchIcon} onClick={() => navigate("/files")}>Open Files & Drop</Button>}
          />
        ) : (
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4">
            {filtered.map((item) =>
              item.kind === "folder" ? (
                <button
                  key={item.path}
                  type="button"
                  onClick={() => setPath(item.path)}
                  className="flex items-center gap-2.5 rounded-xl bg-s1 p-3 text-left hairline hover:bg-s2"
                >
                  <Folder className="size-5 shrink-0 text-ember" aria-hidden />
                  <span className="min-w-0 flex-1 truncate text-xs font-semibold text-ink">{item.name}</span>
                </button>
              ) : (
                <div key={item.docId ?? item.path} className="flex flex-col justify-between gap-2 rounded-xl bg-s1 p-3 hairline">
                  <div className="flex items-start gap-2">
                    <FileText className="mt-0.5 size-5 shrink-0 text-ember" aria-hidden />
                    <div className="min-w-0 flex-1">
                      <p className="line-clamp-2 break-all text-xs font-semibold text-ink">{item.name}</p>
                      <p className="mt-0.5 text-[10px] text-ink-3">{formatBytes(item.size)}{item.album ? ` · ${item.album}` : ""}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <a
                      href={item.docId ? `/api/media/doc/${item.docId}` : `/api/files/download?path=${encodeURIComponent(item.path)}`}
                      download={item.name}
                      className="inline-flex h-7 flex-1 items-center justify-center gap-1 rounded-lg bg-s2 px-2 text-[11px] font-semibold text-ink hover:bg-s3"
                    >
                      <Download className="size-3" aria-hidden />Save
                    </a>
                  </div>
                </div>
              ),
            )}
          </div>
        )}
      </div>
    </Screen>
  );
}

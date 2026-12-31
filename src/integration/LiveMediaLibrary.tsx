import {Together} from './Together';
import { useSearchParams, useNavigate } from 'react-router';
import { ArrowUp, ChevronDown, ChevronRight, Clapperboard, Download, Folder, FolderOpen, Heart, Menu, MoreVertical, Music2, Play, RefreshCw, Share2, Tag, Trash2, Upload, CopyCheck, ListPlus, Settings2 } from 'lucide-react';
import { MediaSharingPanel } from './MediaSharingPanel';
import { MediaSourceHelp } from './MediaSourceHelp';
import { addPlaylist, movePlaylistItem, parsePlaylists, replacePlaylistItems } from "./mediaPlaylists";
import { useSession } from "../app/session";
import { safeMediaUrl } from "./mediaSource";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { Screen } from "../layouts/Screen";
import { Badge, Button, IconButton, InfoTip, SearchField, StateView, Sheet, Switch, TextField, cn, formatBytes } from "../ui";
import { useLiveMedia } from "./liveMedia";
import type { LocalMediaItem, LocalMediaKind } from "./localMediaStore";
import { LiveVideoPlayer } from "./LiveVideoPlayer";
import { LivePhotoViewer } from "./LivePhotoViewer";
import { LiveAudioPlayer } from "./LiveAudioPlayer";
import { matchesMediaSearch, parseMediaTags, readMediaTags } from "./mediaTags";
import { findPhotoDuplicates, type PhotoDuplicateResult } from "./photoDuplicates";
import { photoImportDay, photoTimelineItems } from "./photoTimeline";

function safeReadStorage(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}

function PhotoThumbnail({ item }: { item: LocalMediaItem }) {
  const [url, setUrl] = useState("");
  const [thumbFailed, setThumbFailed] = useState(false);
  const direct = safeMediaUrl(item);
  const serverThumb = !thumbFailed && item.source === "server" && /^server:[0-9a-f]{64}$/.test(item.id)
    ? `/api/media/thumb/${item.id.slice(7)}`
    : null;
  useEffect(() => {
    const next = serverThumb ?? direct ?? URL.createObjectURL(item.thumbnail ?? item.file);
    const timer = setTimeout(() => setUrl(next), 0);
    return () => { clearTimeout(timer); if (!serverThumb && !direct) URL.revokeObjectURL(next); };
  }, [item.file, item.thumbnail, direct, serverThumb]);
  return <img src={url || undefined} onError={() => { if (serverThumb) setThumbFailed(true); }} alt="" loading="lazy" className="aspect-video w-full object-cover transition-transform duration-300 group-hover:scale-105" />;
}

function Frame({item}:{item:LocalMediaItem}){
 const ref=useRef<HTMLCanvasElement>(null);
 useEffect(()=>{
  const canvas=ref.current;if(!canvas||!window.IntersectionObserver)return;
  let cleanup=()=>{};
  const observer=new IntersectionObserver(entries=>{
   if(!entries[0].isIntersecting){cleanup();return;}
   const direct=safeMediaUrl(item);
   if(!direct&&!item.file.size)return;
   const url=direct||URL.createObjectURL(item.file);
   const video=document.createElement('video');
   video.muted=true;video.playsInline=true;video.preload='auto';
   const timer=setTimeout(()=>cleanup(),12000);
   cleanup=()=>{clearTimeout(timer);video.onloadedmetadata=video.onseeked=video.onerror=null;video.removeAttribute('src');video.load();if(!direct)URL.revokeObjectURL(url);};
   video.onloadedmetadata=()=>{video.currentTime=Number.isFinite(video.duration)?Math.min(2,video.duration*.18):.1;};
   video.onseeked=()=>{
    if(video.videoWidth){
     canvas.width=320;canvas.height=Math.min(640,Math.round(320*video.videoHeight/video.videoWidth));
     canvas.getContext('2d')?.drawImage(video,0,0,canvas.width,canvas.height);observer.disconnect();
    }
    cleanup();
   };
   video.onerror=()=>cleanup();video.src=url;
  });
  observer.observe(canvas);return()=>{observer.disconnect();cleanup();};
 },[item]);
 return <canvas ref={ref} className="absolute inset-0 size-full object-cover" aria-hidden/>;
}
function VideoPoster({ item }: { item: LocalMediaItem }) {
  const [failed, setFailed] = useState(false);
  const serverThumb = !failed && item.source === "server" && /^server:[0-9a-f]{64}$/.test(item.id)
    ? `/api/media/thumb/${item.id.slice(7)}`
    : null;
  return (
    <div className="relative flex h-full w-full items-center justify-center">
      {!serverThumb&&<Frame item={item}/> }
      {serverThumb && (
        <img
          src={serverThumb}
          alt=""
          loading="lazy"
          onError={() => setFailed(true)}
          className="absolute inset-0 h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
        />
      )}
      <span className="relative z-10 grid size-10 place-items-center rounded-xl bg-black/50 text-ember shadow-lift backdrop-blur-md ring-1 ring-white/10 transition-all duration-200 group-hover:scale-110 group-hover:bg-ember group-hover:text-ember-ink">
        <Play className="ml-0.5 size-4 fill-current" aria-hidden />
      </span>
      <span className="sr-only">Play video</span>
      {!serverThumb && <Clapperboard className="pointer-events-none absolute -bottom-2 -right-2 size-12 text-white/[0.04]" aria-hidden />}
    </div>
  );
}

function mediaPosterTone(name: string, kind: LocalMediaKind) {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = ((hash << 5) - hash + name.charCodeAt(i)) | 0;
  const variant = Math.abs(hash) % 4;
  if (kind === "video") {
    return [
      "from-ember/30 via-[#19120e] to-s1",
      "from-[#3a2117] via-[#171316] to-s1",
      "from-[#2d2538] via-[#16151c] to-s1",
      "from-[#1b2c38] via-[#12161b] to-s1",
    ][variant];
  }
  return [
    "from-info/25 via-[#131926] to-s1",
    "from-ember/25 via-[#1c1412] to-s1",
    "from-ok/20 via-[#111d18] to-s1",
    "from-planned/25 via-[#191625] to-s1",
  ][variant];
}

export function LiveMediaLibrary({ kind }: { kind: LocalMediaKind }) {
  const { user, connection } = useSession();
  const navigate = useNavigate();
  const [sharing, setSharing] = useState(false);
  const [together,setTogether]=useState(false);
  const closeTogether=useCallback(()=>setTogether(false),[]);
  const [menuOpen, setMenuOpen] = useState(false);
  const [sourceHelp, setSourceHelp] = useState(false);
  const playlistKey = `locat-ui3-playlists:${user?.id ?? (connection.mode === "local-only" ? "local-device" : "signed-out")}`;
  const [playlists, setPlaylists] = useState(() => parsePlaylists(safeReadStorage(playlistKey)));
  const [playlistId, setPlaylistId] = useState("");
  const [managePlaylist, setManagePlaylist] = useState(false);
  const [deletePlaylist, setDeletePlaylist] = useState(false);
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const [memberQuery, setMemberQuery] = useState("");
  const [playlistSheet, setPlaylistSheet] = useState(false);
  const [playlistName, setPlaylistName] = useState("");
  const [playlistError, setPlaylistError] = useState("");
  const { sources,items, loading, importing, serverLoading, error, serverError, serverLibraries, refreshServer, importFiles, openVideo, update, remove } = useLiveMedia();
  const [duplicateOpen, setDuplicateOpen] = useState(false), [duplicateBusy, setDuplicateBusy] = useState(false), [duplicateError, setDuplicateError] = useState(""), [duplicateResult, setDuplicateResult] = useState<PhotoDuplicateResult | null>(null);
  const duplicateControl = useRef<AbortController | null>(null);
  const cancelDuplicateScan = useCallback(() => { duplicateControl.current?.abort(); duplicateControl.current = null; }, []);
  useEffect(() => () => cancelDuplicateScan(), [cancelDuplicateScan]);
  const [tagItemId, setTagItemId] = useState<string | null>(null), [tagDraft, setTagDraft] = useState(""), [tagError, setTagError] = useState(""), [tagBusy, setTagBusy] = useState(false);
  const tagSaving = useRef(false);
  const [editingAlbum, setEditingAlbum] = useState<LocalMediaItem | null>(null);
  const [albumName, setAlbumName] = useState("");
  const [removing, setRemoving] = useState<LocalMediaItem | null>(null);
  const [source, setSource] = useState("all");
  const [query, setQuery] = useState("");
  const [favorites, setFavorites] = useState(false);
  const [album, setAlbum] = useState("");
  const [selectionParams, setSelectionParams] = useSearchParams();
  const [localSelected, setLocalSelected] = useState<string | null>(null);
  const selected = kind === 'video' ? selectionParams.get('play') : localSelected;
  const setSelected = useCallback((id: string | null) => {
    if (kind !== 'video') { setLocalSelected(id); return; }
    setSelectionParams(previous => { const next = new URLSearchParams(previous); if (id) next.set('play', id); else next.delete('play'); return next; }, { replace: true });
  }, [kind, setSelectionParams]);
  const [sort, setSort] = useState("recent");
  const [viewMode, setViewMode] = useState<"grid" | "list" | "folders">("grid");
  const [photoView, setPhotoView] = useState("grid");
  const [collapsedFolders, setCollapsedFolders] = useState<Record<string, boolean>>({});
  const [smartFilter, setSmartFilter] = useState<"all" | "recent" | "favorites">("all");
  const [backupFolderFilter, setBackupFolderFilter] = useState<string>(() => safeReadStorage(`locat-backup-folder:${user?.id ?? "guest"}`) || "all");
  const [sharedAlbums, setSharedAlbums] = useState<{ id: string; title: string; folder: string; ownerName: string; ownerId: string }[]>([]);
  const [sharedAlbumTitle, setSharedAlbumTitle] = useState("");
  const [sharedAlbumFolder, setSharedAlbumFolder] = useState("");
  const [sharedAlbumOpen, setSharedAlbumOpen] = useState(false);
  useEffect(() => {
    if (kind !== "photo" || !user || connection.mode === "local-only") return;
    let active = true;
    void fetch("/api/shared-albums", { credentials: "same-origin" })
      .then(r => r.ok ? r.json() as Promise<{ albums?: typeof sharedAlbums }> : null)
      .then(d => { if (active && Array.isArray(d?.albums)) setSharedAlbums(d.albums); })
      .catch(() => {});
    return () => { active = false; };
  }, [kind, user, connection.mode]);
  const [actionItem, setActionItem] = useState<LocalMediaItem | null>(null);
  const [upNext, setUpNext] = useState<{ item: LocalMediaItem; sec: number } | null>(null);
  const [backupState, setBackupState] = useState<{ running: boolean; done: number; total: number; message: string }>({ running: false, done: 0, total: 0, message: "" });
  const [autoBackup, setAutoBackup] = useState<boolean>(() => kind === "photo" && safeReadStorage(`locat-auto-backup:${user?.id ?? "anon"}`) === "1");
  const autoBackupRan = useRef(false);
  const [showScrollTop, setShowScrollTop] = useState(false);
  const longPressTimer = useRef<number | null>(null);
  useEffect(() => {
    const onScroll = () => setShowScrollTop(window.scrollY > 280);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  const timeline = kind === "photo" && photoView === "timeline";
  const [autoQueue, setAutoQueue] = useState(false);
  const [autoStart, setAutoStart] = useState(false);
  useEffect(() => {
    if (!upNext) return;
    if (upNext.sec <= 0) {
      const target = upNext.item;
      const t = window.setTimeout(() => { setUpNext(null); setAutoStart(true); setSelected(target.id); }, 0);
      return () => window.clearTimeout(t);
    }
    const timer = window.setTimeout(() => setUpNext(old => old ? { ...old, sec: old.sec - 1 } : null), 1000);
    return () => window.clearTimeout(timer);
  }, [upNext, setSelected]);
  const title = { video: "Cinema", audio: "Music", photo: "Photos" }[kind];
  const all = items.filter(item => item.kind === kind);
  const playlist = playlists.find(row => row.id === playlistId);
  const filtered = all.filter(item => (!playlist || playlist.itemIds.includes(item.id)) && (source === "all" || (item.source ?? "device") === source) && (!favorites || item.favorite) && (!album || item.album === album) && matchesMediaSearch(item, query));
  const list = timeline ? photoTimelineItems(filtered) : filtered.sort((a, b) => {
    if (playlist) return playlist.itemIds.indexOf(a.id) - playlist.itemIds.indexOf(b.id);
    switch (sort) {
      case "name": return a.name.localeCompare(b.name);
      case "name-desc": return b.name.localeCompare(a.name);
      case "size-desc": return b.size - a.size;
      case "size-asc": return a.size - b.size;
      case "oldest": return a.addedAt - b.addedAt;
      case "folder": return a.album.localeCompare(b.album) || a.name.localeCompare(b.name);
      default: return b.addedAt - a.addedAt;
    }
  });
  const orderedForFolders = viewMode === "folders" && !timeline ? [...list].sort((a, b) => a.album.localeCompare(b.album) || a.name.localeCompare(b.name)) : list;
  const taggedItem = all.find(item => item.id === tagItemId);
  const current = loading ? undefined : all.find(item => item.id === selected);

  async function scanDuplicatePhotos() {
    cancelDuplicateScan();
    const control = new AbortController();
    duplicateControl.current = control;
    setDuplicateOpen(true); setDuplicateBusy(true); setDuplicateError(""); setDuplicateResult(null);
    try {
      const result = await findPhotoDuplicates(list, control.signal);
      if (duplicateControl.current === control && !control.signal.aborted) setDuplicateResult(result);
    } catch (error) {
      if (duplicateControl.current === control && !control.signal.aborted) setDuplicateError(error instanceof Error ? error.message : "Photo comparison failed");
    } finally {
      if (duplicateControl.current === control) { duplicateControl.current = null; setDuplicateBusy(false); }
    }
  }

  async function backupPhonePhotos() {
    if (!user || backupState.running) return;
    const key = `locat-photo-backup:${user.id}`;
    const doneSet = new Set<string>(JSON.parse(safeReadStorage(key) ?? "[]") as string[]);
    const pending = all.filter(item => {
      if (item.source === "server" || item.temporary || doneSet.has(item.id)) return false;
      if (backupFolderFilter === "all") return true;
      return (item.album || "").toLowerCase().includes(backupFolderFilter.toLowerCase());
    });
    if (!pending.length) { setBackupState({ running: false, done: 0, total: 0, message: "All phone photos are already backed up." }); return; }
    setBackupState({ running: true, done: 0, total: pending.length, message: "" });
    let completed = 0;
    for (const item of pending) {
      try {
        const direct = safeMediaUrl(item);
        const blob = direct ? await fetch(direct, { credentials: "same-origin" }).then(r => r.blob()) : item.file;
        const folder = `PhoneBackup/${(item.album || "Device").replace(/[^A-Za-z0-9._ -]/g, "_")}`;
        const initRes = await fetch("/api/files/upload/init", {
          method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ folder, name: item.name, size: blob.size }),
        });
        const initData = await initRes.json().catch(() => null) as { uploadId?: string } | null;
        if (!initRes.ok || !initData?.uploadId) continue;
        const putRes = await fetch(`/api/files/upload/${initData.uploadId}?offset=0`, { method: "PUT", credentials: "same-origin", body: blob });
        if (!putRes.ok) continue;
        await fetch(`/api/files/upload/${initData.uploadId}/finish`, { method: "POST", credentials: "same-origin" });
        doneSet.add(item.id);
        try { localStorage.setItem(key, JSON.stringify([...doneSet].slice(-5000))); } catch { /* ignore */ }
        completed++;
        setBackupState({ running: true, done: completed, total: pending.length, message: "" });
      } catch { /* skip failed item and continue */ }
    }
    setBackupState({ running: false, done: completed, total: pending.length, message: `Backed up ${completed} of ${pending.length} photo(s) to PhoneBackup/.` });
  }

  useEffect(() => {
    if (kind !== "photo" || !autoBackup || !user || connection.server !== "connected" || autoBackupRan.current) return;
    if (!all.some(item => item.source !== "server" && !item.temporary)) return;
    autoBackupRan.current = true;
    void Promise.resolve().then(() => backupPhonePhotos());
  });

  if (current && kind === "video") {
    return (
      <>
      <LiveVideoPlayer
        key={current.id}
        item={current}
        autoStart={autoStart}
        onClose={() => { setUpNext(null); setSelected(null); setAutoStart(false); }}
        onEnded={() => {
          if (autoQueue && playlist) {
            const index = list.findIndex(item => item.id === current.id);
            const next = index >= 0 ? list[index + 1] : undefined;
            if (next) { setAutoStart(true); setSelected(next.id); }
            return;
          }
          const sameAlbum = orderedForFolders.filter(item => item.album === current.album);
          const idx = sameAlbum.findIndex(item => item.id === current.id);
          const nextInAlbum = idx >= 0 ? sameAlbum[idx + 1] : undefined;
          if (nextInAlbum) setUpNext({ item: nextInAlbum, sec: 5 });
        }}
      />
      {upNext && (
        <div className="fixed bottom-20 right-4 z-50 w-72 space-y-2.5 rounded-2xl bg-s1/95 p-4 shadow-lift backdrop-blur-md hairline">
          <p className="text-[11px] font-bold uppercase tracking-wider text-ember">Up Next in {upNext.sec}s</p>
          <p className="truncate text-sm font-semibold text-ink">{upNext.item.name}</p>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="primary" onClick={() => { const t = upNext.item; setUpNext(null); setAutoStart(true); setSelected(t.id); }}>Play now</Button>
            <Button size="sm" variant="ghost" onClick={() => setUpNext(null)}>Cancel</Button>
          </div>
        </div>
      )}
      </>
    );
  }

  if (current && kind === "audio") {
    return <LiveAudioPlayer key={current.id} items={list} initialId={current.id} onClose={() => setSelected(null)} />;
  }

  return (
    <Screen
      title={title}
      subtitle={`${all.length} item${all.length === 1 ? "" : "s"} · Device libraries and authenticated server media`}
      actions={
        <div className="flex items-center gap-1.5">
          <InfoTip title="Media Library" body="Linked folders stream directly from disk without copying. Originals stay in place. On Android, use Share folder inside the menu to pick an entire folder." />
          <IconButton icon={Menu} label="Media options" onClick={() => setMenuOpen(true)} />
        </div>
      }
      toolbar={
        <div className="space-y-2.5">
          <div className="flex items-center gap-1.5 rounded-full bg-s2/80 p-1 hairline">
            {([['video', '/cinema', 'Cinema'], ['audio', '/music', 'Music'], ['photo', '/photos', 'Photos'], ['docs', '/docs', 'Docs']] as const).map(([k, route, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => navigate(route)}
                className={cn("flex-1 rounded-full py-1.5 text-xs font-bold transition-all", kind === k ? "bg-ember text-ember-ink shadow-ember" : "text-ink-3 hover:text-ink")}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <SearchField value={query} onChange={setQuery} placeholder={`Search ${title.toLowerCase()}`} className="min-w-0 flex-1" />
            <div className="flex shrink-0 items-center gap-1 rounded-full bg-s2/80 p-1 hairline">
              <button type="button" onClick={() => { setPhotoView("grid"); setViewMode("folders"); }} className={cn("rounded-full px-2.5 py-1 text-[11px] font-bold transition-all", !timeline && viewMode === "folders" ? "bg-ember text-ember-ink" : "text-ink-3 hover:text-ink")}>Folders</button>
              <button type="button" onClick={() => { setPhotoView("grid"); setViewMode("grid"); }} className={cn("rounded-full px-2.5 py-1 text-[11px] font-bold transition-all", !timeline && viewMode === "grid" ? "bg-ember text-ember-ink" : "text-ink-3 hover:text-ink")}>Grid</button>
              {kind === "photo" && (
                <button type="button" onClick={() => setPhotoView("timeline")} className={cn("rounded-full px-2.5 py-1 text-[11px] font-bold transition-all", timeline ? "bg-ember text-ember-ink" : "text-ink-3 hover:text-ink")}>Timeline</button>
              )}
            </div>
          </div>
        </div>
      }
    >
      {together&&user&&connection.mode==='server'&&kind!=='photo'&&<Together key={user.id+kind} account={user.id} kind={kind} items={items} close={closeTogether}/>}
      <Sheet open={menuOpen} onClose={() => setMenuOpen(false)} title={`${title} options`} size="md">
        <div className="space-y-4">
          {user&&connection.mode==='server'&&kind!=='photo'&&<Button block variant="secondary" onClick={()=>{setMenuOpen(false);setTogether(true);}}>{kind==='video'?'Watch Together':'Listen Together'}</Button>}
          <div className="flex flex-wrap gap-2">
            {kind === "video" && (
              <label className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl bg-s2/90 px-3.5 text-[13px] font-semibold hairline transition-colors hover:bg-s3">
                <FolderOpen className="size-4 text-ember" aria-hidden />
                <span>Open file</span>
                <input
                  type="file"
                  accept="video/*,.mkv,.mov"
                  aria-label="Open Cinema video without copying"
                  className="sr-only"
                  onChange={async event => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (file) { setMenuOpen(false); const id = await openVideo?.(file); if (id) setSelected(id); }
                  }}
                />
              </label>
            )}
            <label className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl bg-s2 px-4 text-sm hairline">
              <FolderOpen className="size-4 text-ember"/>Link files
              <input aria-label="Link files" type="file" multiple accept="image/*,audio/*,video/*,.mkv,.flac" disabled={sources?.scanning||sources?.sharing} className="sr-only" onChange={e=>{const files=Array.from(e.target.files??[]);e.target.value="";if(files.length){setMenuOpen(false);void sources?.link(files);}}}/>
            </label>
            {/LocatAndroid/.test(navigator.userAgent)?(
              user && <Button icon={FolderOpen} onClick={()=>{setMenuOpen(false);location.assign('locat-action://library?action=choose&account='+encodeURIComponent(user.id));}}>Share folder (Android)</Button>
            ):sources?.hasPicker?<Button icon={FolderOpen} loading={sources.scanning} disabled={sources.sharing} onClick={()=>{setMenuOpen(false);void sources.link();}}>Link folder</Button>:
            <label className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl bg-s2 px-4 text-sm hairline">
              <FolderOpen className="size-4 text-ember"/>Link folder
              <input aria-label="Link folder" type="file" multiple disabled={sources?.scanning||sources?.sharing} {...({webkitdirectory:""} as Record<string,string>)} className="sr-only" onChange={e=>{const files=Array.from(e.target.files??[]);e.target.value="";if(files.length){setMenuOpen(false);void sources?.link(files);}}}/>
            </label>}
            <label className={cn("inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl px-4 text-[13px] font-semibold text-ember-ink ember-surface shadow-ember transition-all hover:brightness-110 active:scale-[.98]", (loading || importing) && "pointer-events-none opacity-50")}>
              <Upload className="size-4" aria-hidden />
              <span>Import</span>
              <input
                aria-label={`Import ${title} files`}
                type="file"
                disabled={loading || importing}
                multiple
                accept={kind === "video" ? "video/*,.mkv,.mov" : kind === "audio" ? "audio/*,.flac,.opus" : "image/jpeg,image/png,image/webp,image/gif,image/avif,image/bmp"}
                className="sr-only"
                onChange={event => { if (event.target.files) { setMenuOpen(false); void importFiles(Array.from(event.target.files)); } event.target.value = ""; }}
              />
            </label>
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2">
            <select aria-label="Media source" className="premium-select" value={source} onChange={event => setSource(event.target.value)}>
              <option value="all">All sources</option>
              <option value="device">This device</option>
              <option value="server">Server</option>
            </select>
            <select aria-label="Album filter" className="premium-select" value={album} onChange={event => setAlbum(event.target.value)}>
              <option value="">All albums</option>
              {[...new Set(all.map(item => item.album))].map(album => <option key={album}>{album}</option>)}
            </select>
            <select aria-label="Playlist filter" className="premium-select" value={playlistId} onChange={event => setPlaylistId(event.target.value)}>
              <option value="">All playlists</option>
              {playlists.filter(row => row.kind === kind).map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
            </select>
            {kind === "photo" && (
              <select aria-label="Photo library view" className="premium-select" value={photoView} onChange={event => setPhotoView(event.target.value)}>
                <option value="grid">Grid</option>
                <option value="timeline">Import timeline</option>
              </select>
            )}
            <select disabled={!!playlist || timeline} aria-label="Sort media" className="premium-select" value={timeline ? "recent" : sort} onChange={event => setSort(event.target.value)}>
              <option value="recent">Sort: Newest first</option>
              <option value="oldest">Sort: Oldest first</option>
              <option value="name">Sort: Name (A–Z)</option>
              <option value="name-desc">Sort: Name (Z–A)</option>
              <option value="size-desc">Sort: Largest first</option>
              <option value="size-asc">Sort: Smallest first</option>
              <option value="folder">Sort: Folder / Album</option>
            </select>
            <select aria-label="View layout" className="premium-select" value={viewMode} onChange={event => setViewMode(event.target.value as "grid" | "list" | "folders")}>
              <option value="grid">View: Grid</option>
              <option value="list">View: List</option>
              <option value="folders">View: Grouped folders</option>
            </select>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant={favorites ? "primary" : "ghost"} icon={Heart} onClick={() => setFavorites(old => !old)}>
              {favorites ? "Show all" : "Favorites"}
            </Button>
            <Button size="sm" variant="ghost" icon={RefreshCw} loading={serverLoading} disabledReason={!user || connection.mode === "local-only" ? "Sign in to a Locat server to refresh its libraries." : !refreshServer ? "Server refresh is unavailable in this session." : undefined} onClick={() => { setMenuOpen(false); void refreshServer?.(); }}>
              Refresh server
            </Button>
            <Button size="sm" variant="ghost" icon={FolderOpen} onClick={() => { setMenuOpen(false); setSourceHelp(true); }}>Sources</Button>
            {user && connection.mode !== "local-only" && <Button size="sm" variant="ghost" icon={Share2} onClick={() => { setMenuOpen(false); setSharing(true); }}>Library sharing</Button>}
            {kind === "photo" && <Button size="sm" variant="ghost" icon={CopyCheck} disabled={!list.some(item => item.source !== "server")} onClick={() => { setMenuOpen(false); void scanDuplicatePhotos(); }}>Find duplicate photos</Button>}
            {kind === "photo" && user && connection.mode !== "local-only" && (
              <>
              <Button size="sm" variant="secondary" icon={Upload} loading={backupState.running} onClick={() => { setMenuOpen(false); void backupPhonePhotos(); }}>
                Backup phone photos
              </Button>
              <div className="w-full space-y-2 pt-1">
                <Switch
                  label="Auto-backup phone photos on Wi-Fi"
                  checked={autoBackup}
                  onChange={v => {
                    setAutoBackup(v);
                    try { localStorage.setItem(`locat-auto-backup:${user.id}`, v ? "1" : "0"); } catch { /* ignore */ }
                  }}
                />
                <label className="block text-xs font-semibold text-ink-3">
                  Backup folder filter
                  <select
                    className="premium-select mt-1 w-full"
                    value={backupFolderFilter}
                    onChange={e => {
                      setBackupFolderFilter(e.target.value);
                      try { localStorage.setItem(`locat-backup-folder:${user.id}`, e.target.value); } catch { /* ignore */ }
                    }}
                  >
                    <option value="all">All device folders</option>
                    <option value="Camera">Camera</option>
                    <option value="Screenshots">Screenshots</option>
                    <option value="WhatsApp">WhatsApp Images</option>
                  </select>
                </label>
                <Button size="sm" variant="ghost" icon={Folder} onClick={() => { setMenuOpen(false); setSharedAlbumFolder(album || ""); setSharedAlbumOpen(true); }}>
                  Share family photo album
                </Button>
              </div>
              </>
            )}
            <Button size="sm" variant="ghost" icon={ListPlus} disabled={!list.length} onClick={() => { setMenuOpen(false); setPlaylistSheet(true); }}>Save results as playlist</Button>
            {playlist && <Button size="sm" variant="ghost" icon={Settings2} onClick={() => { setMenuOpen(false); setPlaylistName(playlist.name); setMemberIds([...playlist.itemIds]); setMemberQuery(""); setPlaylistError(""); setManagePlaylist(true); }}>Manage playlist</Button>}
            {kind === "audio" && <Button size="sm" variant="primary" icon={Play} disabled={!list.length} onClick={() => { setMenuOpen(false); setSelected(list[0].id); }}>Play queue</Button>}
          </div>
          {user&&/LocatAndroid/.test(navigator.userAgent)&&(
            <div className="space-y-2 rounded-xl bg-s2/70 p-3 hairline">
              <p className="text-xs font-semibold text-ink-2">Android folder sharing</p>
              <div className="flex flex-wrap gap-1.5">{[['choose','Choose folder'],['resume','Resume'],['stop','Stop'],['forget','Forget']].map(([action,text])=><Button key={action} size="sm" variant="ghost" onClick={()=>{setMenuOpen(false);location.assign('locat-action://library?action='+action+'&account='+encodeURIComponent(user.id));}}>{text}</Button>)}</div>
            </div>
          )}
        </div>
      </Sheet>
      {sharing && user && <MediaSharingPanel key={user.id} accountId={user.id} onClose={() => setSharing(false)} />}
      {sourceHelp && <MediaSourceHelp video={kind === 'video'} authenticated={!!user && connection.mode !== 'local-only'} libraries={serverLibraries} catalog={sources?.catalog} loading={serverLoading} error={serverError} onRefresh={refreshServer} onClose={() => setSourceHelp(false)} />}
      <div className="mx-auto max-w-7xl space-y-5">
        {kind === "video" && playlist && (
          <div className="rounded-2xl p-4 surface-card">
            <Switch label="Continue video playlist" checked={autoQueue} onChange={setAutoQueue} description="After a video ends, open and attempt to play the next available item in this filtered playlist. Browser autoplay rules still apply." />
          </div>
        )}
        {sources&&sources.pending.length>0&&<div className="flex flex-wrap gap-2">{sources.pending.map((dir,index)=><Button key={index} disabled={sources.sharing||sources.scanning} onClick={()=>void sources.link(undefined,dir)}>Reconnect {dir.name}</Button>)}<Button onClick={sources.forget}>Forget saved folders</Button></div>}
        {sources?.message&&<p role="alert" className="text-warn">{sources.message}</p>}
        {sources&&sources.linked.length>0&&<section className="space-y-3 rounded-2xl p-4 surface-card">
          <h2 className="font-semibold">{sources.linked.length} linked originals · {sources.sharing?(sources.publisher?'Sharing with my account':'Connecting…'):'Only on this device'}</h2>
          <p className="text-sm text-ink-2">Includes videos, music and photos in subfolders. Sharing lists names and sizes on all devices signed in to your account. Requested content streams through your server while this app stays open.</p>
          {user&&sources.canResume&&<Switch label="Resume sharing saved folders" checked={sources.resume} disabledReason={!sources.sharing?"Start sharing first.":null} onChange={sources.remember} description="When you reopen Locat with this account, share all supported files in these folders, including new files. Stop sharing to turn this off."/>}
          <div className="flex flex-wrap items-end gap-3">{user&&<><TextField label="Source name" value={sources.label} maxLength={60} disabled={sources.sharing} onChange={e=>sources.setLabel(e.target.value)}/><Button variant="primary" disabled={!sources.label.trim()||sources.scanning} onClick={sources.toggle}>{sources.sharing?'Stop sharing':'Share with my devices'}</Button></>}
          <Button onClick={()=>{for(const item of sources.linked)if(items.find(i=>i.id===item.id)!==item)void remove(item.id);sources.clear();}}>Unlink all</Button></div>
        </section>}
        {importing && <p role="status" className="rounded-xl bg-ember/10 px-4 py-2.5 text-sm font-medium text-ember hairline">Importing files and creating available photo thumbnails…</p>}
        {(backupState.running || backupState.message) && (
          <p role="status" className="rounded-xl bg-ember/10 px-4 py-2.5 text-sm font-medium text-ember hairline">
            {backupState.running ? `Backing up phone photos (${backupState.done}/${backupState.total})…` : backupState.message}
          </p>
        )}
        {timeline && <p className="text-xs text-ink-3">Grouped newest first by browser import date in your current time zone. Server-library files are excluded. Camera capture dates are not extracted. Playlist filters still apply; custom playlist order is shown in Grid view.</p>}
        {source === "server" && !user && <p className="rounded-xl bg-s2 px-4 py-3 text-sm text-ink-2 hairline">Sign in to load server media. Browser imports remain available under This device.</p>}
        {source !== "device" && !timeline && serverLoading && <p role="status" className="text-sm text-ink-3">Loading server library… Local files remain available.</p>}
        {source !== "device" && serverError && <p role="alert" className="rounded-xl bg-danger/10 px-4 py-3 text-sm text-danger hairline">{serverError}</p>}
        {/* Smart Collections & Continue Watching */}
        {!loading && all.length > 0 && (
          <div className="space-y-3">
          <div className="flex gap-1.5 overflow-x-auto pb-0.5">
            {(["all", "recent", "favorites"] as const).map(mode => (
              <button
                key={mode}
                type="button"
                onClick={() => {
                  setSmartFilter(mode);
                  setFavorites(mode === "favorites");
                  if (mode === "recent") setSort("recent");
                }}
                className={cn(
                  "shrink-0 rounded-full px-3 py-1 text-xs font-semibold transition-colors hairline",
                  smartFilter === mode ? "bg-ember text-ember-ink" : "bg-s1 text-ink-2 hover:text-ink",
                )}
              >
                {mode === "all" ? "All" : mode === "recent" ? "Recently Added" : "Favorites"}
              </button>
            ))}
            {kind === "photo" && sharedAlbums.map(sa => (
              <button
                key={sa.id}
                type="button"
                onClick={() => setAlbum(album === sa.folder ? "" : sa.folder)}
                className={cn(
                  "shrink-0 rounded-full px-3 py-1 text-xs font-semibold transition-colors hairline",
                  album === sa.folder ? "bg-info/20 text-info" : "bg-s1 text-ink-2 hover:text-ink",
                )}
              >
                Shared: {sa.title}
              </button>
            ))}
          </div>
            {kind === "video" && !selected && all.some(v => v.position > 0) && (
              <div className="space-y-2">
                <p className="text-xs font-bold uppercase tracking-wider text-ink-3">Continue Watching</p>
                <div className="flex gap-2.5 overflow-x-auto pb-1">
                  {all.filter(v => v.position > 0).slice(0, 8).map(v => (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => setSelected(v.id)}
                      className="flex w-40 shrink-0 items-center gap-2 rounded-xl bg-s1 p-2 text-left hairline hover:bg-s2"
                    >
                      <Play className="size-4 shrink-0 text-ember" aria-hidden />
                      <span className="min-w-0 truncate text-xs font-semibold text-ink">{v.name}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
        <Sheet open={sharedAlbumOpen} onClose={() => setSharedAlbumOpen(false)} title="Share Family Photo Album" size="sm">
          <form
            className="space-y-3"
            onSubmit={e => {
              e.preventDefault();
              if (!sharedAlbumTitle.trim() || !sharedAlbumFolder.trim()) return;
              void fetch("/api/shared-albums", {
                method: "POST",
                credentials: "same-origin",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ title: sharedAlbumTitle.trim(), folder: sharedAlbumFolder.trim(), contactIds: [] }),
              })
                .then(r => r.ok ? r.json() as Promise<{ album?: typeof sharedAlbums[number] }> : null)
                .then(d => {
                  if (d?.album) {
                    setSharedAlbums(old => [d.album!, ...old]);
                    setSharedAlbumTitle("");
                    setSharedAlbumOpen(false);
                  }
                });
            }}
          >
            <TextField label="Album title" value={sharedAlbumTitle} onChange={e => setSharedAlbumTitle(e.target.value)} placeholder="e.g. Family Trip 2026" required />
            <TextField label="Photo folder name" value={sharedAlbumFolder} onChange={e => setSharedAlbumFolder(e.target.value)} placeholder="e.g. Camera" required />
            <Button type="submit" variant="primary" block>Pin Shared Album</Button>
          </form>
        </Sheet>
        {source === "server" && !serverLoading && !serverError && serverLibraries?.length === 0 && <p className="rounded-xl bg-s2 px-4 py-3 text-sm text-ink-2 hairline">No server libraries are available to this account. Ask the operator to configure a library or grant access.</p>}
        {serverLibraries?.some(library => !library.available) && <p role="status" className="rounded-xl bg-warn/10 px-4 py-3 text-sm text-warn hairline">Unavailable server libraries · {serverLibraries.filter(library=>!library.available).map(library=>library.name).join(", ")}. Open Sources for drive status.</p>}
        {playlistError && <p role="alert" className="rounded-xl bg-danger/10 px-4 py-3 text-sm text-danger hairline">{playlistError}</p>}
        {error && <p role="alert" className="rounded-xl bg-danger/10 px-4 py-3 text-sm text-danger hairline">{error}</p>}
        {current && kind === "photo" && <LivePhotoViewer key={current.id} item={current} onClose={() => setSelected(null)} />}

        {loading ? (
          <p role="status" className="py-12 text-center text-sm text-ink-3">Loading library…</p>
        ) : !list.length && serverLoading && source !== "device" && !timeline ? (
          <p className="py-12 text-center text-sm text-ink-3">Waiting for server media results. You can import files into this browser.</p>
        ) : !list.length ? (
          <StateView kind="empty" title={timeline ? "No imported photos match" : "No media here yet"} body={timeline ? "Import photos into this browser or change the filters. Server files are shown in Grid view." : "Import your own files or change the filters."} />
        ) : viewMode === "list" && !timeline ? (
          <div className="divide-y divide-line overflow-hidden rounded-2xl surface-card">
            {orderedForFolders.map(item => (
              <div key={item.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 hover:bg-s2/60">
                <button className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => setSelected(item.id)}>
                  <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-ember/12 text-ember">
                    {kind === "video" ? <Play className="size-4 fill-current" /> : kind === "audio" ? <Music2 className="size-4" /> : <Folder className="size-4" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">{item.name}</span>
                    <span className="block truncate text-xs text-ink-3">{item.album} · {formatBytes(item.size)} · {item.streamUrl?.startsWith("/api/device-media/") ? item.album : item.source === "server" ? "Server" : "Device"}</span>
                  </span>
                </button>
                <div className="flex items-center gap-1">
                  {item.source === "server" && (
                    <Button size="sm" variant="ghost" icon={Share2} onClick={() => navigate(`/share?media=${encodeURIComponent(item.id)}`)}>Share</Button>
                  )}
                  <Button size="sm" variant="ghost" icon={Download} onClick={() => {
                    const direct = safeMediaUrl(item);
                    const url = direct ?? URL.createObjectURL(item.file);
                    const link = document.createElement("a");
                    link.href = url; link.download = item.name; link.click();
                    if (!direct) setTimeout(() => URL.revokeObjectURL(url), 30000);
                  }}>Save</Button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <>
          {viewMode === "folders" && !timeline && (
            <div className="flex items-center justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={() => {
                const albums = Array.from(new Set(orderedForFolders.map(x => x.album || "Unsorted")));
                const allCollapsed = albums.every(a => collapsedFolders[a]);
                const next: Record<string, boolean> = {};
                if (!allCollapsed) albums.forEach(a => { next[a] = true; });
                setCollapsedFolders(next);
              }}>
                {Array.from(new Set(orderedForFolders.map(x => x.album || "Unsorted"))).every(a => collapsedFolders[a]) ? "Expand all folders" : "Collapse all folders"}
              </Button>
            </div>
          )}
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6">
            {orderedForFolders.map((item, index) => {
              const folderName = item.album || "Unsorted";
              const isFolderStart = viewMode === "folders" && !timeline && (index === 0 || item.album !== orderedForFolders[index - 1].album);
              const isCollapsed = viewMode === "folders" && !timeline && Boolean(collapsedFolders[folderName]);
              return (
              <Fragment key={item.id}>
                {isFolderStart && (
                  <button
                    type="button"
                    onClick={() => setCollapsedFolders(prev => ({ ...prev, [folderName]: !prev[folderName] }))}
                    className="col-span-full mt-3 flex w-full items-center gap-2 rounded-xl bg-s1/80 px-3 py-2 text-left hairline first:mt-0 hover:bg-s2"
                  >
                    {isCollapsed ? <ChevronRight className="size-4 text-ember" aria-hidden /> : <ChevronDown className="size-4 text-ember" aria-hidden />}
                    <Folder className="size-4 text-ember" aria-hidden />
                    <span className="truncate text-xs font-bold tracking-tight text-ink">{folderName}</span>
                    <Badge>{orderedForFolders.filter(x => (x.album || "Unsorted") === folderName).length}</Badge>
                  </button>
                )}
                {timeline && (index === 0 || photoImportDay(item.addedAt).key !== photoImportDay(list[index - 1].addedAt).key) && (
                  <div className="col-span-full mt-4 flex items-center gap-3 first:mt-0">
                    <h2 className="text-sm font-bold tracking-tight text-ink">{photoImportDay(item.addedAt).label}</h2>
                    <span className="h-px flex-1 bg-line/70" aria-hidden />
                  </div>
                )}
                {!isCollapsed && (
                <article
                  onContextMenu={e => { e.preventDefault(); setActionItem(item); }}
                  onTouchStart={() => {
                    if (longPressTimer.current) window.clearTimeout(longPressTimer.current);
                    longPressTimer.current = window.setTimeout(() => setActionItem(item), 480);
                  }}
                  onTouchEnd={() => { if (longPressTimer.current) { window.clearTimeout(longPressTimer.current); longPressTimer.current = null; } }}
                  onTouchMove={() => { if (longPressTimer.current) { window.clearTimeout(longPressTimer.current); longPressTimer.current = null; } }}
                  className="group relative flex flex-col overflow-hidden rounded-xl surface-card surface-card-interactive"
                >
                  <button className="w-full text-left" onClick={() => setSelected(item.id)}>
                    <div className={cn("relative aspect-square overflow-hidden bg-gradient-to-br", kind !== "photo" && mediaPosterTone(item.name, kind))}>
                      {kind === "photo" ? (
                        <PhotoThumbnail item={item} />
                      ) : kind === "video" ? (
                        <VideoPoster item={item} />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center">
                          <span className="grid size-10 place-items-center rounded-xl bg-black/40 text-ember shadow-lift backdrop-blur-md ring-1 ring-white/10 transition-all duration-200 group-hover:scale-110 group-hover:bg-ember group-hover:text-ember-ink">
                            <Music2 className="size-4" aria-hidden />
                          </span>
                          <span className="sr-only">Play music</span>
                        </div>
                      )}
                      {item.favorite && (
                        <span className="pointer-events-none absolute left-1.5 top-1.5 grid size-5 place-items-center rounded-full bg-ember text-ember-ink shadow">
                          <Heart className="size-2.5 fill-current" aria-hidden />
                        </span>
                      )}
                      {item.position > 0 && (
                        <span className="pointer-events-none absolute bottom-1.5 left-1.5 rounded-full bg-ember/95 px-1.5 py-0.5 text-[9px] font-bold text-ember-ink shadow">
                          Resume
                        </span>
                      )}
                    </div>
                    <p className="truncate px-2 pt-1.5 text-[11px] font-semibold text-ink">{item.name}</p>
                  </button>
                  <div className="flex items-center justify-end px-1 pb-1">
                    <button
                      type="button"
                      aria-label="Item options"
                      onClick={() => setActionItem(item)}
                      className="grid size-6 shrink-0 place-items-center rounded-md text-ink-3 hover:bg-s2 hover:text-ink"
                    >
                      <MoreVertical className="size-3.5" aria-hidden />
                    </button>
                  </div>
                </article>
                )}
              </Fragment>
            );
            })}
          </div>
          </>
        )}
      </div>

      {showScrollTop && (
        <button
          type="button"
          aria-label="Scroll to top"
          onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
          className="fixed bottom-24 right-4 z-30 grid size-11 place-items-center rounded-full bg-ember text-ember-ink shadow-ember transition-transform hover:scale-105 active:scale-95"
        >
          <ArrowUp className="size-5" aria-hidden />
        </button>
      )}

      <Sheet open={!!actionItem} onClose={() => setActionItem(null)} title={actionItem?.name ?? "Item options"} size="sm">
        {actionItem && (
          <div className="space-y-2">
            <p className="text-xs text-ink-3">{formatBytes(actionItem.size)} · {actionItem.album || "Unsorted"} · {actionItem.source === "server" ? "Server" : "Device"}</p>
            {kind === "photo" && (
              <Button block variant="ghost" icon={Tag} onClick={() => { const t = actionItem; setActionItem(null); setTagItemId(t.id); setTagDraft(readMediaTags(t.tags).join(", ")); setTagError(""); }}>Tags</Button>
            )}
            <Button block variant="ghost" icon={Heart} className={actionItem.favorite ? "text-ember" : undefined} onClick={() => { const t = actionItem; setActionItem(null); void update({ ...t, favorite: !t.favorite }); }}>
              {actionItem.favorite ? "Unfavorite" : "Favorite"}
            </Button>
            <Button block variant="ghost" icon={Folder} onClick={() => { const t = actionItem; setActionItem(null); setEditingAlbum(t); setAlbumName(t.album); }}>Album</Button>
            {actionItem.source === "server" && (
              <>
              <Button block variant="ghost" icon={Share2} onClick={() => { const t = actionItem; setActionItem(null); navigate(`/share?media=${encodeURIComponent(t.id)}`); }}>Share</Button>
              <Button block variant="secondary" icon={Download} onClick={() => {
                const t = actionItem; setActionItem(null);
                const direct = safeMediaUrl(t);
                if (!direct) return;
                void fetch(direct, { credentials: "same-origin" })
                  .then(r => { if (!r.ok) throw new Error("Offline save failed"); return r.blob(); })
                  .then(blob => importFiles([new File([blob], t.name, { type: blob.type || "application/octet-stream" })]))
                  .catch(() => {});
              }}>Save offline</Button>
              </>
            )}
            <Button block variant="ghost" icon={Download} onClick={() => {
              const t = actionItem; setActionItem(null);
              const direct = safeMediaUrl(t);
              const url = direct ?? URL.createObjectURL(t.file);
              const link = document.createElement("a");
              link.href = url; link.download = t.name; link.click();
              if (!direct) setTimeout(() => URL.revokeObjectURL(url), 30000);
            }}>Download</Button>
            {actionItem.source !== "server" && (
              <Button block variant="danger" icon={Trash2} onClick={() => { const t = actionItem; setActionItem(null); setRemoving(t); }}>
                {actionItem.temporary ? "Close temporary file" : "Remove copy"}
              </Button>
            )}
          </div>
        )}
      </Sheet>

      <Sheet open={duplicateOpen} onClose={() => { cancelDuplicateScan(); setDuplicateBusy(false); setDuplicateResult(null); setDuplicateOpen(false); }} title="Duplicate photos" size="sm">
        <p className="mb-4 text-sm text-ink-3">Compares the currently filtered imported photos using SHA-256 locally. Server files are excluded. Nothing is uploaded or removed. Limits: 500 photos, 32 MiB per file and 256 MiB total. Different encodings or edits are not visual duplicates.</p>
        {duplicateBusy && <p role="status">Comparing imported photos…</p>}
        {duplicateError && <p role="alert" className="text-danger">{duplicateError}</p>}
        {duplicateResult && <div className="space-y-3"><p className="text-sm">Compared {duplicateResult.scanned} imported photos. Skipped {duplicateResult.skipped} files larger than 32 MiB.</p>{duplicateResult.groups.length === 0 ? <p>No matching file hashes in this scan.</p> : <><p>{duplicateResult.groups.length} matching groups</p>{duplicateResult.groups.map(group => <article key={group[0].id} className="space-y-2 rounded-xl bg-s2 p-3 hairline"><p className="text-sm font-semibold">{group.length} copies with matching SHA-256</p><ul className="space-y-1 text-sm text-ink-3">{group.map(item => <li className="break-words" key={item.id}>{item.name}</li>)}</ul></article>)}</>}</div>}
      </Sheet>
      <Sheet open={!!taggedItem} onClose={() => { if (!tagBusy) setTagItemId(null); }} title="Photo tags" description={taggedItem?.name} size="sm">
        <p className="mb-4 text-sm text-ink-3">Tags stay in this browser, scoped to your account. Server files remain unchanged. Up to 20 tags, 40 characters each. Search matches names, albums and tags.</p>
        <p className="mb-4 break-words text-sm">Saved tags: {readMediaTags(taggedItem?.tags).join(", ") || "None"}</p>
        <form className="space-y-4" onSubmit={async event => { event.preventDefault(); if (!taggedItem || tagSaving.current) return; let tags: string[]; try { tags = parseMediaTags(tagDraft); } catch (error) { setTagError(error instanceof Error ? error.message : "Invalid tags"); return; } tagSaving.current = true; setTagBusy(true); setTagError(""); try { await update({ ...taggedItem, tags }); } catch (error) { setTagError(error instanceof Error ? error.message : "Could not save tags"); } finally { tagSaving.current = false; setTagBusy(false); } }}>
          <TextField label="Tags (comma-separated)" value={tagDraft} maxLength={1000} disabled={tagBusy} onChange={event => setTagDraft(event.target.value)} />
          <Button type="submit" variant="primary" block disabled={tagBusy}>{tagBusy ? "Saving tags…" : "Save tags"}</Button>
          {(tagError || error) && <p role="alert" className="text-danger">{tagError || error}</p>}
        </form>
      </Sheet>
      <Sheet open={managePlaylist} onClose={() => { setManagePlaylist(false); setDeletePlaylist(false); }} title="Manage playlist" size="sm">
        <form className="space-y-4" onSubmit={event => {
          event.preventDefault(); if (!playlist) return; try {
            const name = playlistName.trim(); if (!name) throw new Error("Use a playlist name");
            if (playlists.some(row => row.id !== playlist.id && row.kind === kind && row.name.toLowerCase() === name.toLowerCase())) throw new Error("That playlist name already exists");
            const next = playlists.map(row => row.id === playlist.id ? { ...row, name } : row); localStorage.setItem(playlistKey, JSON.stringify(next)); setPlaylists(next); setManagePlaylist(false); setPlaylistError("");
          } catch (error) { setPlaylistError(error instanceof Error ? error.message : "Could not rename playlist"); }
        }}>
          <TextField label="Playlist name" value={playlistName} onChange={event => setPlaylistName(event.target.value)} maxLength={80} required />
          <Button type="submit" variant="primary" block disabled={!playlistName.trim()}>Rename playlist</Button>
          <Button variant="ghost" block onClick={() => setDeletePlaylist(true)}>Delete playlist</Button>
          {deletePlaylist && <div className="space-y-3 rounded-xl bg-s2 p-4 hairline"><p className="text-sm text-ink-2">Only this playlist is removed. Its files remain in your libraries.</p><Button variant="danger" onClick={() => { try { const next = playlists.filter(row => row.id !== playlistId); localStorage.setItem(playlistKey, JSON.stringify(next)); setPlaylists(next); setPlaylistId(""); setManagePlaylist(false); setDeletePlaylist(false); setPlaylistError(""); } catch { setPlaylistError("Could not remove the playlist"); } }}>Confirm playlist deletion</Button></div>}
          {playlistError && <p role="alert" className="text-danger">{playlistError}</p>}
        </form>
        <div className="mt-5 space-y-3">
          <h3 className="font-semibold">Playlist items · {memberIds.length}/1000</h3>
          <p className="text-xs text-ink-3">Changes are staged until you save. Removing an item here keeps its media file.</p>
          <div className="max-h-64 space-y-2 overflow-y-auto">{memberIds.map((id, index) => <article key={id} className="rounded-xl bg-s2 p-3 hairline"><p className="mb-2 break-words text-sm">{index + 1}. {all.find(item => item.id === id)?.name ?? "Unavailable library item"}</p><div className="flex flex-wrap gap-2"><Button size="sm" variant="ghost" aria-label={`Move item ${index + 1} up`} disabled={index === 0} onClick={() => setMemberIds(ids => movePlaylistItem(ids, index, -1))}>Up</Button><Button size="sm" variant="ghost" aria-label={`Move item ${index + 1} down`} disabled={index === memberIds.length - 1} onClick={() => setMemberIds(ids => movePlaylistItem(ids, index, 1))}>Down</Button><Button size="sm" variant="ghost" aria-label={`Remove item ${index + 1} from playlist`} onClick={() => setMemberIds(ids => ids.filter(value => value !== id))}>Remove</Button></div></article>)}</div>
          <SearchField value={memberQuery} onChange={setMemberQuery} placeholder="Find media to add" />
          <div className="max-h-48 space-y-2 overflow-y-auto">{all.filter(item => !memberIds.includes(item.id) && item.name.toLowerCase().includes(memberQuery.toLowerCase())).slice(0, 100).map(item => <div key={item.id} className="flex items-center gap-3 rounded-xl bg-s2 p-3"><p className="min-w-0 flex-1 break-words text-sm">{item.name}</p><Button size="sm" disabled={memberIds.length >= 1000} aria-label={`Add ${item.name} to playlist`} onClick={() => setMemberIds(ids => [...ids, item.id])}>Add</Button></div>)}</div>
          <p className="text-xs text-ink-3">Shows up to 100 matching available items. Search to narrow results.</p>
          <Button variant="primary" block onClick={() => { try { const next = replacePlaylistItems(playlists, playlistId, memberIds); localStorage.setItem(playlistKey, JSON.stringify(next)); setPlaylists(next); setManagePlaylist(false); setPlaylistError(""); } catch (error) { setPlaylistError(error instanceof Error ? error.message : "Could not update playlist"); } }}>Save playlist items</Button>
          {user&&/LocatAndroid/.test(navigator.userAgent)&&(
            <div className="space-y-2 rounded-xl bg-s2/70 p-3 hairline">
              <p className="text-xs font-semibold text-ink-2">Android folder sharing</p>
              <div className="flex flex-wrap gap-1.5">{[['choose','Choose folder'],['resume','Resume'],['stop','Stop'],['forget','Forget']].map(([action,text])=><Button key={action} size="sm" variant="ghost" onClick={()=>{setMenuOpen(false);location.assign('locat-action://library?action='+action+'&account='+encodeURIComponent(user.id));}}>{text}</Button>)}</div>
            </div>
          )}
        </div>
      </Sheet>
      <Sheet open={playlistSheet} onClose={() => setPlaylistSheet(false)} title="Save media playlist" description={`${list.length} items from your current results. No files are copied.`} size="sm">
        <form className="space-y-4" onSubmit={event => { event.preventDefault(); try { const next = addPlaylist(playlists, playlistName, kind, list.map(item => item.id)); localStorage.setItem(playlistKey, JSON.stringify(next)); setPlaylists(next); setPlaylistName(""); setPlaylistSheet(false); setPlaylistError(""); } catch (error) { setPlaylistError(error instanceof Error ? error.message : "Could not save playlist"); } }}>
          <TextField label="Playlist name" value={playlistName} onChange={event => setPlaylistName(event.target.value)} maxLength={80} required />
          <Button type="submit" variant="primary" block disabled={!playlistName.trim() || !list.length}>Save playlist</Button>
          {playlistError && <p role="alert" className="text-danger">{playlistError}</p>}
        </form>
      </Sheet>
      <Sheet open={!!editingAlbum} onClose={() => setEditingAlbum(null)} title="Move to album" description={editingAlbum?.name} size="sm">
        <form className="space-y-4" onSubmit={event => { event.preventDefault(); if (editingAlbum && albumName.trim()) { void update({ ...editingAlbum, album: albumName.trim() }); setEditingAlbum(null); } }}>
          <TextField label="Album name" value={albumName} onChange={event => setAlbumName(event.target.value)} maxLength={80} required />
          <Button type="submit" variant="primary" block disabled={!albumName.trim()}>Save album</Button>
        </form>
      </Sheet>
      <Sheet open={!!removing} onClose={() => setRemoving(null)} title={removing?.temporary ? "Close temporary file?" : "Remove browser copy?"} description={removing?.name} size="sm">
        <p className="mb-5 text-sm text-ink-2">{removing?.temporary ? "This closes the session-only file reference. Your original file is unaffected." : "This removes the imported copy from this browser. Your original file is unaffected."}</p>
        <div className="flex gap-3"><Button variant="ghost" onClick={() => setRemoving(null)}>Cancel</Button><Button variant="danger" onClick={() => { if (removing) void remove(removing.id); setRemoving(null); }}>{removing?.temporary ? "Close temporary file" : "Remove browser copy"}</Button></div>
      </Sheet>
    </Screen>
  );
}

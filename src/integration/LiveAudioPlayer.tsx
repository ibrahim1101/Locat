import {Spectrum} from './Spectrum';
import {trackArt} from './trackArt';
import { ChevronLeft, MoreVertical, Music2, Play, Pause, Repeat, SlidersHorizontal, SkipBack, SkipForward, Volume2, VolumeX, FileText } from "lucide-react";
import { activeLyricIndex, parseLrc, type LyricLine } from "../lib/lrcLyrics";
import { safeMediaUrl } from "./mediaSource";
import { useLiveMedia } from './liveMedia';
import { useEffect, useRef, useState } from "react";
import { nextMusicIndex } from "../lib/musicQueue";
import { Badge, Button, IconButton, Sheet, Slider, cn, formatDuration } from "../ui";
import type { LocalMediaItem } from "./localMediaStore";

export function LiveAudioPlayer({ items, initialId, onClose }: { items: LocalMediaItem[]; initialId: string; onClose(): void }) {
  const { update } = useLiveMedia();
  const updateProgress = useRef(update);
  const progress = useRef<{ item: LocalMediaItem; position: number } | null>(null);
  const restoredSource = useRef<string | null>(null);
  useEffect(() => { updateProgress.current = update; }, [update]);
  function saveProgress() { const current = progress.current; if (current) void updateProgress.current({ ...current.item, position: current.position }); }
  useEffect(() => {
    const save = () => { const current = progress.current; if (current) void updateProgress.current({ ...current.item, position: current.position }); };
    const timer = window.setInterval(save, 10000), hidden = () => { if (document.visibilityState === 'hidden') save(); };
    window.addEventListener('pagehide', save); document.addEventListener('visibilitychange', hidden);
    return () => { clearInterval(timer); window.removeEventListener('pagehide', save); document.removeEventListener('visibilitychange', hidden); save(); };
  }, []);

  const [playback, setPlayback] = useState({ playing: false, position: 0, duration: 0, volume: 1, muted: false });
  const [queueOrder, setQueueOrder] = useState<string[]>(() => items.map(x => x.id));
  const orderedItems = queueOrder
    .map(qid => items.find(x => x.id === qid))
    .filter((x): x is LocalMediaItem => Boolean(x))
    .concat(items.filter(x => !queueOrder.includes(x.id)));
  const [id, setId] = useState(initialId);
  const item = orderedItems.find(item => item.id === id);
  const audio = useRef<HTMLAudioElement>(null);
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState<"off" | "all" | "one">("off");
  const [lyricsState, setLyricsState] = useState<{ id: string; lines: LyricLine[] }>({ id: "", lines: [] });
  const lyrics = lyricsState.id === id ? lyricsState.lines : [];
  useEffect(() => {
    if (!item || item.source !== "server" || !/^server:[0-9a-f]{64}$/.test(item.id)) return;
    let active = true;
    void fetch(`/api/media/lyrics/${item.id.slice(7)}`, { credentials: "same-origin" })
      .then(r => r.ok ? r.json() as Promise<{ lyrics?: string }> : null)
      .then(d => { if (active && d?.lyrics) setLyricsState({ id: item.id, lines: parseLrc(d.lyrics) }); })
      .catch(() => {});
    return () => { active = false; };
  }, [item]);
  const [sleepMode, setSleepMode] = useState<"off" | "15" | "30" | "60" | "end">("off");
  const [sleepEndsAt, setSleepEndsAt] = useState<number | null>(null);
  const [rate,setRate]=useState(()=>Number(localStorage.getItem('music.rate'))||1);
  const [crossfade, setCrossfade] = useState(()=>localStorage.getItem('music.fade')==='1');
  const hue=Array.from(item?.name??"").reduce((n,c)=>(n*31+c.charCodeAt(0))%360,0);
  useEffect(()=>{if(audio.current)audio.current.playbackRate=rate;localStorage.setItem('music.rate',String(rate));},[rate]);
  useEffect(()=>{localStorage.setItem('music.fade',crossfade?'1':'0');if(!crossfade&&audio.current)audio.current.volume=playback.volume;},[crossfade,playback.volume]);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<"none" | "lyrics" | "queue">("none");
  useEffect(() => {
    if (!sleepEndsAt) return;
    const ms = Math.max(0, sleepEndsAt - Date.now());
    const t = window.setTimeout(() => {
      audio.current?.pause();
      setSleepMode("off");
      setSleepEndsAt(null);
    }, ms);
    return () => window.clearTimeout(t);
  }, [sleepEndsAt]);
  const [error, setError] = useState("");
  const [source, setSource] = useState<{ id: string; url: string } | null>(null);
  const url = source?.id === id ? source.url : '';
  const [art,showArt]=useState<{url:string;image:string}>();
  useEffect(()=>{
    if(!url)return;
    let image='';
    const abort=new AbortController();
    const limit=1024*1024;
    void fetch(url,{headers:{Range:'bytes=0-'+(limit-1)},signal:abort.signal}).then(async response=>{
      if(!response.ok||!response.body)return;
      const reader=response.body.getReader(),bytes=new Uint8Array(limit);
      let used=0;
      try{
        while(used<limit){
          const {done,value}=await reader.read();if(done)break;
          bytes.set(value.subarray(0,limit-used),used);used+=Math.min(value.length,limit-used);
          if(used>=10&&(bytes[0]!==73||bytes[1]!==68||bytes[2]!==51))return;
        }
        const blob=trackArt(bytes.subarray(0,used));
        if(blob&&!abort.signal.aborted){image=URL.createObjectURL(blob);showArt({url,image});}
      }finally{void reader.cancel().catch(()=>{});}
    }).catch(()=>{});
    return()=>{abort.abort();if(image)URL.revokeObjectURL(image);};
  },[url]);
  const file = item?.file;
  const streamUrl = item ? safeMediaUrl(item) : null;

  useEffect(() => {
    if (!file) return;
    const nextUrl = streamUrl ?? URL.createObjectURL(file);
    const timer = setTimeout(() => setSource({ id, url: nextUrl }), 0);
    return () => { clearTimeout(timer); if (!streamUrl) URL.revokeObjectURL(nextUrl); };
  }, [file, streamUrl, id]);

  useEffect(() => {
    const ms = typeof navigator !== "undefined" ? navigator.mediaSession : undefined;
    if (!ms || !item) return;
    try {
      if (typeof MediaMetadata !== "undefined") {
        ms.metadata = new MediaMetadata({
          title: item.name,
          artist: "Locat Music",
          album: item.album ?? "Library",
        });
      }
      ms.setActionHandler("play", () => { void audio.current?.play().catch(() => {}); });
      ms.setActionHandler("pause", () => { audio.current?.pause(); });
    } catch {
      /* ignore unsupported MediaSession handlers */
    }
    const bridge = (window as { LocatMedia?: { update(title: string, artist: string, playing: boolean): void } }).LocatMedia;
    bridge?.update(item.name.replace(/\.[^.]+$/, ""), item.album || "Locat Music", playback.playing);
  }, [item, playback.playing]);

  useEffect(() => {
    const onMediaAction = (e: Event) => {
      const action = (e as CustomEvent<string>).detail;
      if (action === "toggle") {
        const el = audio.current;
        if (!el) return;
        if (el.paused) void el.play().catch(err => setError(err.message));
        else el.pause();
      } else if (action === "next") {
        const nextIndex = nextMusicIndex(Math.max(0, orderedItems.findIndex(x => x.id === id)), orderedItems.length, repeat, shuffle);
        if (nextIndex !== null) setId(orderedItems[nextIndex].id);
      }
    };
    window.addEventListener("locat-media-action", onMediaAction);
    return () => window.removeEventListener("locat-media-action", onMediaAction);
  }, [id, orderedItems, repeat, shuffle]);

  useEffect(() => {
    const element = audio.current;
    return () => {
      element?.pause();
      element?.removeAttribute("src");
      element?.load();
    };
  }, []);

  // OS MediaSession / lock-screen / hardware media keys
  useEffect(() => {
    if (!item || typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({ title: item.name, artist: item.album || "Locat Music", album: item.source === "server" ? "Locat Server" : "This device" });
      navigator.mediaSession.setActionHandler("play", () => { void audio.current?.play().catch(() => {}); });
      navigator.mediaSession.setActionHandler("pause", () => { audio.current?.pause(); });
      navigator.mediaSession.setActionHandler("previoustrack", () => {
        const el = audio.current;
        if (el) el.currentTime = 0;
      });
    } catch { /* unsupported browser */ }
    return () => {
      try {
        navigator.mediaSession.setActionHandler("play", null);
        navigator.mediaSession.setActionHandler("pause", null);
        navigator.mediaSession.setActionHandler("previoustrack", null);
      } catch { /* unsupported browser */ }
    };
  }, [item]);

  function next(automatic = false) {
    if (automatic && sleepMode === "end") {
      audio.current?.pause();
      setSleepMode("off");
      setSleepEndsAt(null);
      return;
    }
    const index = items.findIndex(item => item.id === id);
    const target = nextMusicIndex(index, items.length, !automatic && repeat === 'one' ? 'off' : repeat, shuffle);
    if (target !== null) {
      if (target === index && audio.current) {
        audio.current.currentTime = 0;
        void audio.current.play().catch(error => setError(error.message));
      } else { saveProgress(); progress.current = null; setError(''); setId(items[target].id); }
    }
  }

  function previous() {
    const element = audio.current, index = items.findIndex(item => item.id === id);
    if (!element || index < 0) return;
    if (element.currentTime > 3 || index === 0 && repeat !== 'all') {
      element.currentTime = 0;
      progress.current = { item: items[index], position: 0 };
      saveProgress();
      setPlayback(old => ({ ...old, position: 0 }));
      return;
    }
    saveProgress(); progress.current = null; setError(''); setId(items[index > 0 ? index - 1 : items.length - 1].id);
  }

  const active = activeLyricIndex(lyrics, playback.position);
  function seekLyric(seconds:number){if(audio.current)audio.current.currentTime=seconds;}
  if (!item) return null;

  return (
    <section style={{backgroundImage:`radial-gradient(ellipse at 20% 0%,hsl(${hue} 75% 53%/.32),transparent 68%),radial-gradient(ellipse at 90% 35%,hsl(${hue+70} 85% 48%/.19),transparent 65%)`}} className="relative flex min-h-full flex-col justify-between overflow-y-auto bg-canvas p-5 sm:p-8 animate-rise" aria-label="Music player">
      <div className="pointer-events-none absolute -right-20 -top-24 size-72 rounded-full bg-ember/14 blur-[90px]" aria-hidden />
      <audio crossOrigin="anonymous"
        ref={audio}
        src={url || undefined}
        className="hidden"
        onPlay={() => setPlayback(old => ({ ...old, playing: true }))}
        onPause={() => { setPlayback(old => ({ ...old, playing: false })); saveProgress(); }}
        onTimeUpdate={event => {
          const element = event.currentTarget;
          const position = element.currentTime;
          if (!url || !Number.isFinite(position)) return;
          const dur = Number.isFinite(element.duration) ? element.duration : 0;
          if (crossfade && dur > 6 && position >= dur - 3) {
            element.volume = playback.volume * Math.max(0.05, (dur - position) / 3);
          } else if (crossfade && element.volume !== playback.volume) {
            element.volume = playback.volume;
          }
          progress.current = { item, position };
          setPlayback(old => ({ ...old, position }));
        }}
        onLoadedMetadata={event => {
          const element = event.currentTarget, duration = element.duration; element.playbackRate=rate;element.volume=playback.volume;
          if (!url) return;
          if (restoredSource.current !== url) {
            restoredSource.current = url;
            element.currentTime = Number.isFinite(item.position) && item.position >= 0 && item.position < duration - 0.1 ? item.position : 0;
            void element.play().catch(error => {
              if (audio.current === element && element.getAttribute("src") === url) setError(error.message);
            });
          }
          setPlayback(old => ({ ...old, position: element.currentTime, duration: Number.isFinite(duration) ? duration : 0 }));
        }}
        onEnded={() => { progress.current = { item, position: 0 }; saveProgress(); next(true); }}
        onError={() => setError("This audio format cannot be decoded by this browser.")}
      />

      <div className="relative mx-auto w-full max-w-md space-y-6 py-2">
        <div className="flex items-center justify-between gap-2">
          <Button variant="ghost" size="sm" icon={ChevronLeft} onClick={() => { saveProgress(); onClose(); }}>Library</Button>
          <Badge tone="ember" dot={playback.playing}>{playback.playing ? "Now playing" : "Ready"}</Badge>
          <IconButton icon={MoreVertical} label="Music options" size="sm" onClick={() => setOptionsOpen(true)} />
        </div>

        {/* Apple Music Artwork Card */}
        <div style={{backgroundImage:`radial-gradient(circle at 75% 20%,hsl(${hue+55} 90% 74%),transparent 65%),linear-gradient(135deg,hsl(${hue} 60% 45%),hsl(${hue+95} 72% 15%))`,transform:playback.playing?'scale(1)':'scale(.91)'}} className="mx-auto flex aspect-square w-[min(76vw,34dvh)] transition-transform duration-500 max-w-full flex-col items-center justify-center rounded-[2rem] bg-gradient-to-br from-ember/30 via-s2 to-s1 shadow-[0_24px_48px_-16px_rgba(0,0,0,0.85)] hairline sm:w-80">
          {art&&art.url===url?<img className="size-full rounded-[2rem] object-cover" alt="Album artwork" src={art.image}/>:playback.playing ? (
            <div className="flex h-12 items-end gap-1.5" aria-hidden>
              <span className="w-1.5 rounded-full bg-ember animate-eq" style={{ height: "100%", animationDelay: "0s" }} />
              <span className="w-1.5 rounded-full bg-ember animate-eq" style={{ height: "100%", animationDelay: "0.2s" }} />
              <span className="w-1.5 rounded-full bg-ember animate-eq" style={{ height: "100%", animationDelay: "0.4s" }} />
              <span className="w-1.5 rounded-full bg-ember animate-eq" style={{ height: "100%", animationDelay: "0.1s" }} />
            </div>
          ) : (
            <Music2 className="size-16 text-ember/90" aria-hidden />
          )}
        </div>

        {/* Title & Album */}
        <div className="space-y-1 text-center">
          <h2 className="truncate text-xl font-extrabold tracking-tight text-ink">{item.name}</h2>
          <p className="truncate text-xs font-medium text-ink-3">{item.album} · {item.source === "server" ? "Server" : "Device"}</p>
        </div>

        <Spectrum audio={audio}/>
        {/* Scrubber */}
        <div className="space-y-1.5">
          <Slider
            disabled={playback.duration <= 0}
            label="Audio seek"
            min={0}
            max={Math.max(1, playback.duration)}
            value={playback.position}
            onChange={position => { if (audio.current) audio.current.currentTime = position; }}
          />
          <div className="flex items-center justify-between font-mono text-[11px] tabular text-ink-3">
            <span>{formatDuration(playback.position)}</span>
            <span>-{formatDuration(Math.max(0, playback.duration - playback.position))}</span>
          </div>
        </div>

        {/* Apple Music Transport Controls */}
        <div className="flex items-center justify-center gap-3">
          <Button size="sm" variant={shuffle ? "secondary" : "ghost"} onClick={() => setShuffle(s => !s)}>Shuffle</Button>
          <Button size="sm" variant="secondary" icon={SkipBack} aria-label="Previous" onClick={previous} />
          <Button
            variant="primary"
            className="size-14 rounded-full p-0 shadow-ember"
            aria-label={playback.playing ? "Pause" : "Play"}
            onClick={() => {
              const element = audio.current;
              if (!element) return;
              if (element.paused) void element.play().catch(err => setError(err.message));
              else element.pause();
            }}
          >
            {playback.playing ? <Pause className="size-6 fill-current" /> : <Play className="ml-0.5 size-6 fill-current" />}
          </Button>
          <Button size="sm" variant="secondary" icon={SkipForward} aria-label="Next" onClick={() => next()} />
          <Button size="sm" variant={repeat === "off" ? "ghost" : "secondary"} icon={Repeat} onClick={() => setRepeat(old => old === "off" ? "all" : old === "all" ? "one" : "off")}>
            Repeat: {repeat}
          </Button>
        </div>

        {/* Clean Volume & Quick Drawer Bar */}
        <div className="space-y-3 rounded-2xl bg-s1/80 px-4 py-3 hairline">
          <div className="flex items-center gap-3">
            <button
              type="button"
              aria-label={playback.muted ? "Unmute" : "Mute"}
              className="text-ink-3 hover:text-ink"
              onClick={() => {
                if (audio.current) {
                  audio.current.muted = !audio.current.muted;
                  setPlayback(old => ({ ...old, muted: audio.current!.muted }));
                }
              }}
            >
              {playback.muted ? <VolumeX className="size-4" /> : <Volume2 className="size-4" />}
            </button>
            <div className="min-w-0 flex-1">
              <Slider label="Music volume" min={0} max={1} step={0.05} value={playback.volume} onChange={volume => { if (audio.current) audio.current.volume = volume; setPlayback(old => ({ ...old, volume })); }} />
            </div>
          </div>
          <div className="flex items-center justify-center gap-2">
            <Button size="sm" variant={drawerTab === "lyrics" ? "secondary" : "ghost"} icon={FileText} onClick={() => setDrawerTab(t => t === "lyrics" ? "none" : "lyrics")}>
              Lyrics{lyrics.length > 0 ? ` (${lyrics.length})` : ""}
            </Button>
            {orderedItems.length > 1 && (
              <Button size="sm" variant={drawerTab === "queue" ? "secondary" : "ghost"} onClick={() => setDrawerTab(t => t === "queue" ? "none" : "queue")}>
                Up Next ({orderedItems.length})
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={() => setOptionsOpen(true)}>Settings</Button>
          </div>
        </div>

        <Sheet open={optionsOpen} onClose={() => setOptionsOpen(false)} title="Music settings & library" size="sm">
          <label className="mb-4 flex items-center justify-between font-semibold">Playback speed<select className="premium-select" value={rate} onChange={e=>setRate(Number(e.target.value))}>{[.5,.75,1,1.25,1.5,1.75,2].map(n=><option key={n} value={n}>{n}×</option>)}</select></label>
          <div className="space-y-3">
            <a href="/equalizer" className="flex min-h-11 items-center gap-2 rounded-xl bg-s2 px-4 text-sm font-semibold text-ink transition-colors hover:bg-s3"><SlidersHorizontal size={16} aria-hidden="true" />Open Equalizer</a>
            <Button block variant="ghost" onClick={() => { setOptionsOpen(false); saveProgress(); onClose(); }}>Browse Library, Playlists &amp; Favorites</Button>
            <Button block variant={crossfade ? "primary" : "secondary"} onClick={() => setCrossfade(c => !c)}>
              {crossfade ? "Fade out: 3s (On)" : "Fade out: Off"}
            </Button>
            <label className="block text-xs font-semibold text-ink-2">
              Sleep timer
              <select
                aria-label="Sleep timer"
                value={sleepMode}
                onChange={e => {
                  const v = e.target.value as typeof sleepMode;
                  setSleepMode(v);
                  setSleepEndsAt(v === "15" || v === "30" || v === "60" ? Date.now() + Number(v) * 60_000 : null);
                }}
                className="premium-select mt-1 w-full"
              >
                <option value="off">Sleep: Off</option>
                <option value="15">Sleep: 15 minutes</option>
                <option value="30">Sleep: 30 minutes</option>
                <option value="60">Sleep: 60 minutes</option>
                <option value="end">Sleep: End of track</option>
              </select>
            </label>
          </div>
        </Sheet>

        {drawerTab === "lyrics" && (
          <div className="rounded-2xl bg-s1/75 p-4 hairline" aria-label="Synchronized lyrics">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-ink-3">Lyrics</span>
              <div className="flex items-center gap-2">
                <label className="cursor-pointer text-xs font-semibold text-ember hover:underline">
                  Load .lrc
                  <input type="file" accept=".lrc,text/plain" aria-label="Load synchronized LRC lyrics" className="sr-only" onChange={async e => { const f = e.target.files?.[0]; e.target.value = ""; if (f && f.size <= 512 * 1024) setLyricsState({ id, lines: parseLrc(await f.text()) }); }} />
                </label>
                {lyrics.length > 0 && <Button size="sm" variant="ghost" onClick={() => setLyricsState({ id, lines: [] })}>Clear</Button>}
              </div>
            </div>
            {lyrics.length === 0 ? (
              <p className="py-3 text-center text-xs text-ink-3">No .lrc file found next to this track. Tap Load .lrc to attach one.</p>
            ) : (
                <div className="relative max-h-40 space-y-1.5 overflow-y-auto text-center">
                  {lyrics.map((line, i) => (
                    <button type="button" onClick={()=>seekLyric(line.timeSec)} ref={node=>{if(node&&i===active&&node.parentElement)node.parentElement.scrollTop=node.offsetTop-52;}} key={`${line.timeSec}-${i}`} className={cn("block w-full text-sm transition-colors", i === active ? "font-bold text-ember" : "text-ink-3")}>
                      {line.text}
                    </button>
                  ))}
                </div>
            )}
          </div>
        )}

        {drawerTab === "queue" && orderedItems.length > 1 && (
          <div className="rounded-2xl bg-s1/75 p-4 hairline">
            <p className="mb-2 text-xs font-bold uppercase tracking-wider text-ink-3">Up Next Queue ({orderedItems.length})</p>
            <div className="max-h-40 space-y-1.5 overflow-y-auto">
              {orderedItems.slice(0, 15).map((qItem, idx) => (
                <div key={qItem.id} className="flex items-center justify-between gap-2 rounded-lg bg-s2/60 px-2.5 py-1.5 text-xs">
                  <button type="button" onClick={() => setId(qItem.id)} className={cn("min-w-0 flex-1 truncate text-left font-medium", qItem.id === id ? "font-bold text-ember" : "text-ink-2")}>
                    {idx + 1}. {qItem.name}
                  </button>
                  <div className="flex shrink-0 items-center gap-1">
                    {idx > 0 && (
                      <button type="button" aria-label="Move up" onClick={() => {
                        const arr = orderedItems.map(x => x.id);
                        [arr[idx - 1], arr[idx]] = [arr[idx], arr[idx - 1]];
                        setQueueOrder(arr);
                      }} className="rounded bg-s1 px-1.5 py-0.5 text-[11px] text-ink-3 hover:text-ink">↑</button>
                    )}
                    {idx < orderedItems.length - 1 && (
                      <button type="button" aria-label="Move down" onClick={() => {
                        const arr = orderedItems.map(x => x.id);
                        [arr[idx + 1], arr[idx]] = [arr[idx], arr[idx + 1]];
                        setQueueOrder(arr);
                      }} className="rounded bg-s1 px-1.5 py-0.5 text-[11px] text-ink-3 hover:text-ink">↓</button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {error && <p role="alert" className="rounded-xl bg-danger/10 px-4 py-3 text-sm text-danger hairline">{error}</p>}
      </div>
    </section>
  );
}

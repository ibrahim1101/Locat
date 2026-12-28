import { safeRandomUuid } from "../lib/uuid";
import { LocalSubtitleTrack } from "./LocalSubtitleTrack";
import { mediaIdFromStreamUrl, startHlsSession, stopHlsSession } from "./cinemaHlsClient";
import { CONVERSION_HEIGHTS, deliveryUrl, nativeHlsSupported, type ConversionHeight, type DeliveryMode, type MediaProbe } from "./cinemaDelivery";
import { Button, Sheet } from "../ui";
import { readSubtitle } from "./subtitles";
import { inspectMedia } from "./mediaInspection";
import { safeMediaUrl } from "./mediaSource";
import { useCallback, useEffect, useRef, useState } from "react";
import type { PlaybackView, VideoItemView } from "../contracts";
import { PlayerChrome } from "../screens/cinema/VideoPlayer";
import { useLiveMedia } from "./liveMedia";
import type { LocalMediaItem } from "./localMediaStore";
export function LiveVideoPlayer({ item, onClose, onEnded, autoStart = false }: { item: LocalMediaItem; onClose(): void; onEnded?(): void; autoStart?: boolean }) {
  const [initialMode] = useState<DeliveryMode>(() => safeMediaUrl(item) && ["remux", "transcode"].includes(item.playbackMode ?? "") ? item.playbackMode! : "direct");
  const [maxHeight,setMaxHeight]=useState<ConversionHeight>(()=>CONVERSION_HEIGHTS.includes(item.playbackHeight as ConversionHeight)?item.playbackHeight!:1080);
  const [selectedMaxHeight,setSelectedMaxHeight]=useState<ConversionHeight>(maxHeight);
  const initialStart = initialMode === "transcode" && Number.isFinite(item.position) ? Math.max(0, Math.min(86400, Math.floor(item.position))) : 0;
  const initialAudio = Number.isSafeInteger(item.playbackAudio) && item.playbackAudio! >= 0 && item.playbackAudio! <= 999 ? item.playbackAudio! : null;
  const playAfterLoad=useRef<boolean|null>(null);
  const loadedPlayback=useRef(false);
  const [nativeSize,setNativeSize]=useState({width:0,height:0});
  const inspectControl=useRef<AbortController|null>(null);
  useEffect(()=>()=>inspectControl.current?.abort(),[]);
  const [delivery, setDelivery] = useState<DeliveryMode>(initialMode);
  const [startSeconds,setStartSeconds]=useState(initialStart);
  const switchingSource=useRef(false);
  const seekTimer = useRef<number | null>(null);
  const cancelSeek = useCallback(() => {
    if (seekTimer.current !== null) window.clearTimeout(seekTimer.current);
    seekTimer.current = null;
  }, []);
  useEffect(() => cancelSeek, [cancelSeek]);
  const loadedPosition=useRef(false);
  const directPosition=useRef<number|null>(null);
  const startRef=useRef(initialStart);
  const [selectedAudioIndex, setSelectedAudioIndex] = useState<number | null>(initialAudio);
  const [audioIndex, setAudioIndex] = useState<number | null>(initialAudio);
  const [probe, setProbe] = useState<MediaProbe | null>(null);
  const [compatibility, setCompatibility] = useState(false);
  const [compatibilityError, setCompatibilityError] = useState("");
  const [partyCode, setPartyCode] = useState("");
  const [partyRole, setPartyRole] = useState<"none" | "host" | "guest">("none");
  const [partyInput, setPartyInput] = useState("");
  const [subOffsetSec, setSubOffsetSec] = useState(0);
  const [subFontSize, setSubFontSize] = useState<"sm" | "md" | "lg">("md");
  const nudgeSubtitles = (delta: number) => {
    const el = container.current?.querySelector("video") ?? null;
    const track = el?.textTracks?.[0];
    if (track?.cues) {
      for (let i = 0; i < track.cues.length; i++) {
        const cue = track.cues[i] as VTTCue;
        cue.startTime = Math.max(0, cue.startTime + delta);
        cue.endTime = Math.max(cue.startTime + 0.2, cue.endTime + delta);
      }
    }
    setSubOffsetSec(old => Number((old + delta).toFixed(1)));
  };
  useEffect(() => {
    if (partyRole === "none" || !partyCode) return;
    if (partyRole === "host") {
      const t = window.setInterval(() => {
        const el = container.current?.querySelector("video") ?? null;
        if (!el) return;
        void fetch("/api/watch-party", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code: partyCode, mediaId: item.id, title: item.name, playing: !el.paused, positionSec: el.currentTime }),
        }).catch(() => {});
      }, 2000);
      return () => window.clearInterval(t);
    }
    const t = window.setInterval(() => {
      void fetch(`/api/watch-party?code=${encodeURIComponent(partyCode)}`, { credentials: "same-origin", cache: "no-store" })
        .then(r => r.ok ? r.json() : null)
        .then((d: { party?: { playing: boolean; positionSec: number } } | null) => {
          const el = container.current?.querySelector("video") ?? null;
          if (!el || !d?.party) return;
          if (Math.abs(el.currentTime - d.party.positionSec) > 2.5) el.currentTime = d.party.positionSec;
          if (d.party.playing && el.paused) void el.play().catch(() => {});
          else if (!d.party.playing && !el.paused) el.pause();
        })
        .catch(() => {});
    }, 2000);
    return () => window.clearInterval(t);
  }, [partyRole, partyCode, item.id, item.name]);
  const [inspecting, setInspecting] = useState(false);
  const { update } = useLiveMedia();
  const video = useRef<HTMLVideoElement|null>(null);
  const [sourceVersion,setSourceVersion]=useState(0);
  const [conversionSession] = useState(() => safeRandomUuid());
  const [hlsActive, setHlsActive] = useState(false);
  const [hlsSessionId, setHlsSessionId] = useState<string | null>(null);
  const [hlsPlaylistUrl, setHlsPlaylistUrl] = useState<string | null>(null);
  const hlsSessionRef = useRef<string | null>(null);
  const hlsStartAbort = useRef<AbortController | null>(null);
  const hlsInstanceRef = useRef<{ destroy(): void } | null>(null);
  const cleanupHls = useCallback(() => {
    hlsStartAbort.current?.abort();
    hlsStartAbort.current = null;
    if (hlsInstanceRef.current) {
      try { hlsInstanceRef.current.destroy(); } catch { /* already destroyed */ }
      hlsInstanceRef.current = null;
    }
    if (hlsSessionRef.current) {
      stopHlsSession(hlsSessionRef.current);
      hlsSessionRef.current = null;
    }
    setHlsSessionId(null);
    setHlsPlaylistUrl(null);
  }, []);
  useEffect(() => () => { cleanupHls(); }, [cleanupHls]);
  const lastProgress=useRef<number|null>(null);
  const bindVideo=useCallback((element:HTMLVideoElement|null)=>{
    const previous=video.current;video.current=element;
    // React development StrictMode detaches and immediately reattaches this ref.
    // Cancel only after confirming the old element was actually replaced/unmounted.
    if(previous&&previous!==element)queueMicrotask(()=>{if(video.current!==previous){previous.pause();previous.removeAttribute('src');previous.load();}});
  },[]);
  const latestItem = useRef(item);
  const saveProgress = useRef(update);
  useEffect(() => { latestItem.current = {...item, playbackMode: delivery, playbackAudio: audioIndex, playbackHeight:maxHeight}; saveProgress.current = update; }, [item, update, delivery, audioIndex, maxHeight]);
  useEffect(() => () => {
    if(lastProgress.current!==null)void saveProgress.current({...latestItem.current,position:lastProgress.current});
  }, []);
  useEffect(() => {
    const save = () => { if(lastProgress.current!==null)void saveProgress.current({...latestItem.current,position:lastProgress.current}); };
    const timer = window.setInterval(save, 10000);
    const hidden = () => { if(document.visibilityState === 'hidden')save(); };
    document.addEventListener('visibilitychange', hidden);window.addEventListener('pagehide', save);
    return () => { clearInterval(timer);document.removeEventListener('visibilitychange',hidden);window.removeEventListener('pagehide',save); };
  }, []);
  const subtitleInput = useRef<HTMLInputElement>(null);
  const subtitleRequest = useRef(0);
  useEffect(()=>()=>{subtitleRequest.current++;},[]);
  const [subtitle, setSubtitle] = useState<{ url: string; name: string } | null>(null);
  const [serverSubtitles, setServerSubtitles] = useState<{ index: number; label: string; language: string }[]>([]);
  const [subtitleSearchOpen, setSubtitleSearchOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [subOffset, setSubOffset] = useState(0);
  const [clipIn, setClipIn] = useState<number | null>(null);
  const [clipOut, setClipOut] = useState<number | null>(null);
  const [abLoop, setAbLoop] = useState(false);
  const [clipBusy, setClipBusy] = useState(false);
  const [editorNote, setEditorNote] = useState("");
  const [subQuery, setSubQuery] = useState(() => item.name
    .replace(/\.[^.]+$/, "")
    .replace(/\b(2160p|1080p|720p|480p|4k|uhd|hdr10\+?|hdr|dv|bluray|bdrip|brrip|web[-.]?dl|webrip|hdtv|x265|x264|hevc|h\.?265|h\.?264|av1|10bit|aac\d*\.?\d*|ac3|dts|truehd|atmos|remux|yts(?:\.[a-z]+)?|rarbg|eztv|yify)\b.*/i, "")
    .replace(/[._-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim() || item.name);
  useEffect(() => () => { if (subtitle) URL.revokeObjectURL(subtitle.url); }, [subtitle]);
  const container = useRef<HTMLDivElement>(null);
  const [url, setUrl] = useState("");
  const [state, setState] = useState<PlaybackView>({ state: "loading", positionSec: 0, durationSec: 1, bufferedSec: 0, rate: 1, muted: false, volume: 1, fit: "contain", subtitles: [], qualities: [{ id: "options", label: "Playback options" }], activeQuality: "options", pip: document.pictureInPictureEnabled ? "available" : "unsupported" });
  const set = (patch: Partial<PlaybackView>) => setState(old => ({ ...old, ...patch }));
  const knownDuration=typeof probe?.durationSeconds==='number'&&Number.isFinite(probe.durationSeconds)&&probe.durationSeconds>0?probe.durationSeconds:null;
  const absolutePosition=(element:HTMLVideoElement)=>Math.max(0,Math.min(element.currentTime+startRef.current,knownDuration??Infinity));
  const detectSidecarSubtitles = useCallback(async () => {
    const mediaId = mediaIdFromStreamUrl(safeMediaUrl(item));
    if (!mediaId) return;
    try {
      const res = await fetch(`/api/media/subtitles/${mediaId}`, { credentials: "same-origin", cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json() as { subtitles?: { index: number; label: string; language: string }[] };
      if (!Array.isArray(data?.subtitles)) return;
      const found = data.subtitles;
      setServerSubtitles(found);
      setState(old => {
        const keepLocal = old.subtitles.filter(t => t.id === "local");
        const autoTracks = found.map(t => ({ id: `server-${t.index}`, label: `${t.label || "Subtitle"}${t.language ? ` (${t.language})` : ""} · Auto` }));
        const nextActive = old.activeSubtitle ?? autoTracks[0]?.id;
        return { ...old, subtitles: [...autoTracks, ...keepLocal], ...(nextActive ? { activeSubtitle: nextActive } : {}) };
      });
    } catch { /* no sidecar subtitles available */ }
  }, [item]);
  const direct = safeMediaUrl(item);
  const isServerStream = Boolean(direct && direct.startsWith("/api/"));
  useEffect(() => {
    if (!isServerStream) return;
    /* subtitle auto-detection runs after inspectMedia */
  }, [isServerStream]);
  useEffect(() => {
    if(initialMode === 'direct' || !isServerStream || !direct)return;
    inspectControl.current?.abort();
    const control = new AbortController();inspectControl.current=control;
    void inspectMedia(direct,control.signal)
      .then(data=>{if(!control.signal.aborted){setProbe(data);void detectSidecarSubtitles();}})
      .catch(error=>{if(!control.signal.aborted)setCompatibilityError(error instanceof Error?error.message:'Inspection failed');});
    return () => control.abort();
  }, [direct, isServerStream, initialMode, detectSidecarSubtitles]);
  const selectedSource = hlsActive ? null : deliveryUrl(item, delivery, audioIndex, startSeconds, maxHeight);
  // Firefox can share an existing media resource for the same URL even across
  // replacement elements. Each conversion restart must own a fresh request.
  const deliverySource = hlsActive ? hlsPlaylistUrl : selectedSource && delivery !== 'direct'
    ? `${selectedSource}&request=${conversionSession}-${sourceVersion}` : selectedSource;
  const selectedAudioCodec=(index:number|null)=>index===null?probe?.audioCodec:probe?.audioTracks.find(track=>track.index===index)?.codec;
  const needsAudioConversion=(index:number|null)=>!!selectedAudioCodec(index)&&!['aac','mp3'].includes(selectedAudioCodec(index)!);
  useEffect(() => { if(hlsActive||deliverySource)return;const next = URL.createObjectURL(item.file); const timer = setTimeout(() => setUrl(next), 0); return () => { clearTimeout(timer); URL.revokeObjectURL(next); }; }, [item.file, deliverySource, hlsActive]);
  useEffect(() => {
    if (!hlsActive || !hlsPlaylistUrl || !hlsSessionId) return;
    const element = video.current;
    if (!element) return;
    let cancelled = false;
    const attach = async () => {
      try {
        const mod = await import("hls.js");
        const Hls = mod.default;
        if (cancelled) return;
        if (Hls.isSupported()) {
          const instance = new Hls({
            enableWorker: true,
            lowLatencyMode: false,
            xhrSetup: (xhr) => { xhr.withCredentials = true; },
          });
          hlsInstanceRef.current = instance;
          instance.on(Hls.Events.ERROR, (_event, data) => {
            if (!data.fatal || cancelled) return;
            instance.destroy();
            if (hlsInstanceRef.current === instance) hlsInstanceRef.current = null;
            set({ state: "error", error: { code: "codec", message: "Adaptive HLS playback encountered a fatal stream error. You can retry with Convert to H.264/AAC (progressive MP4)." } });
          });
          instance.loadSource(hlsPlaylistUrl);
          instance.attachMedia(element);
        } else if (nativeHlsSupported()) {
          element.src = hlsPlaylistUrl;
        } else {
          set({ state: "error", error: { code: "codec", message: "This browser supports neither MediaSource (hls.js) nor native HLS. Use Convert to H.264/AAC (progressive MP4) instead." } });
        }
      } catch {
        if (!cancelled) set({ state: "error", error: { code: "unknown", message: "Could not load HLS playback engine. Try Convert to H.264/AAC (progressive MP4)." } });
      }
    };
    void attach();
    return () => {
      cancelled = true;
      if (hlsInstanceRef.current) {
        try { hlsInstanceRef.current.destroy(); } catch { /* already destroyed */ }
        hlsInstanceRef.current = null;
      }
    };
  }, [hlsActive, hlsPlaylistUrl, hlsSessionId]);
  const metadata: VideoItemView = { id: item.id, title: item.name, source: item.source ?? "device", folder: item.album, durationSec: state.durationSec, sizeBytes: item.size, container: delivery!=="direct"?"MP4":probe?.container ?? item.name.split(".").at(-1) ?? "", videoCodec: delivery==="transcode"?"h264":probe?.videoCodec ?? undefined, audioCodec: delivery==="transcode"||(delivery==="remux"&&needsAudioConversion(audioIndex))?"aac":selectedAudioCodec(audioIndex) ?? undefined, width: nativeSize.width || (delivery!=="transcode"?probe?.width:undefined) || undefined, height: nativeSize.height || (delivery!=="transcode"?probe?.height:undefined) || undefined, posterHue: 0, delivery };
  async function perform(operation: () => Promise<void>,element?:HTMLVideoElement) { try { await operation(); } catch (error) { if(element&&video.current!==element)return;set({ state: "error", error: { code: "unknown", message: error instanceof Error ? error.message : "Playback failed" } }); } }
  async function inspect(showDialog=true) {
    if(showDialog)setCompatibility(true); setCompatibilityError("");
    if (!isServerStream || !direct) { if(showDialog)setCompatibilityError("This file was opened directly from your device. To convert unsupported codecs with FFmpeg or auto-detect sidecar subtitles, add its folder to your server/desktop library (Windows Videos/Music/Pictures are auto-detected on desktop launch), refresh Server Library, and select Adaptive HLS or Convert."); return; }
    inspectControl.current?.abort();const control=new AbortController();inspectControl.current=control;setInspecting(true);
    try {
      const data = await inspectMedia(direct,control.signal);
      if(!control.signal.aborted)setProbe(data);
    } catch (error) { if(!control.signal.aborted)setCompatibilityError(error instanceof Error ? error.message : "Inspection failed"); }
    finally { if(inspectControl.current===control)setInspecting(false); }
  }
  function startAdaptiveHls(heightOverride?: ConversionHeight) {
    cancelSeek();
    if (!direct) return;
    const nextHeight = heightOverride ?? selectedMaxHeight;
    const current = video.current;
    const wanted = current && !switchingSource.current && current.readyState >= 1 ? absolutePosition(current) : lastProgress.current ?? item.position;
    const resume = knownDuration !== null && Number.isFinite(wanted) ? Math.max(0, Math.min(Math.floor(wanted), Math.floor(knownDuration - 1), 86400)) : 0;
    cleanupHls();
    const control = new AbortController();
    hlsStartAbort.current = control;
    playAfterLoad.current = current && current.readyState >= 1 ? !current.paused && !current.ended : true;
    switchingSource.current = true;
    current?.pause();
    setNativeSize({ width: 0, height: 0 });
    lastProgress.current = resume;
    startRef.current = resume;
    setStartSeconds(resume);
    setAudioIndex(selectedAudioIndex);
    setDelivery("transcode");
    setMaxHeight(nextHeight);
    setSelectedMaxHeight(nextHeight);
    setHlsActive(true);
    setCompatibility(false);
    setSourceVersion(value => value + 1);
    loadedPosition.current = false;
    loadedPlayback.current = false;
    set({ state: "loading", positionSec: resume, bufferedSec: resume, seekable: knownDuration !== null, error: undefined, activeQuality: "options" });
    void startHlsSession(direct, { mode: "transcode", height: nextHeight, audioIndex: selectedAudioIndex, startSeconds: resume, signal: control.signal })
      .then(info => {
        if (control.signal.aborted) { stopHlsSession(info.sessionId); return; }
        hlsSessionRef.current = info.sessionId;
        setHlsSessionId(info.sessionId);
        setHlsPlaylistUrl(info.playlistUrl);
      })
      .catch(error => {
        if (control.signal.aborted) return;
        switchingSource.current = false;
        setHlsActive(false);
        set({ state: "error", error: { code: "codec", message: error instanceof Error ? error.message : "Could not start adaptive HLS stream." } });
      });
  }
  function selectDelivery(mode: DeliveryMode, heightOverride?: ConversionHeight) {
    cancelSeek();
    cleanupHls();
    setHlsActive(false);
    const nextHeight = heightOverride ?? selectedMaxHeight;
    const current=video.current;
    const wanted=current&&!switchingSource.current&&current.readyState>=1?absolutePosition(current):lastProgress.current??item.position;
    const resume=mode==='transcode'&&knownDuration!==null&&Number.isFinite(wanted)?Math.max(0,Math.min(Math.floor(wanted),Math.floor(knownDuration-1),86400)):0;
    if(mode==='direct')directPosition.current=wanted;
    if(!switchingSource.current)playAfterLoad.current=current&&current.readyState>=1?!current.paused&&!current.ended:autoStart;
    switchingSource.current=true;current?.pause();setNativeSize({width:0,height:0});
    lastProgress.current=mode==='transcode'?resume:mode==='remux'?0:Number.isFinite(wanted)?wanted:0;
    void update({...item,position:lastProgress.current,playbackMode:mode,playbackHeight:nextHeight,playbackAudio:mode==='direct'?null:selectedAudioIndex});
    setSourceVersion(value=>value+1);
    loadedPosition.current=false;loadedPlayback.current=false;startRef.current=resume;setStartSeconds(resume);setAudioIndex(mode === "direct" ? null : selectedAudioIndex); setDelivery(mode);setMaxHeight(nextHeight);setSelectedMaxHeight(nextHeight); setCompatibility(false);
    set({ state: "loading", positionSec: resume,bufferedSec:resume, seekable: mode === "direct" || (mode === "transcode" && !!direct && knownDuration!==null), error: undefined, activeQuality: "options" });
  }
  function checkpoint() { const element=video.current;if(element&&!switchingSource.current&&element.readyState>=1&&Number.isFinite(element.currentTime))lastProgress.current=element.ended?0:absolutePosition(element);if(lastProgress.current!==null)void update({...item,position:lastProgress.current,playbackMode:delivery,playbackAudio:audioIndex,playbackHeight:maxHeight}); }
  return <div ref={container} className="relative h-full min-h-[420px] bg-black"
    onDoubleClick={e => {
      if ((e.target as HTMLElement)?.closest("button,input,select,a,[role='dialog']")) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const delta = x < rect.width * 0.4 ? -10 : x > rect.width * 0.6 ? 10 : 0;
      if (!delta) return;
      const el = video.current;
      if (el && delivery === "direct") {
        el.currentTime = Math.max(0, Math.min(el.currentTime + delta, state.durationSec || el.duration || 0));
      }
    }}>
    <input ref={subtitleInput} type="file" accept=".vtt,.srt,text/vtt,application/x-subrip" aria-label="Load WebVTT or SRT subtitles" className="sr-only" onChange={event => {
      const file = event.target.files?.[0]; event.target.value = "";
      if (!file) return;
      const request=++subtitleRequest.current;
      void perform(async () => {
        let text:string;
        try { text=await readSubtitle(file); } catch(error) { if(request===subtitleRequest.current)throw error;return; }
        if(request!==subtitleRequest.current)return;
        setSubtitle({ url: URL.createObjectURL(new Blob([text], { type: "text/vtt" })), name: file.name });
        set({ subtitles: [{ id: "local", label: file.name }], activeSubtitle: "local", error: undefined, state: video.current?.paused ? "paused" : "playing" });
      });
    }} />
    <PlayerChrome errorActions={isServerStream && (delivery === "direct" || hlsActive) ? <><Button size="sm" variant="primary" onClick={() => startAdaptiveHls(1080)}>Adaptive HLS (1080p)</Button><Button size="sm" variant="secondary" onClick={() => selectDelivery("transcode", 1080)}>Convert to 1080p MP4</Button><Button size="sm" variant="ghost" onClick={() => selectDelivery("transcode", 720)}>720p</Button></> : undefined} inspectionError={compatibilityError} onInspect={()=>void inspect(false)} onLoadSubtitle={() => subtitleInput.current?.click()} onSearchSubtitles={() => { setSubtitleSearchOpen(true); if (isServerStream) void detectSidecarSubtitles(); }} onOpenEditor={() => setEditorOpen(true)} video={metadata} state={{...state, seekable: delivery === "direct" || (delivery === "transcode" && isServerStream && knownDuration!==null), durationSec: delivery!=="direct"&&knownDuration!==null?knownDuration:state.durationSec}} onClose={() => { cleanupHls(); checkpoint(); onClose(); }} surface={<video key={sourceVersion} ref={bindVideo} src={hlsActive ? undefined : (deliverySource??(url || undefined))} className="h-full w-full" style={{ objectFit: state.fit }} playsInline
      onLoadedMetadata={event => { const element = event.currentTarget;if(element!==video.current || seekTimer.current !== null)return;element.volume=state.volume;element.muted=state.muted;element.playbackRate=state.rate;setNativeSize({width:element.videoWidth,height:element.videoHeight}); switchingSource.current=false; if (delivery === "direct" && !loadedPosition.current) { loadedPosition.current=true; const wanted=directPosition.current??item.position;directPosition.current=null;element.currentTime=Number.isFinite(wanted)&&wanted>=0&&wanted<element.duration-0.1?wanted:0; } set({ state: element.paused?"paused":"playing", seekable: delivery === "direct" || (delivery === "transcode" && !!direct && knownDuration!==null), durationSec: delivery !== "direct" && knownDuration!==null ? knownDuration : Number.isFinite(element.duration)&&element.duration>0 ? element.duration : probe?.durationSeconds ?? 1 }); const first=!loadedPlayback.current;loadedPlayback.current=true;const shouldPlay=playAfterLoad.current??autoStart;playAfterLoad.current=false;if (first&&shouldPlay)void perform(() => element.play(),element); }}
      onLoadStart={event=>{if(event.currentTarget===video.current)set({state:"loading",error:undefined});}}
      onTimeUpdate={event => { const element = event.currentTarget;if(element!==video.current||switchingSource.current||element.readyState<1)return;const pos=absolutePosition(element);if(abLoop&&clipIn!==null&&clipOut!==null&&clipOut>clipIn&&pos>=clipOut){if(delivery==='direct')element.currentTime=Math.max(0,clipIn-startRef.current);}lastProgress.current=element.ended?0:pos; set({ positionSec: pos, bufferedSec: element.buffered.length ? Math.min(element.buffered.end(element.buffered.length - 1) + startRef.current,knownDuration??Infinity) : 0 }); }}
      onPlay={event => {if(event.currentTarget===video.current)set({ state: "playing", error: undefined });}} onPause={event => { if(event.currentTarget===video.current&&!event.currentTarget.error&&!switchingSource.current){set({ state: "paused" }); checkpoint();} }} onEnded={event => { if(event.currentTarget!==video.current)return;set({ state: "ended" }); checkpoint(); onEnded?.(); }} onWaiting={event => {if(event.currentTarget===video.current)set({ state: "buffering" });}} onPlaying={event => {if(event.currentTarget===video.current)set({ state: "playing",error:undefined });}}
      onError={event => { if(event.currentTarget!==video.current || seekTimer.current !== null)return;switchingSource.current=false;const mediaCode = event.currentTarget.error?.code ?? 0; const sourceKind = item.source === "server" ? "server" : "device"; const diagnostic = ` [Cinema diagnostic: source=${sourceKind}, mode=${delivery}, mediaError=${mediaCode || "unknown"}]`; set({ state: "error", error: { code: mediaCode===2?"network":mediaCode===3?"decode":mediaCode===4?"codec":"unknown", message: (mediaCode===2 ? "The media connection failed. Check your network and server availability, then retry playback." : mediaCode===3 ? "The browser could not decode the media stream. The stream may be damaged or incompatible with this decoder." : delivery!=="direct" ? "Server conversion could not be played. Check FFmpeg/FFprobe, available conversion slots and source-file compatibility. Retry Playback options or preconvert an MP4/H.264/AAC copy on the host; progressive conversion cannot read every container." : "This browser could not play the original format. For server files, open Playback options and choose Convert to H.264/AAC. Remux does not change HEVC. Local files need a compatible MP4/H.264 copy or an authorized server media folder.") + diagnostic } }); }}>{subtitle && <LocalSubtitleTrack key={subtitle.url} url={subtitle.url} name={subtitle.name} offset={startSeconds + subOffset} active={state.activeSubtitle==="local"||Boolean(state.activeSubtitle?.startsWith("server-"))} />}</video>}
      cb={{ onTogglePlay: () => { const element = video.current; if (element) { if(switchingSource.current){playAfterLoad.current=!playAfterLoad.current;return;} if (element.paused) void perform(() => element.play(),element); else element.pause(); } },
        onSeek: sec => {
          if(!Number.isFinite(sec))return;
          const element=video.current;
          if(delivery==='direct'){if(element){element.currentTime=Math.max(0,Math.min(sec,state.durationSec));lastProgress.current=element.currentTime;set({positionSec:element.currentTime});}return;}
          if(delivery!=='transcode'||!direct||knownDuration===null)return;
          const target=Math.max(0,Math.min(Math.floor(sec),Math.floor(knownDuration-1),86400));
          if(hlsActive){
            if(!switchingSource.current)playAfterLoad.current=!!element&&!element.paused&&!element.ended;
            cleanupHls();
            const control=new AbortController();hlsStartAbort.current=control;
            switchingSource.current=true;element?.pause();loadedPlayback.current=false;lastProgress.current=target;startRef.current=target;setStartSeconds(target);setSourceVersion(value=>value+1);
            set({state:'loading',positionSec:target,bufferedSec:target,error:undefined});
            void startHlsSession(direct,{mode:'transcode',height:maxHeight,audioIndex,startSeconds:target,signal:control.signal})
              .then(info=>{if(control.signal.aborted){stopHlsSession(info.sessionId);return;}hlsSessionRef.current=info.sessionId;setHlsSessionId(info.sessionId);setHlsPlaylistUrl(info.playlistUrl);})
              .catch(error=>{if(control.signal.aborted)return;switchingSource.current=false;setHlsActive(false);set({state:'error',error:{code:'codec',message:error instanceof Error?error.message:'Adaptive HLS seek failed'}});});
            return;
          }
          // A pending replacement is naturally paused; retain the original user intent.
          if(!switchingSource.current)playAfterLoad.current=!!element&&!element.paused&&!element.ended;
          switchingSource.current = true;
          element?.pause();
          // Release the previous decoder immediately. Its readyState and audio
          // belong to the old scene until the replacement request is committed.
          if (element?.hasAttribute("src")) {
            element.removeAttribute("src");
            element.load();
          }
          lastProgress.current = target;
          // Keep the scrubber responsive without starting an FFmpeg worker for each key repeat.
          cancelSeek();
          seekTimer.current = window.setTimeout(() => {
            seekTimer.current = null;
            loadedPlayback.current = false;
            startRef.current = target;
            setStartSeconds(target);
            setSourceVersion(value => value + 1);
          }, 180);
          set({state:'loading',positionSec:target,bufferedSec:target,error:undefined});
        },
        onRate: rate => { if (video.current) video.current.playbackRate = rate; set({ rate }); }, onFit: fit => set({ fit }), onSubtitle: id => {
          if (!id) {
            if (video.current?.textTracks[0]) video.current.textTracks[0].mode = "disabled";
            set({ activeSubtitle: undefined });
            return;
          }
          if (id.startsWith("server-")) {
            const mediaId = mediaIdFromStreamUrl(direct);
            const idx = Number(id.slice("server-".length));
            if (mediaId && Number.isInteger(idx) && idx >= 0) {
              const request = ++subtitleRequest.current;
              void perform(async () => {
                const res = await fetch(`/api/media/subtitles/${mediaId}/${idx}`, { credentials: "same-origin", cache: "no-store" });
                if (!res.ok) throw new Error("Could not load sidecar subtitle track");
                const vtt = await res.text();
                if (request !== subtitleRequest.current) return;
                const found = serverSubtitles.find(t => t.index === idx);
                setSubtitle({ url: URL.createObjectURL(new Blob([vtt], { type: "text/vtt" })), name: found?.label ?? "Subtitle" });
                set({ activeSubtitle: id });
              });
              return;
            }
          }
          if (video.current?.textTracks[0]) video.current.textTracks[0].mode = "showing";
          set({ activeSubtitle: id });
        }, onQuality: () => { void inspect(); },
        onPip: () => { if (video.current) void perform(async () => { if (document.pictureInPictureElement) await document.exitPictureInPicture(); else await video.current!.requestPictureInPicture(); }); },
        onFullscreen: () => void perform(async () => { if (document.fullscreenElement) await document.exitFullscreen(); else await container.current?.requestFullscreen(); }),
        onVolume: volume => { if (video.current) video.current.volume = volume; set({ volume }); },
        onMute: () => { if (video.current) { video.current.muted = !video.current.muted; set({ muted: video.current.muted }); } },
      }} />
    <Sheet open={editorOpen} onClose={() => setEditorOpen(false)} title="Scene Studio" description="Capture full-res frames, loop scenes, sync subtitles, or instantly trim clips." size="md">
      <div className="space-y-4">
        {editorNote && <p role="status" className="text-xs font-semibold text-ember">{editorNote}</p>}
        <div className="space-y-2 rounded-2xl bg-s2/60 p-4">
          <p className="text-xs font-bold uppercase tracking-wider text-ink-3">Frame snapshot (native resolution)</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="primary" onClick={() => {
              const el = video.current;
              if (!el || !el.videoWidth) { setEditorNote("Wait for a video frame to load first."); return; }
              const c = document.createElement("canvas"); c.width = el.videoWidth; c.height = el.videoHeight;
              c.getContext("2d")?.drawImage(el, 0, 0, c.width, c.height);
              c.toBlob(async blob => {
                if (!blob) return;
                try {
                  await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
                  setEditorNote(`Copied ${c.width}×${c.height} frame to clipboard.`);
                } catch {
                  setEditorNote("Clipboard image write unavailable — use Save PNG.");
                }
              }, "image/png");
            }}>Copy frame</Button>
            <Button size="sm" variant="secondary" onClick={() => {
              const el = video.current;
              if (!el || !el.videoWidth) { setEditorNote("Wait for a video frame to load first."); return; }
              const c = document.createElement("canvas"); c.width = el.videoWidth; c.height = el.videoHeight;
              c.getContext("2d")?.drawImage(el, 0, 0, c.width, c.height);
              c.toBlob(blob => {
                if (!blob) return;
                const href = URL.createObjectURL(blob);
                const a = document.createElement("a"); a.href = href; a.download = `locat-frame-${Math.floor(state.positionSec)}s.png`; a.click();
                setTimeout(() => URL.revokeObjectURL(href), 1000);
                setEditorNote(`Saved ${c.width}×${c.height} PNG frame.`);
              }, "image/png");
            }}>Save PNG</Button>
          </div>
        </div>
        <div className="space-y-2 rounded-2xl bg-s2/60 p-4">
          <p className="text-xs font-bold uppercase tracking-wider text-ink-3">Instant clip trim &amp; A–B loop</p>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="secondary" onClick={() => { setClipIn(Math.floor(state.positionSec)); setEditorNote(`Set In point at ${Math.floor(state.positionSec)}s.`); }}>Set In ({clipIn ?? "—"}s)</Button>
            <Button size="sm" variant="secondary" onClick={() => { setClipOut(Math.floor(state.positionSec)); setEditorNote(`Set Out point at ${Math.floor(state.positionSec)}s.`); }}>Set Out ({clipOut ?? "—"}s)</Button>
            <label className="flex items-center gap-1.5 text-xs font-semibold">
              <input type="checkbox" checked={abLoop} onChange={e => setAbLoop(e.target.checked)} className="accent-ember" />A–B loop
            </label>
          </div>
          {direct ? (
            <Button size="sm" variant="primary" loading={clipBusy} disabledReason={clipIn === null || clipOut === null || clipOut <= clipIn ? "Set In & Out points (Out > In)" : null} onClick={async () => {
              const mediaId = mediaIdFromStreamUrl(direct);
              if (!mediaId || clipIn === null || clipOut === null) return;
              setClipBusy(true); setEditorNote("");
              try {
                const res = await fetch(`/api/media/clip/${mediaId}`, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ startSeconds: clipIn, durationSeconds: clipOut - clipIn }) });
                if (!res.ok) { const j = await res.json().catch(() => null) as { error?: string } | null; throw new Error(j?.error || "Trim failed"); }
                const blob = await res.blob();
                const href = URL.createObjectURL(blob);
                const a = document.createElement("a"); a.href = href; a.download = `clip-${clipIn}s-${clipOut}s.mp4`; a.click();
                setTimeout(() => URL.revokeObjectURL(href), 1500);
                setEditorNote(`Trimmed lossless MP4 clip (${clipOut - clipIn}s) downloaded.`);
              } catch (err) {
                setEditorNote(err instanceof Error ? err.message : "Could not trim clip.");
              } finally { setClipBusy(false); }
            }}>Export lossless MP4 clip</Button>
          ) : (
            <p className="text-xs text-ink-3">Lossless FFmpeg MP4 clip export works for movies inside your auto-detected library folders (Videos/Music/Pictures). A–B loop &amp; frame snapshots work on all videos.</p>
          )}
        </div>
        <div className="space-y-2 rounded-2xl bg-s2/60 p-4">
          <p className="text-xs font-bold uppercase tracking-wider text-ink-3">Subtitle timing offset: {subOffset.toFixed(1)}s</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="ghost" onClick={() => setSubOffset(v => Number((v - 0.5).toFixed(1)))}>-0.5s</Button>
            <Button size="sm" variant="ghost" onClick={() => setSubOffset(0)}>Reset</Button>
            <Button size="sm" variant="ghost" onClick={() => setSubOffset(v => Number((v + 0.5).toFixed(1)))}>+0.5s</Button>
          </div>
        </div>
      </div>
    </Sheet>
    <Sheet open={subtitleSearchOpen} onClose={() => setSubtitleSearchOpen(false)} title="Find subtitles" description={serverSubtitles.length ? `${serverSubtitles.length} sidecar subtitle(s) auto-detected in the library folder.` : "Search the web for .srt / .vtt subtitles, then load the file here."} size="sm">
      <div className="space-y-4">
        {serverSubtitles.length > 0 && (
          <div className="space-y-1.5 rounded-xl bg-s2/60 p-3">
            <p className="text-xs font-semibold text-ok">Auto-detected in library folder</p>
            {serverSubtitles.map(t => (
              <Button key={t.index} size="sm" block variant="secondary" onClick={() => {
                const mediaId = mediaIdFromStreamUrl(direct);
                if (!mediaId) return;
                const request = ++subtitleRequest.current;
                setSubtitleSearchOpen(false);
                void perform(async () => {
                  const res = await fetch(`/api/media/subtitles/${mediaId}/${t.index}`, { credentials: "same-origin", cache: "no-store" });
                  if (!res.ok) throw new Error("Could not load sidecar subtitle track");
                  const vtt = await res.text();
                  if (request !== subtitleRequest.current) return;
                  setSubtitle({ url: URL.createObjectURL(new Blob([vtt], { type: "text/vtt" })), name: t.label });
                  set({ activeSubtitle: `server-${t.index}` });
                });
              }}>{t.label}{t.language ? ` (${t.language})` : ""}</Button>
            ))}
          </div>
        )}
        <label className="block text-xs font-semibold text-ink-2">
          Search query
          <input
            type="text"
            value={subQuery}
            onChange={e => setSubQuery(e.target.value)}
            className="mt-1.5 h-10 w-full rounded-xl bg-s2 px-3 text-sm text-ink hairline"
            placeholder="Movie title and year"
          />
        </label>
        <div className="grid gap-2">
          <a
            href={`https://www.opensubtitles.org/en/search2/sublanguageid-eng/moviename-${encodeURIComponent(subQuery.trim())}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-10 items-center justify-center rounded-xl bg-ember px-4 text-sm font-semibold text-ember-ink transition-opacity hover:opacity-90"
          >
            Search OpenSubtitles (English)
          </a>
          <a
            href={`https://subdl.com/search/${encodeURIComponent(subQuery.trim())}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-10 items-center justify-center rounded-xl bg-s2 px-4 text-sm font-semibold text-ink hairline hover:bg-s3"
          >
            Search SubDL
          </a>
          <Button block variant="secondary" onClick={() => { setSubtitleSearchOpen(false); subtitleInput.current?.click(); }}>
            Load downloaded .srt / .vtt file…
          </Button>
        </div>
        <p className="text-xs text-ink-3">Tip: placing a matching <code>.srt</code> or <code>.vtt</code> file next to your movie inside your library folder lets Locat auto-detect it automatically next time.</p>
      </div>
    </Sheet>
    <Sheet open={compatibility} onClose={() => setCompatibility(false)} title="Playback compatibility" description={isServerStream ? "Select how your server delivers this video." : "Direct local playback uses this app's built-in hardware/software decoders."} size="md">
      <div className="space-y-4">
        {isServerStream && <Button block loading={inspecting} onClick={()=>void inspect()}>Refresh media details</Button>}
        {compatibilityError && <p role="alert" className="text-danger">{compatibilityError}</p>}
        {probe && <><p className="text-sm text-ink-2">{probe.videoCodec ?? "No video"} / {probe.audioCodec ?? "No audio"} · {probe.container}</p><p className="text-sm text-ink-3">{probe.reason}</p>{probe.strategy==="transcode"&&<p className="text-sm text-warn">Remux keeps the original codec and cannot make HEVC compatible. Choose Convert to H.264/AAC.</p>}</>}
        <Button block aria-pressed={delivery==="direct"} onClick={() => selectDelivery("direct")}>{direct ? "Direct playback · supports seeking" : "Retry direct playback"}</Button>
        {probe && probe.strategy !== "unsupported" && <><Button block variant="primary" aria-pressed={hlsActive} onClick={() => startAdaptiveHls()}>Adaptive HLS (hls.js) · up to {selectedMaxHeight}p</Button><Button block disabledReason={!['direct', 'remux'].includes(probe.strategy)?"Remux cannot change HEVC or other unsupported codecs. Choose Convert to H.264/AAC.":undefined} onClick={() => selectDelivery("remux")}>{probe.videoCodec==='h264'&&needsAudioConversion(selectedAudioIndex)?'Direct stream · copy video, convert audio to AAC':'Remux · copy streams into MP4'}</Button><Button block aria-pressed={delivery==="transcode" && !hlsActive} onClick={() => selectDelivery("transcode")}>Convert to H.264/AAC · up to {selectedMaxHeight}p</Button></>}
        {probe&&probe.strategy!=="unsupported"&&<label className="block text-sm font-semibold">Conversion resolution<select aria-label="Conversion resolution" className="premium-select mt-2 w-full" value={selectedMaxHeight} onChange={event=>setSelectedMaxHeight(Number(event.target.value) as ConversionHeight)}><option value={2160}>Up to 2160p (4K)</option><option value={1440}>Up to 1440p (2K)</option><option value={1080}>Up to 1080p (Full HD)</option><option value={720}>Up to 720p (HD)</option><option value={480}>Up to 480p (SD)</option><option value={360}>Up to 360p (Low)</option><option value={240}>Up to 240p (Very low)</option><option value={144}>Up to 144p (Data saver)</option></select><span className="mt-2 block text-xs font-normal text-ink-3">Lower resolution reduces video encoding work for older devices or slow Wi-Fi. Never upscales smaller videos. Choose Adaptive HLS or Convert to apply.</span></label>}
        {probe && probe.audioTracks.length > 1 && <label className="block text-sm font-semibold">Audio for converted playback<select className="premium-select mt-2 w-full" value={selectedAudioIndex ?? ""} onChange={event => setSelectedAudioIndex(event.target.value === "" ? null : Number(event.target.value))}><option value="">First audio track</option>{probe.audioTracks.map(track => <option key={track.index} value={track.index}>{track.title || `Track ${track.index}`} · {track.language} · {track.codec}</option>)}</select></label>}
        <p className="text-xs text-ink-3">{isServerStream ? `Remux plays from the beginning. Adaptive HLS (hls.js) segments fMP4 video for smooth playback; progressive MP4 conversion is available as fallback. The host shares two conversion slots. (${nativeHlsSupported() ? "native HLS supported" : "using hls.js MSE engine"}).` : "Opening a large video directly avoids storage limits. The original file is never modified by this player."}</p>
        <div className="space-y-2 rounded-xl bg-s2/60 p-3 hairline">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold">Subtitle sync ({subOffsetSec >= 0 ? `+${subOffsetSec}` : subOffsetSec}s)</span>
            <div className="flex items-center gap-1.5">
              <Button size="sm" variant="ghost" onClick={() => nudgeSubtitles(-0.5)}>-0.5s</Button>
              <Button size="sm" variant="ghost" onClick={() => nudgeSubtitles(0.5)}>+0.5s</Button>
              <select aria-label="Subtitle size" value={subFontSize} onChange={e => setSubFontSize(e.target.value as typeof subFontSize)} className="rounded-lg bg-s1 px-2 py-1 text-xs text-ink outline-none hairline">
                <option value="sm">Small</option>
                <option value="md">Medium</option>
                <option value="lg">Large</option>
              </select>
            </div>
          </div>
        </div>
        <div className="space-y-2 rounded-xl bg-s2/60 p-3 hairline">
          <p className="text-xs font-bold">Watch Party (Synced Playback)</p>
          {partyRole !== "none" ? (
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-xs text-ember">{partyRole === "host" ? "Hosting" : "Joined"} · Code: {partyCode}</span>
              <Button size="sm" variant="ghost" onClick={() => { setPartyRole("none"); setPartyCode(""); }}>Leave</Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="secondary" onClick={() => {
                const el = container.current?.querySelector("video") ?? null;
                void fetch("/api/watch-party", {
                  method: "POST",
                  credentials: "same-origin",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ mediaId: item.id, title: item.name, playing: el ? !el.paused : false, positionSec: el?.currentTime ?? 0 }),
                }).then(r => r.json()).then((d: { party?: { code: string } }) => {
                  if (d?.party?.code) { setPartyCode(d.party.code); setPartyRole("host"); }
                }).catch(() => {});
              }}>Start Watch Party</Button>
              <input
                type="text"
                value={partyInput}
                onChange={e => setPartyInput(e.target.value.toUpperCase())}
                placeholder="Room code"
                maxLength={10}
                className="w-28 rounded-lg bg-s1 px-2.5 py-1.5 font-mono text-xs uppercase text-ink outline-none hairline"
              />
              <Button size="sm" variant="ghost" disabled={!partyInput.trim()} onClick={() => { setPartyCode(partyInput.trim()); setPartyRole("guest"); }}>Join</Button>
            </div>
          )}
        </div>
      </div>
    </Sheet>
  </div>;
}

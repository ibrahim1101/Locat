import { useEffect, useMemo, useRef, useState } from "react";
import { Download, Headphones, Play, Plus, RotateCcw, SlidersHorizontal, Square, Trash2, Upload, Volume2 } from "lucide-react";
import { Screen } from "@/layouts/Screen";
import { Badge, Banner, Button, SectionTitle, TextField, cn } from "@/ui";

const BANDS_MAP: Record<5 | 10 | 15 | 31, number[]> = {
  5: [60, 230, 910, 3600, 14000],
  10: [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000],
  15: [25, 40, 63, 100, 160, 250, 400, 630, 1000, 1600, 2500, 4000, 6300, 10000, 16000],
  31: [20, 25, 31.5, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500, 3150, 4000, 5000, 6300, 8000, 10000, 12500, 16000, 20000],
};

type EqProfile = {
  id: string;
  name: string;
  gear: "IEM" | "Bluetooth" | "Headphones" | "Speakers" | "Custom";
  bandCount: 5 | 10 | 15 | 31;
  gains: number[];
  preampDb: number;
  bassDb: number;
  trebleDb: number;
  balance: number;
  loudness: boolean;
};

const BUILTIN_PROFILES: EqProfile[] = [
  { id: "flat", name: "Flat Reference", gear: "Headphones", bandCount: 10, gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], preampDb: 0, bassDb: 0, trebleDb: 0, balance: 0, loudness: false },
  { id: "iem-harman", name: "IEM · Harman 2019", gear: "IEM", bandCount: 10, gains: [4.5, 3.5, 1.5, 0, -0.5, 0.5, 2.5, 3.0, 1.5, 0], preampDb: -4.5, bassDb: 1, trebleDb: 0.5, balance: 0, loudness: false },
  { id: "bt-anc", name: "Bluetooth ANC Clarify", gear: "Bluetooth", bandCount: 10, gains: [-2.0, -1.5, -1.0, 0, 1.0, 1.5, 2.5, 3.0, 2.5, 1.5], preampDb: -3.0, bassDb: -1, trebleDb: 1.5, balance: 0, loudness: false },
  { id: "speakers-desk", name: "Desktop Speakers", gear: "Speakers", bandCount: 10, gains: [2.5, 2.0, 0.5, -1.5, -0.5, 0.5, 1.0, 1.5, 2.0, 2.5], preampDb: -2.5, bassDb: 1.5, trebleDb: 1, balance: 0, loudness: true },
  { id: "vocal", name: "Vocal & Podcast Focus", gear: "Custom", bandCount: 10, gains: [-3.0, -2.0, -0.5, 1.0, 2.5, 3.5, 3.0, 1.5, 0, -1.0], preampDb: -3.5, bassDb: -1.5, trebleDb: 0, balance: 0, loudness: false },
];

const STORAGE_KEY = "locat.eq.studio.profiles.v1";

function loadCustomProfiles(): EqProfile[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}

function fmtHz(hz: number): string {
  return hz >= 1000 ? `${(hz / 1000).toFixed(hz % 1000 === 0 ? 0 : 1)}k` : String(hz);
}

export function LiveEqualizerStudio() {
  const [customProfiles, setCustomProfiles] = useState<EqProfile[]>(loadCustomProfiles);
  const [activeId, setActiveId] = useState("iem-harman");
  const [bandCount, setBandCount] = useState<5 | 10 | 15 | 31>(10);
  const [gains, setGains] = useState<number[]>(BUILTIN_PROFILES[1].gains);
  const [preampDb, setPreampDb] = useState(-4.5);
  const [bassDb, setBassDb] = useState(1);
  const [trebleDb, setTrebleDb] = useState(0.5);
  const [balance, setBalance] = useState(0);
  const [loudness, setLoudness] = useState(false);
  const [ampPct, setAmpPct] = useState(100);
  const [mono, setMono] = useState(false);
  const [profileName, setProfileName] = useState("");
  const [gear, setGear] = useState<EqProfile["gear"]>("IEM");
  const [notice, setNotice] = useState("");
  const [outputs, setOutputs] = useState<{ deviceId: string; label: string }[]>([]);
  const [selectedOutput, setSelectedOutput] = useState("default");

  // Live tone generator & audition state
  const [toneOn, setToneOn] = useState(false);
  const [toneHz, setToneHz] = useState(4000);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioName, setAudioName] = useState("");
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const ctxRef = useRef<AudioContext | null>(null);
  const filtersRef = useRef<BiquadFilterNode[]>([]);
  const bassRef = useRef<BiquadFilterNode | null>(null);
  const trebleRef = useRef<BiquadFilterNode | null>(null);
  const preampRef = useRef<GainNode | null>(null);
  const panRef = useRef<StereoPannerNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const oscRef = useRef<OscillatorNode | null>(null);
  const oscGainRef = useRef<GainNode | null>(null);
  const mediaSrcRef = useRef<MediaElementAudioSourceNode | null>(null);

  const freqs = useMemo(() => BANDS_MAP[bandCount], [bandCount]);
  const allProfiles = useMemo(() => [...BUILTIN_PROFILES, ...customProfiles], [customProfiles]);

  const ensureGraph = () => {
    if (ctxRef.current) return ctxRef.current;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    ctxRef.current = ctx;
    const pre = ctx.createGain();
    const bass = ctx.createBiquadFilter(); bass.type = "lowshelf"; bass.frequency.value = 110;
    const treble = ctx.createBiquadFilter(); treble.type = "highshelf"; treble.frequency.value = 8000;
    const pan = ctx.createStereoPanner();
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -1.0; limiter.knee.value = 6; limiter.ratio.value = 12; limiter.attack.value = 0.003; limiter.release.value = 0.08;
    const analyser = ctx.createAnalyser(); analyser.fftSize = 256;
    preampRef.current = pre; bassRef.current = bass; trebleRef.current = treble; panRef.current = pan; analyserRef.current = analyser;

    const nodes = BANDS_MAP[bandCount].map(f => {
      const n = ctx.createBiquadFilter();
      n.type = "peaking"; n.frequency.value = f; n.Q.value = bandCount >= 15 ? 2.8 : 1.4; n.gain.value = 0;
      return n;
    });
    filtersRef.current = nodes;
    let prev: AudioNode = pre;
    for (const n of [bass, ...nodes, treble, pan, limiter, analyser]) { prev.connect(n); prev = n; }
    analyser.connect(ctx.destination);
    return ctx;
  };

  useEffect(() => {
    const ctx = ctxRef.current;
    if (!ctx) return;
    if (preampRef.current) {
      const linear = Math.pow(10, preampDb / 20) * (ampPct / 100);
      preampRef.current.gain.setTargetAtTime(Math.max(0, Math.min(3.5, linear)), ctx.currentTime, 0.02);
    }
    if (bassRef.current) bassRef.current.gain.setTargetAtTime(bassDb + (loudness ? 3 : 0), ctx.currentTime, 0.02);
    if (trebleRef.current) trebleRef.current.gain.setTargetAtTime(trebleDb + (loudness ? 2 : 0), ctx.currentTime, 0.02);
    if (panRef.current) panRef.current.pan.setTargetAtTime(mono ? 0 : balance, ctx.currentTime, 0.02);
    filtersRef.current.forEach((n, i) => { n.gain.setTargetAtTime(gains[i] ?? 0, ctx.currentTime, 0.02); });
    if (oscRef.current) oscRef.current.frequency.setTargetAtTime(toneHz, ctx.currentTime, 0.02);
  }, [gains, preampDb, bassDb, trebleDb, balance, loudness, ampPct, mono, toneHz]);

  useEffect(() => {
    let raf = 0;
    const draw = () => {
      const canvas = canvasRef.current;
      const analyser = analyserRef.current;
      if (canvas && analyser) {
        const g = canvas.getContext("2d");
        if (g) {
          const data = new Uint8Array(analyser.frequencyBinCount);
          analyser.getByteFrequencyData(data);
          g.clearRect(0, 0, canvas.width, canvas.height);
          const barW = canvas.width / data.length;
          for (let i = 0; i < data.length; i++) {
            const h = (data[i] / 255) * canvas.height;
            g.fillStyle = data[i] > 180 ? "#ff8c42" : "#ff6a2b";
            g.fillRect(i * barW, canvas.height - h, Math.max(1, barW - 1), h);
          }
        }
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);

  useEffect(() => () => {
    try { oscRef.current?.stop(); } catch { /* stopped */ }
    if (ctxRef.current) { void ctxRef.current.close().catch(() => {}); ctxRef.current = null; }
  }, []);

  useEffect(() => () => { if (audioUrl) URL.revokeObjectURL(audioUrl); }, [audioUrl]);

  useEffect(() => {
    const media = navigator.mediaDevices;
    if (!media?.enumerateDevices) return;
    let active = true;
    const scan = () => {
      void media.enumerateDevices()
        .then(list => {
          if (!active) return;
          const outs = list
            .filter(d => d.kind === "audiooutput")
            .map((d, i) => ({ deviceId: d.deviceId, label: d.label || `Audio output ${i + 1}` }));
          setOutputs(outs);
        })
        .catch(() => {});
    };
    scan();
    media.addEventListener?.("devicechange", scan);
    return () => { active = false; media.removeEventListener?.("devicechange", scan); };
  }, []);

  const toggleTone = () => {
    const ctx = ensureGraph();
    void ctx.resume();
    if (toneOn) {
      try { oscRef.current?.stop(); } catch { /* stopped */ }
      oscRef.current?.disconnect(); oscGainRef.current?.disconnect();
      oscRef.current = null; oscGainRef.current = null;
      setToneOn(false);
    } else {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine"; osc.frequency.value = toneHz; gain.gain.value = 0.08;
      osc.connect(gain); gain.connect(preampRef.current!);
      osc.start();
      oscRef.current = osc; oscGainRef.current = gain;
      setToneOn(true);
    }
  };

  const applyProfile = (p: EqProfile) => {
    setActiveId(p.id);
    setBandCount(p.bandCount);
    setGains([...p.gains]);
    setPreampDb(p.preampDb);
    setBassDb(p.bassDb);
    setTrebleDb(p.trebleDb);
    setBalance(p.balance);
    setLoudness(p.loudness);
    try { localStorage.setItem(`locat.eq.device:${selectedOutput}`, p.id); } catch { /* quota */ }
    setNotice(`Loaded "${p.name}" (${p.gear}).`);
  };

  const switchBandCount = (count: 5 | 10 | 15 | 31) => {
    setBandCount(count);
    setGains(new Array(count).fill(0));
    if (ctxRef.current) { void ctxRef.current.close().catch(() => {}); ctxRef.current = null; mediaSrcRef.current = null; filtersRef.current = []; setToneOn(false); }
  };

  const saveProfile = () => {
    const name = profileName.trim();
    if (!name) return;
    const next: EqProfile = { id: `custom-${Date.now()}`, name, gear, bandCount, gains: [...gains], preampDb, bassDb, trebleDb, balance, loudness };
    const list = [...customProfiles, next];
    setCustomProfiles(list);
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(list)); } catch { /* quota */ }
    setProfileName("");
    setActiveId(next.id);
    setNotice(`Saved profile "${name}".`);
  };

  const deleteProfile = (id: string) => {
    const list = customProfiles.filter(p => p.id !== id);
    setCustomProfiles(list);
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(list)); } catch { /* quota */ }
    setNotice("Profile deleted.");
  };

  const exportApoConfig = () => {
    const pairs = freqs.map((f, i) => `${f} ${(gains[i] ?? 0).toFixed(1)}`).join("; ");
    const content = `# Exported from Locat Equalizer Studio\n# Drop into C:\\Program Files\\EqualizerAPO\\config\\config.txt for system-wide Windows EQ\nPreamp: ${preampDb.toFixed(1)} dB\nGraphicEQ: ${pairs}\n`;
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `locat-eq-${gear.toLowerCase()}.txt`; a.click();
    URL.revokeObjectURL(url);
    setNotice("Exported Equalizer APO config (.txt) for system-wide Windows tuning.");
  };

  const exportJson = () => {
    const blob = new Blob([JSON.stringify({ name: profileName || "Locat EQ Export", gear, bandCount, gains, preampDb, bassDb, trebleDb, balance, loudness }, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url; a.download = "locat-eq-profile.json"; a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Screen
      title="Equalizer Studio"
      subtitle="Tune IEMs, Bluetooth headsets, studio headphones & speakers — standalone from Music"
      testId="equalizer-screen"
      actions={
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" icon={Download} onClick={exportApoConfig}>Export Equalizer APO</Button>
          <Button size="sm" variant="ghost" icon={Download} onClick={exportJson}>Export JSON</Button>
          <Button size="sm" variant="ghost" icon={RotateCcw} onClick={() => setGains(new Array(bandCount).fill(0))}>Flat</Button>
        </div>
      }
    >
      <div className="mx-auto max-w-6xl space-y-6">
        <Banner tone="info" icon={Headphones} title="System-wide Windows EQ tip">
          Locat processes its own audio directly here (test tone, audition track, Music &amp; Cinema). To apply the exact same IEM/headset curve across Spotify, YouTube, Discord &amp; games on Windows, click <strong>Export Equalizer APO</strong> and drop the file into Equalizer APO.
        </Banner>
        {notice && <p role="status" className="text-xs font-semibold text-ember">{notice}</p>}

        {/* Connected Audio Hardware */}
        <section className="rounded-2xl p-4 surface-card">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Headphones className="size-4 text-ember" />
              <span className="text-sm font-bold">Detected audio output hardware ({outputs.length})</span>
            </div>
            <select
              aria-label="Audio output device"
              className="premium-select max-w-sm"
              value={selectedOutput}
              onChange={e => {
                const id = e.target.value;
                setSelectedOutput(id);
                const el = audioRef.current as (HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> }) | null;
                if (el?.setSinkId) void el.setSinkId(id).catch(() => {});
                const savedId = localStorage.getItem(`locat.eq.device:${id}`);
                const match = allProfiles.find(p => p.id === savedId);
                if (match) applyProfile(match);
                else setNotice("Switched output device. Save/select a profile to auto-link it to this gear.");
              }}
            >
              {outputs.length === 0 && <option value="default">System default output</option>}
              {outputs.map(o => <option key={o.deviceId} value={o.deviceId}>{o.label}</option>)}
            </select>
          </div>
          <p className="mt-2 text-xs text-ink-3">Auto-detects connected IEMs, USB DACs, Bluetooth headsets, and speakers. Selecting a profile links it to the active output device for automatic recall.</p>
        </section>

        {/* Gear Profiles */}
        <section className="space-y-2.5">
          <SectionTitle>Audio gear profiles</SectionTitle>
          <div className="flex flex-wrap gap-2">
            {allProfiles.map(p => (
              <div key={p.id} className="inline-flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => applyProfile(p)}
                  className={cn("inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold transition-all", activeId === p.id ? "bg-ember/15 text-ember ring-1 ring-ember/40" : "surface-card text-ink-2 hover:text-ink")}
                >
                  <span>{p.name}</span>
                  <Badge>{p.gear}</Badge>
                </button>
                {p.id.startsWith("custom-") && <Button size="sm" variant="ghost" icon={Trash2} onClick={() => deleteProfile(p.id)} aria-label={`Delete ${p.name}`} />}
              </div>
            ))}
          </div>
        </section>

        {/* Live Spectrum + Tone Generator + File Audition */}
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="rounded-2xl p-4 surface-card lg:col-span-2">
            <div className="mb-2 flex items-center justify-between">
              <p className="text-xs font-bold uppercase tracking-wider text-ink-3">Live spectrum</p>
              <div className="flex gap-1.5">
                {([5, 10, 15, 31] as const).map(n => (
                  <button key={n} type="button" onClick={() => switchBandCount(n)} className={cn("rounded-lg px-2.5 py-1 text-xs font-semibold", bandCount === n ? "bg-ember text-ember-ink" : "bg-s2 text-ink-2")}>{n}-band</button>
                ))}
              </div>
            </div>
            <canvas ref={canvasRef} width={720} height={110} className="h-28 w-full rounded-xl bg-black/50" />
          </div>
          <div className="space-y-3 rounded-2xl p-4 surface-card">
            <p className="text-xs font-bold uppercase tracking-wider text-ink-3">IEM peak finder / audition</p>
            <div className="flex items-center gap-2">
              <Button size="sm" variant={toneOn ? "danger" : "primary"} icon={toneOn ? Square : Play} onClick={toggleTone}>{toneOn ? "Stop tone" : "Test tone"}</Button>
              <span className="font-mono text-xs text-ink-2">{fmtHz(toneHz)} Hz</span>
            </div>
            <input type="range" min={20} max={18000} step={10} value={toneHz} onChange={e => setToneHz(Number(e.target.value))} className="w-full accent-ember" aria-label="Test tone frequency" />
            <label className="inline-flex h-9 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-s2 text-xs font-semibold hover:bg-s3">
              <Upload className="size-3.5 text-ember" />
              <span>{audioName || "Audition local track"}</span>
              <input type="file" accept="audio/*" className="sr-only" onChange={e => {
                const f = e.target.files?.[0]; if (!f) return;
                setAudioName(f.name);
                setAudioUrl(URL.createObjectURL(f));
              }} />
            </label>
            {audioUrl && (
              <audio
                ref={audioRef}
                src={audioUrl}
                controls
                className="w-full"
                onPlay={() => {
                  const ctx = ensureGraph();
                  void ctx.resume();
                  if (audioRef.current && !mediaSrcRef.current) {
                    mediaSrcRef.current = ctx.createMediaElementSource(audioRef.current);
                    mediaSrcRef.current.connect(preampRef.current!);
                  }
                }}
              />
            )}
          </div>
        </div>

        {/* Graphic EQ Sliders */}
        <section className="rounded-2xl p-5 surface-card">
          <div className="mb-4 flex items-center gap-2"><SlidersHorizontal className="size-4 text-ember" /><span className="text-sm font-bold">{bandCount}-Band Graphic EQ (-12 dB to +12 dB)</span></div>
          <div className="overflow-x-auto pb-2">
            <div className="flex min-w-max items-end gap-3">
              {freqs.map((f, idx) => (
                <div key={f} className="flex w-10 flex-col items-center gap-2">
                  <span className="font-mono text-[10px] text-ink-2">{(gains[idx] ?? 0).toFixed(1)}</span>
                  <input
                    type="range"
                    min={-12}
                    max={12}
                    step={0.5}
                    value={gains[idx] ?? 0}
                    onChange={e => {
                      const next = [...gains]; next[idx] = Number(e.target.value); setGains(next);
                    }}
                    className="h-36 accent-ember"
                    style={{ writingMode: "vertical-lr", direction: "rtl" }}
                    aria-label={`${fmtHz(f)} Hz band`}
                  />
                  <span className="font-mono text-[10px] text-ink-3">{fmtHz(f)}</span>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Preamp, Amplifier, Tilt & Balance + Save */}
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-3 rounded-2xl p-5 surface-card">
            <div className="flex items-center gap-2"><Volume2 className="size-4 text-ember" /><span className="text-sm font-bold">Preamp, Amp &amp; Shelves</span></div>
            <label className="block text-xs font-semibold">Preamp: {preampDb.toFixed(1)} dB<input type="range" min={-12} max={12} step={0.5} value={preampDb} onChange={e => setPreampDb(Number(e.target.value))} className="mt-1 w-full accent-ember" /></label>
            <label className="block text-xs font-semibold">VLC-style Software Amp: {ampPct}%<input type="range" min={0} max={200} step={5} value={ampPct} onChange={e => setAmpPct(Number(e.target.value))} className="mt-1 w-full accent-ember" /></label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-xs font-semibold">Bass shelf: {bassDb.toFixed(1)} dB<input type="range" min={-10} max={10} step={0.5} value={bassDb} onChange={e => setBassDb(Number(e.target.value))} className="mt-1 w-full accent-ember" /></label>
              <label className="block text-xs font-semibold">Treble shelf: {trebleDb.toFixed(1)} dB<input type="range" min={-10} max={10} step={0.5} value={trebleDb} onChange={e => setTrebleDb(Number(e.target.value))} className="mt-1 w-full accent-ember" /></label>
            </div>
            <label className="block text-xs font-semibold">Stereo Balance: {balance === 0 ? "Center" : balance < 0 ? `L ${Math.round(Math.abs(balance) * 100)}%` : `R ${Math.round(balance * 100)}%`}<input type="range" min={-1} max={1} step={0.05} value={balance} onChange={e => setBalance(Number(e.target.value))} className="mt-1 w-full accent-ember" /></label>
            <div className="flex flex-wrap gap-4 pt-1 text-xs font-semibold">
              <label className="flex items-center gap-2"><input type="checkbox" checked={loudness} onChange={e => setLoudness(e.target.checked)} className="size-4 accent-ember" />Loudness contour</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={mono} onChange={e => setMono(e.target.checked)} className="size-4 accent-ember" />Mono check</label>
            </div>
          </div>

          <div className="space-y-3 rounded-2xl p-5 surface-card">
            <p className="text-sm font-bold">Save custom gear profile</p>
            <TextField label="Profile name" placeholder="e.g. Moondrop Chu II / Sony XM5" value={profileName} onChange={e => setProfileName(e.target.value)} />
            <label className="block text-xs font-semibold">Device type
              <select className="premium-select mt-1.5 w-full" value={gear} onChange={e => setGear(e.target.value as EqProfile["gear"])}>
                <option value="IEM">IEM (In-Ear Monitor)</option>
                <option value="Bluetooth">Bluetooth Headset</option>
                <option value="Headphones">Wired Headphones</option>
                <option value="Speakers">Speakers</option>
                <option value="Custom">Custom</option>
              </select>
            </label>
            <Button variant="primary" block icon={Plus} disabledReason={!profileName.trim() ? "Enter a profile name" : null} onClick={saveProfile}>Save profile</Button>
          </div>
        </div>
      </div>
    </Screen>
  );
}

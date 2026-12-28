export const FILTER_TYPES = ["peaking", "lowshelf", "highshelf", "highpass", "lowpass"] as const;
export type EqPoint = { type: typeof FILTER_TYPES[number]; frequency: number; gain: number; q: number };
export const MAX_EQ_POINTS = 24;
export const MAX_AMPLIFIER_PERCENT = 200;

export const EQ_PRESET_NAMES = [
  "Flat",
  "Warm",
  "Bass Boost",
  "Clarity",
  "Vocal",
  "Cinema",
  "Late Night",
  "Electronic",
  "Acoustic",
  "Headphones",
] as const;

export type EqEnhancements = {
  /** VLC-style software boost in percent (0–200). >100% uses soft-limiter protection. */
  amplifierPercent?: number;
  /** Stereo balance from -1 (full left) to +1 (full right). */
  balance?: number;
  /** Optional loudness leveling compressor for late-night/quiet listening. */
  loudness?: boolean;
  /** Optional quick low-end shelf adjustment (-12 to +12 dB). */
  bassDb?: number;
  /** Optional quick high-end shelf adjustment (-12 to +12 dB). */
  trebleDb?: number;
  /** Optional anti-clipping limiter when boosting above 100%. Defaults to true. */
  limiter?: boolean;
  panner?: StereoPannerNode | null;
  compressor?: DynamicsCompressorNode | null;
  outputGain?: GainNode | null;
  analyser?: AnalyserNode | null;
  bassFilter?: BiquadFilterNode | null;
  trebleFilter?: BiquadFilterNode | null;
};

const bounded = (value: unknown, min: number, max: number, fallback: number) =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;

export function sanitizePoints(value: unknown): EqPoint[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, MAX_EQ_POINTS).map(raw => {
    const point = raw && typeof raw === "object" ? raw : {};
    return {
      type: FILTER_TYPES.includes(point.type) ? point.type : "peaking",
      frequency: bounded(point.frequency, 20, 20000, 1000),
      gain: bounded(point.gain, -12, 12, 0),
      q: bounded(point.q, 0.1, 20, 1),
    };
  });
}

/** Convert VLC-style amplifier percent (0–200) to linear GainNode value. */
export function amplifierGain(percent: number): number {
  const safe = bounded(percent, 0, MAX_AMPLIFIER_PERCENT, 100);
  return safe / 100;
}

/** Sum positive boosts: conservative headroom even for overlapping peaks/shelves. */
export function boostHeadroom(gains: number[]): number {
  return gains.reduce((total, gain) => total + Math.max(0, gain), 0);
}

/** Resonance of a second-order pass filter above Butterworth Q. */
export function filterHeadroom(point: EqPoint): number {
  if (point.type !== "highpass" && point.type !== "lowpass") return Math.max(0, point.gain);
  if (point.q <= Math.SQRT1_2) return 0;
  return Math.max(0, 20 * Math.log10(point.q / Math.sqrt(1 - 1 / (4 * point.q * point.q))));
}

export function parametricPreset(name: string): EqPoint[] {
  if (name === "Warm") return [{ type: "lowshelf", frequency: 150, gain: 3, q: 0.7 }, { type: "highshelf", frequency: 5000, gain: -2, q: 0.7 }];
  if (name === "Bass Boost") return [{ type: "lowshelf", frequency: 100, gain: 5, q: 0.7 }];
  if (name === "Clarity" || name === "Vocal") return [{ type: "lowshelf", frequency: 150, gain: -2, q: 0.7 }, { type: "peaking", frequency: name === "Vocal" ? 1500 : 3000, gain: 3, q: 1 }];
  if (name === "Cinema") return [{ type: "lowshelf", frequency: 85, gain: 4, q: 0.7 }, { type: "peaking", frequency: 2200, gain: 2.5, q: 0.9 }, { type: "highshelf", frequency: 7500, gain: 2, q: 0.7 }];
  if (name === "Late Night") return [{ type: "lowshelf", frequency: 120, gain: -3, q: 0.7 }, { type: "peaking", frequency: 2500, gain: 2, q: 1.1 }, { type: "highshelf", frequency: 8000, gain: -2, q: 0.7 }];
  if (name === "Electronic") return [{ type: "lowshelf", frequency: 70, gain: 5, q: 0.7 }, { type: "peaking", frequency: 800, gain: -1.5, q: 1 }, { type: "highshelf", frequency: 9000, gain: 3.5, q: 0.7 }];
  if (name === "Acoustic") return [{ type: "lowshelf", frequency: 140, gain: 1.5, q: 0.7 }, { type: "peaking", frequency: 1800, gain: 2, q: 1 }, { type: "highshelf", frequency: 6500, gain: 2.5, q: 0.7 }];
  if (name === "Headphones") return [{ type: "lowshelf", frequency: 95, gain: 2.5, q: 0.7 }, { type: "peaking", frequency: 3400, gain: 1.5, q: 1.2 }, { type: "highshelf", frequency: 10000, gain: 2, q: 0.7 }];
  return [];
}

export function connectEqGraph(
  source: MediaElementAudioSourceNode,
  context: AudioContext,
  filters: BiquadFilterNode[],
  preamp: GainNode,
  points: EqPoint[],
  preampDb: number,
  bypass: boolean,
  enhancements?: EqEnhancements,
): void {
  source.disconnect();
  filters.forEach(filter => filter.disconnect());
  preamp.disconnect();
  enhancements?.bassFilter?.disconnect();
  enhancements?.trebleFilter?.disconnect();
  enhancements?.compressor?.disconnect();
  enhancements?.panner?.disconnect();
  enhancements?.outputGain?.disconnect();
  enhancements?.analyser?.disconnect();

  const dest: AudioNode = enhancements?.analyser
    ? (enhancements.analyser.connect(context.destination), enhancements.analyser)
    : context.destination;

  if (bypass) {
    source.connect(dest);
    return;
  }

  const boost = points.reduce((total, point) => total + filterHeadroom(point), 0)
    + Math.max(0, bounded(enhancements?.bassDb, -12, 12, 0))
    + Math.max(0, bounded(enhancements?.trebleDb, -12, 12, 0));

  preamp.gain.setTargetAtTime(Math.pow(10, (preampDb - boost) / 20), context.currentTime, 0.02);
  source.connect(preamp);
  let tail: AudioNode = preamp;

  points.forEach((point, index) => {
    const filter = filters[index];
    if (!filter) return;
    filter.type = point.type;
    filter.frequency.setValueAtTime(Math.min(point.frequency, context.sampleRate / 2 - 1), context.currentTime);
    // Controls use conventional Q. Web Audio's pass filters instead expect
    // 20*log10(Q), unlike peaking filters: https://www.w3.org/TR/webaudio-1.0/#dom-biquadfilternode-q
    const passFilter = point.type === "highpass" || point.type === "lowpass";
    filter.Q.setValueAtTime(passFilter ? 20 * Math.log10(point.q) : point.q, context.currentTime);
    filter.gain.setTargetAtTime(point.gain, context.currentTime, 0.02);
    tail.connect(filter);
    tail = filter;
  });

  // Quick Bass / Treble tone shelves
  if (enhancements?.bassFilter) {
    enhancements.bassFilter.type = "lowshelf";
    enhancements.bassFilter.frequency.setValueAtTime(120, context.currentTime);
    enhancements.bassFilter.gain.setTargetAtTime(bounded(enhancements.bassDb, -12, 12, 0), context.currentTime, 0.02);
    tail.connect(enhancements.bassFilter);
    tail = enhancements.bassFilter;
  }
  if (enhancements?.trebleFilter) {
    enhancements.trebleFilter.type = "highshelf";
    enhancements.trebleFilter.frequency.setValueAtTime(7000, context.currentTime);
    enhancements.trebleFilter.gain.setTargetAtTime(bounded(enhancements.trebleDb, -12, 12, 0), context.currentTime, 0.02);
    tail.connect(enhancements.trebleFilter);
    tail = enhancements.trebleFilter;
  }

  // VLC-style Amplifier gain stage (0–200%)
  if (enhancements?.outputGain) {
    const ampLinear = amplifierGain(enhancements.amplifierPercent ?? 100);
    enhancements.outputGain.gain.setTargetAtTime(ampLinear, context.currentTime, 0.02);
    tail.connect(enhancements.outputGain);
    tail = enhancements.outputGain;
  }

  // Loudness leveling OR protective soft-limiter when boosting >100%
  const wantsLimiter = (enhancements?.limiter ?? true) && (enhancements?.amplifierPercent ?? 100) > 100;
  if (enhancements?.compressor && (enhancements.loudness || wantsLimiter)) {
    const comp = enhancements.compressor;
    if (enhancements.loudness) {
      comp.threshold.setTargetAtTime(-24, context.currentTime, 0.02);
      comp.knee.setTargetAtTime(18, context.currentTime, 0.02);
      comp.ratio.setTargetAtTime(6, context.currentTime, 0.02);
      comp.attack.setTargetAtTime(0.008, context.currentTime, 0.02);
      comp.release.setTargetAtTime(0.22, context.currentTime, 0.02);
    } else {
      // Brickwall-style transparent peak limiter to prevent harsh digital clipping at 101–200%
      comp.threshold.setTargetAtTime(-1.5, context.currentTime, 0.02);
      comp.knee.setTargetAtTime(6, context.currentTime, 0.02);
      comp.ratio.setTargetAtTime(16, context.currentTime, 0.02);
      comp.attack.setTargetAtTime(0.003, context.currentTime, 0.02);
      comp.release.setTargetAtTime(0.09, context.currentTime, 0.02);
    }
    tail.connect(comp);
    tail = comp;
  }

  // Stereo L/R balance
  if (enhancements?.panner) {
    enhancements.panner.pan.setTargetAtTime(bounded(enhancements.balance, -1, 1, 0), context.currentTime, 0.02);
    tail.connect(enhancements.panner);
    tail = enhancements.panner;
  }

  tail.connect(dest);
}

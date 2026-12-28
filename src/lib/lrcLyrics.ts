/** Synchronized LRC lyrics parser. Plain text only — zero HTML interpretation. */
export type LyricLine = { timeSec: number; text: string };

export function parseLrc(input: string): LyricLine[] {
  const lines: LyricLine[] = [];
  const rawLines = String(input ?? "").slice(0, 512_000).split(/\r?\n/);
  const tagRe = /\[(\d{1,3}):([0-5]\d)(?:\.(\d{1,3}))?\]/g;
  for (const raw of rawLines) {
    const timestamps: number[] = [];
    let match: RegExpExecArray | null;
    tagRe.lastIndex = 0;
    while ((match = tagRe.exec(raw)) !== null) {
      const mins = Number(match[1]);
      const secs = Number(match[2]);
      const frac = match[3] ? Number(match[3].padEnd(3, "0")) / 1000 : 0;
      timestamps.push(mins * 60 + secs + frac);
    }
    if (!timestamps.length) continue;
    const text = raw.replace(tagRe, "").trim();
    if (!text) continue;
    for (const timeSec of timestamps) {
      lines.push({ timeSec, text: text.slice(0, 400) });
    }
  }
  return lines.sort((a, b) => a.timeSec - b.timeSec).slice(0, 5000);
}

export function activeLyricIndex(lines: LyricLine[], positionSec: number): number {
  let active = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].timeSec <= positionSec) active = i;
    else break;
  }
  return active;
}

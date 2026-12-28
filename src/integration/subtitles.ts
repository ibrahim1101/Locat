/** WebVTT tracks remain local; HTML/SRT documents are not interpreted as captions. */
export async function readWebVtt(file: Pick<File, "size" | "text">): Promise<string> {
  if (file.size > 2 * 1024 * 1024) throw new Error("Subtitles must be smaller than 2 MB");
  const text = await file.text();
  if (!/^\uFEFF?WEBVTT(?:[ \t]|\r?\n|$)/.test(text)) throw new Error("Choose a valid WebVTT file");
  return text;
}

/** SRT is rendered as caption text; markup is escaped rather than interpreted. */
export function srtToWebVtt(input: string): string {
  const blocks = input.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim().split(/\n[ \t]*\n/);
  if (blocks.length > 20000) throw new Error("Subtitles contain too many cues");
  const timestamp = (value: string) => {
    const match = /^(\d{2,3}):([0-5]\d):([0-5]\d),(\d{3})$/.exec(value);
    if (!match) throw new Error("Choose a valid SRT file with numbered, timed cues");
    return ((Number(match[1]) * 60 + Number(match[2])) * 60 + Number(match[3])) * 1000 + Number(match[4]);
  };
  const cues = blocks.map(block => {
    const [number, timing, ...lines] = block.split("\n");
    const times = /^(\d{2,3}:[0-5]\d:[0-5]\d,\d{3})[ \t]+-->[ \t]+(\d{2,3}:[0-5]\d:[0-5]\d,\d{3})[ \t]*$/.exec(timing ?? "");
    if (!/^\d+$/.test(number) || !times || !lines.length || !lines.some(line => line.trim())) throw new Error("Choose a valid SRT file with numbered, timed cues");
    if (timestamp(times[2]) <= timestamp(times[1])) throw new Error("Subtitle cues must end after they start");
    const text = lines.join("\n").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    return `${times[1].replace(",", ".")} --> ${times[2].replace(",", ".")}\n${text}`;
  });
  return `WEBVTT\n\n${cues.join("\n\n")}\n`;
}

export async function readSubtitle(file: Pick<File, "size" | "text" | "name">): Promise<string> {
  if (file.size > 2 * 1024 * 1024) throw new Error("Subtitles must be smaller than 2 MB");
  if (/\.srt$/i.test(file.name)) return srtToWebVtt(await file.text());
  return readWebVtt(file);
}

/** Converted media starts a new zero-based timeline at the requested offset. */
export function alignSubtitleTimeline(track: Pick<TextTrack, "cues" | "removeCue">, offset: number): void {
  if (!Number.isFinite(offset) || offset <= 0 || !track.cues) return;
  for (const cue of Array.from(track.cues)) {
    if (cue.endTime <= offset) track.removeCue(cue);
    else {
      cue.startTime = Math.max(0, cue.startTime - offset);
      cue.endTime -= offset;
    }
  }
}

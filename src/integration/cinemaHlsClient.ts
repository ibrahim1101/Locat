import { CONVERSION_HEIGHTS, safeHlsPlaylistUrl, type ConversionHeight } from "./cinemaDelivery";

const STREAM_ID_RE = /^\/api\/media\/stream\/([a-f0-9]{64})$/;
const SESSION_ID_RE = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;

export type HlsSessionInfo = {
  sessionId: string;
  playlistUrl: string;
  mode: "remux" | "transcode";
  height: number | null;
  startSeconds: number;
  durationSeconds: number | null;
  ready: boolean;
};

/** Extract the 64-hex media ID from a validated `/api/media/stream/<id>` URL. */
export function mediaIdFromStreamUrl(streamUrl: string | null): string | null {
  if (!streamUrl) return null;
  const match = STREAM_ID_RE.exec(streamUrl);
  return match ? match[1] : null;
}

/** Start a session-scoped fMP4 HLS stream on the Locat backend. */
export async function startHlsSession(
  streamUrl: string,
  options: {
    mode?: "remux" | "transcode";
    height?: ConversionHeight;
    audioIndex?: number | null;
    startSeconds?: number;
    signal?: AbortSignal;
  } = {},
): Promise<HlsSessionInfo> {
  const mediaId = mediaIdFromStreamUrl(streamUrl);
  if (!mediaId) throw new Error("Invalid server media stream URL");
  const mode = options.mode === "remux" ? "remux" : "transcode";
  const height: ConversionHeight = options.height && CONVERSION_HEIGHTS.includes(options.height) ? options.height : 1080;
  const startSeconds = Number.isFinite(options.startSeconds) ? Math.max(0, Math.min(86400, Math.floor(options.startSeconds!))) : 0;
  const audioIndex = options.audioIndex !== null && options.audioIndex !== undefined && Number.isSafeInteger(options.audioIndex) && options.audioIndex >= 0 && options.audioIndex <= 999
    ? options.audioIndex
    : null;

  const response = await fetch(`/api/media/hls/${mediaId}`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ mode, height, audioIndex, startSeconds }),
    signal: options.signal,
  });

  const payload = await response.json().catch(() => null) as (Record<string, unknown> | null);
  if (!response.ok) {
    const message = typeof payload?.error === "string" ? payload.error : `HLS session failed (${response.status})`;
    throw new Error(message);
  }
  const sessionId = typeof payload?.sessionId === "string" && SESSION_ID_RE.test(payload.sessionId) ? payload.sessionId : null;
  const playlistUrl = safeHlsPlaylistUrl(payload?.playlistUrl);
  if (!sessionId || !playlistUrl) {
    throw new Error("Server returned an invalid HLS session descriptor");
  }
  return {
    sessionId,
    playlistUrl,
    mode: payload?.mode === "remux" ? "remux" : "transcode",
    height: typeof payload?.height === "number" ? payload.height : null,
    startSeconds: typeof payload?.startSeconds === "number" ? payload.startSeconds : startSeconds,
    durationSeconds: typeof payload?.durationSeconds === "number" ? payload.durationSeconds : null,
    ready: Boolean(payload?.ready),
  };
}

/** Best-effort release of an active HLS FFmpeg session on close/switch/seek. */
export function stopHlsSession(sessionId: string): void {
  if (!SESSION_ID_RE.test(sessionId)) return;
  void fetch(`/api/media/hls/${sessionId}`, {
    method: "DELETE",
    credentials: "same-origin",
    keepalive: true,
  }).catch(() => { /* server idle TTL cleans up if tab closed */ });
}

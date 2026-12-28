import { safeMediaUrl } from "./mediaSource";
import type { LocalMediaItem } from "./localMediaStore";
export type DeliveryMode = "direct" | "remux" | "transcode";
export type ConversionHeight = 2160 | 1440 | 1080 | 720 | 480 | 360 | 240 | 144;
export const CONVERSION_HEIGHTS: ConversionHeight[] = [2160, 1440, 1080, 720, 480, 360, 240, 144];
export type MediaProbe = { container: string; videoCodec: string | null; audioCodec: string | null; durationSeconds: number | null; width: number | null; height: number | null; strategy: "direct" | "remux" | "transcode" | "unsupported"; reason: string; audioTracks: { index: number; codec: string; language: string; title: string }[] };
export function deliveryUrl(item: LocalMediaItem, mode: DeliveryMode, audioIndex: number | null, startSeconds = 0, maxHeight: ConversionHeight = 1080): string | null {
  const direct = safeMediaUrl(item);
  if (!direct) return null;
  if (mode === "direct") return direct;
  if(!CONVERSION_HEIGHTS.includes(maxHeight))throw new Error("Invalid conversion resolution");
  if(mode==="remux"&&startSeconds>0)throw new Error("Remux cannot seek; choose H.264/AAC conversion");
  if (!Number.isSafeInteger(startSeconds) || startSeconds < 0 || startSeconds > 86400) throw new Error("Invalid conversion start position");
  if (audioIndex !== null && (!Number.isSafeInteger(audioIndex) || audioIndex < 0 || audioIndex > 999)) throw new Error("Invalid audio track");
  return direct + `?mode=${mode}${audioIndex === null ? "" : `&audio=${audioIndex}`}${startSeconds ? `&start=${startSeconds}` : ""}${mode==='transcode'&&maxHeight!==1080?`&height=${maxHeight}`:''}`;
}
export function safeHlsPlaylistUrl(value: unknown): string | null {
  return typeof value === "string" && /^\/api\/media\/hls\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\/playlist\.m3u8$/.test(value) ? value : null;
}
export function nativeHlsSupported(): boolean {
  if (typeof document === "undefined") return false;
  const video = document.createElement("video");
  return typeof video.canPlayType === "function" && Boolean(video.canPlayType("application/vnd.apple.mpegurl"));
}

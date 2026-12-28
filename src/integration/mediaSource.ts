import type { LocalMediaItem } from "./localMediaStore";
/** Server media may only point to the application's authenticated streaming route (or Android's local MediaStore bridge). */
export function safeMediaUrl(item: Pick<LocalMediaItem, "streamUrl">): string | null {
  if (!item.streamUrl) return null;
  if (/^\/api\/device-media\/[a-f0-9]{32}\/[a-f0-9]{32}$/.test(item.streamUrl) || /^\/api\/media\/stream\/[a-f0-9]{64}$/.test(item.streamUrl)) {
    return item.streamUrl;
  }
  if (typeof window !== "undefined" && Boolean((window as { LocatMediaStore?: unknown }).LocatMediaStore) && (/^https:\/\/appassets\.androidplatform\.net\/locat-media\/(?:images|video|audio)\/\d+$/.test(item.streamUrl) || /^http:\/\/127\.0\.0\.1:\d+\/locat-media\/[a-f0-9]+\/(?:images|video|audio)\/\d+$/.test(item.streamUrl))) {
    return item.streamUrl;
  }
  return null;
}
export function mergeMedia(local: LocalMediaItem[], server: LocalMediaItem[]): LocalMediaItem[] {
  const metadata = new Map(local.filter(item => item.source === "server").map(item => [item.id, item]));
  return [...local.filter(item => item.source !== "server"), ...server.map(item => {
    const saved = metadata.get(item.id);
    return saved ? { ...item, favorite: saved.favorite, position: saved.position, playbackMode: saved.playbackMode, playbackAudio: saved.playbackAudio, playbackHeight: saved.playbackHeight, album: saved.album, tags: saved.tags } : item;
  })];
}

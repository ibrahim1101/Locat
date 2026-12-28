import { expect, it } from "vitest";
import { deliveryUrl, safeHlsPlaylistUrl } from "./cinemaDelivery";
import type { LocalMediaItem } from "./localMediaStore";
it("builds only authenticated media delivery URLs and bounded audio indices", () => {
  const item = { streamUrl: "/api/media/stream/" + "a".repeat(64) } as LocalMediaItem;
  expect(deliveryUrl(item, "direct", null)).toBe(item.streamUrl);
  expect(deliveryUrl(item, "remux", 2)).toBe(item.streamUrl + "?mode=remux&audio=2");
  expect(deliveryUrl(item, "transcode", null)).toBe(item.streamUrl + "?mode=transcode");
  expect(deliveryUrl(item, "transcode", 2, 75, 720)).toBe(item.streamUrl + "?mode=transcode&audio=2&start=75&height=720");
  expect(deliveryUrl(item, "transcode", null, 0, 480)).toBe(item.streamUrl + "?mode=transcode&height=480");
  expect(deliveryUrl(item, "remux", null, 0, 480)).toBe(item.streamUrl + "?mode=remux");
  expect(deliveryUrl(item, "transcode", 2, 75)).toBe(item.streamUrl + "?mode=transcode&audio=2&start=75");
  expect(deliveryUrl(item, "transcode", null, 86400)).toBe(item.streamUrl + "?mode=transcode&start=86400");
  expect(()=>deliveryUrl(item,"remux",null,2)).toThrow("Remux cannot seek");
  expect(() => deliveryUrl(item, "transcode", null, -1)).toThrow("start position");
  expect(() => deliveryUrl(item, "transcode", null, 86401)).toThrow("start position");
  expect(() => deliveryUrl(item, "transcode", null, 1.5)).toThrow("start position");
  expect(() => deliveryUrl(item, "remux", -1)).toThrow("audio track");
  expect(deliveryUrl({ streamUrl: "https://attacker.test" } as LocalMediaItem, "remux", null)).toBeNull();
});

it("accepts only same-origin UUID HLS playlist URLs", () => {
  const valid = "/api/media/hls/12345678-1234-1234-1234-123456789abc/playlist.m3u8";
  expect(safeHlsPlaylistUrl(valid)).toBe(valid);
  expect(safeHlsPlaylistUrl("https://evil.test" + valid)).toBeNull();
  expect(safeHlsPlaylistUrl("/api/media/hls/../secret/playlist.m3u8")).toBeNull();
  expect(safeHlsPlaylistUrl("/api/media/hls/12345678-1234-1234-1234-123456789abc/other.m3u8")).toBeNull();
});

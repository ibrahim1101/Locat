import { expect, it } from "vitest";
import { activeLyricIndex, parseLrc } from "./lrcLyrics";

it("parses synchronized LRC lines including repeated timestamps and tracks active index", () => {
  const lines = parseLrc("[00:10.50]First line\n[00:05.00][00:20.00]Chorus");
  expect(lines).toHaveLength(3);
  expect(lines[0]).toEqual({ timeSec: 5, text: "Chorus" });
  expect(activeLyricIndex(lines, 2)).toBe(-1);
  expect(activeLyricIndex(lines, 11)).toBe(1);
  expect(activeLyricIndex(lines, 25)).toBe(2);
});

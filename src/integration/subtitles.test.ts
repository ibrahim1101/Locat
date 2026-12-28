import { expect, it } from "vitest";
import { alignSubtitleTimeline, readSubtitle, readWebVtt, srtToWebVtt } from "./subtitles";
it("accepts WebVTT/BOM headers and rejects HTML, SRT and oversized input", async () => {
  const text = "WEBVTT\n\n00:00.000 --> 00:01.000\nHello\n";
  expect(await readWebVtt({ size: text.length, text: async () => text })).toBe(text);
  expect(await readWebVtt({ size: 9, text: async () => "\uFEFFWEBVTT\n" })).toContain("WEBVTT");
  await expect(readWebVtt({ size: 10, text: async () => "<html></html>" })).rejects.toThrow("WebVTT");
  await expect(readWebVtt({ size: 10, text: async () => "1\n00:00,000 --> 00:01,000" })).rejects.toThrow("WebVTT");
  await expect(readWebVtt({ size: 3 * 1024 * 1024, text: async () => text })).rejects.toThrow("2 MB");
});

it("converts BOM, CRLF, multiline SRT cues and escapes caption markup", async () => {
  const source = '\uFEFF1\r\n00:00:01,250 --> 00:00:03,500\r\nHello & <b>world</b>\r\nSecond line\r\n\r\n2\r\n01:02:03,004 --> 01:02:04,005\r\nLater';
  const result = await readSubtitle({name:'captions.SRT',size:source.length,text:async()=>source});
  expect(result).toBe('WEBVTT\n\n00:00:01.250 --> 00:00:03.500\nHello &amp; &lt;b&gt;world&lt;/b&gt;\nSecond line\n\n01:02:03.004 --> 01:02:04.005\nLater\n');
  expect(await readSubtitle({name:'captions.vtt',size:7,text:async()=> 'WEBVTT\n'})).toBe('WEBVTT\n');
});

it("rejects malformed SRT timing, empty cues and documents", () => {
  for (const source of ['', '<html>bad</html>', '1\n00:60:00,000 --> 00:61:00,000\nBad', '1\n00:00:02,000 --> 00:00:01,000\nBackwards', '1\n00:00:01,000 --> 00:00:01,000\nZero', '1\n00:00:01,000 --> 00:00:02,000']) {
    expect(()=>srtToWebVtt(source)).toThrow();
  }
});

it("bounds SRT cues and refuses oversized files before reading", async () => {
  expect(()=>srtToWebVtt(Array(20001).fill('1\n00:00:00,000 --> 00:00:01,000\nCaption').join('\n\n'))).toThrow('too many');
  let reads=0;
  await expect(readSubtitle({name:'large.srt',size:3*1024*1024,text:async()=>{reads++;return '';}})).rejects.toThrow('2 MB');
  expect(reads).toBe(0);
});

it("aligns captions to conversion seek offsets and removes elapsed cues", () => {
  const expired={startTime:2,endTime:5}, overlapping={startTime:8,endTime:12}, future={startTime:15,endTime:18};
  const cues=[expired,overlapping,future];
  const track={cues:cues as unknown as TextTrackCueList,removeCue:(cue:TextTrackCue)=>{cues.splice(cues.indexOf(cue),1);}};
  alignSubtitleTimeline(track,10);
  expect(cues).toEqual([{startTime:0,endTime:2},{startTime:5,endTime:8}]);
  alignSubtitleTimeline(track,0);expect(cues[1].startTime).toBe(5);
});

import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LiveAudioPlayer } from "./LiveAudioPlayer";
const update=vi.hoisted(()=>vi.fn(async()=>{}));
vi.mock('./liveMedia',()=>({useLiveMedia:()=>({update})}));
vi.mock("../app/session", () => ({ useSession: () => ({ user: { id: "audio-account" } }) }));
afterEach(() => { vi.useRealTimers();vi.clearAllMocks();vi.unstubAllGlobals(); vi.restoreAllMocks(); localStorage.clear(); });
it("renders Apple Music controls and links to Equalizer studio", () => {
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
  vi.stubGlobal("URL", { createObjectURL: () => "blob:audio-fixture", revokeObjectURL: vi.fn() });
  const item = { id: "one", name: "My song.mp3", file: new Blob(), kind: "audio" as const, size: 1, album: "Imported", position: 0, addedAt: 1, favorite: false };
  const { unmount } = render(<LiveAudioPlayer items={[item]} initialId="one" onClose={() => {}} />);
  expect(screen.getByRole("button", { name: /^Play$/ })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Music options" }));
  expect(screen.getByRole("link", { name: /Equalizer/ })).toHaveAttribute("href", "/equalizer");
  unmount();
  expect(HTMLMediaElement.prototype.pause).toHaveBeenCalledOnce();
  expect(HTMLMediaElement.prototype.load).toHaveBeenCalledOnce();
});

it('allows manual queue navigation while repeat-one still replays an ended track',()=>{
 vi.spyOn(HTMLMediaElement.prototype,'pause').mockImplementation(()=>{});vi.spyOn(HTMLMediaElement.prototype,'load').mockImplementation(()=>{});const play=vi.spyOn(HTMLMediaElement.prototype,'play').mockResolvedValue();
 vi.stubGlobal('URL',{createObjectURL:()=> 'blob:audio',revokeObjectURL:vi.fn()});
 const items=['First','Second','Third'].map((name,index)=>({id:String(index),name:name+'.mp3',file:new Blob(),kind:'audio' as const,size:1,album:'Imported',position:0,addedAt:1,favorite:false}));
 const view=render(<LiveAudioPlayer items={items} initialId="1" onClose={()=>{}}/>);const audio=view.container.querySelector('audio')!;
 fireEvent.click(screen.getByRole('button',{name:'Repeat: off'}));fireEvent.click(screen.getByRole('button',{name:'Repeat: all'}));
 audio.currentTime=4;fireEvent.click(screen.getByRole('button',{name:'Previous'}));expect(audio.currentTime).toBe(0);expect(screen.getByRole('heading',{name:'Second.mp3'})).toBeVisible();
 fireEvent.click(screen.getByRole('button',{name:'Next'}));expect(screen.getByRole('heading',{name:'Third.mp3'})).toBeVisible();
 audio.currentTime=2;fireEvent.ended(audio);expect(audio.currentTime).toBe(0);expect(play).toHaveBeenCalledOnce();expect(screen.getByRole('heading',{name:'Third.mp3'})).toBeVisible();
 fireEvent.click(screen.getByRole('button',{name:'Previous'}));expect(screen.getByRole('heading',{name:'Second.mp3'})).toBeVisible();
 view.unmount();
});

it('restores music once and checkpoints periodic, pagehide and completed positions',async()=>{
 vi.useFakeTimers();vi.spyOn(HTMLMediaElement.prototype,'pause').mockImplementation(()=>{});vi.spyOn(HTMLMediaElement.prototype,'load').mockImplementation(()=>{});vi.spyOn(HTMLMediaElement.prototype,'play').mockResolvedValue();
 vi.stubGlobal('URL',{createObjectURL:()=> 'blob:resume-audio',revokeObjectURL:vi.fn()});
 const item={id:'resume',name:'Resume.mp3',file:new Blob(),kind:'audio' as const,size:1,album:'Imported',position:42,addedAt:1,favorite:false};
 const view=render(<LiveAudioPlayer items={[item]} initialId={item.id} onClose={()=>{}}/>);await act(()=>vi.advanceTimersByTimeAsync(1));
 const audio=view.container.querySelector('audio')!;Object.defineProperty(audio,'duration',{value:120});fireEvent.loadedMetadata(audio);expect(audio.currentTime).toBe(42);
 audio.currentTime=45;fireEvent.timeUpdate(audio);fireEvent.loadedMetadata(audio);expect(audio.currentTime).toBe(45);
 expect(HTMLMediaElement.prototype.play).toHaveBeenCalledOnce();
 await act(()=>vi.advanceTimersByTimeAsync(10000));expect(update).toHaveBeenLastCalledWith(expect.objectContaining({id:'resume',position:45}));
 audio.currentTime=60;fireEvent.timeUpdate(audio);fireEvent(window,new Event('pagehide'));expect(update).toHaveBeenLastCalledWith(expect.objectContaining({position:60}));
 fireEvent.ended(audio);expect(update).toHaveBeenLastCalledWith(expect.objectContaining({position:0}));
 view.unmount();expect(vi.getTimerCount()).toBe(0);
});

it('reports a browser autoplay rejection without losing the resumed source',async()=>{
 vi.useFakeTimers();vi.spyOn(HTMLMediaElement.prototype,'pause').mockImplementation(()=>{});vi.spyOn(HTMLMediaElement.prototype,'load').mockImplementation(()=>{});vi.spyOn(HTMLMediaElement.prototype,'play').mockRejectedValue(new Error('Playback requires a user gesture'));
 vi.stubGlobal('URL',{createObjectURL:()=> 'blob:blocked-audio',revokeObjectURL:vi.fn()});
 const item={id:'blocked',name:'Blocked.mp3',file:new Blob(),kind:'audio' as const,size:1,album:'Imported',position:5,addedAt:1,favorite:false};
 const view=render(<LiveAudioPlayer items={[item]} initialId={item.id} onClose={()=>{}}/>);await act(()=>vi.advanceTimersByTimeAsync(1));
 const audio=view.container.querySelector('audio')!;Object.defineProperty(audio,'duration',{value:120});await act(async()=>{fireEvent.loadedMetadata(audio);await Promise.resolve();});
 expect(screen.getByRole('alert')).toHaveTextContent('Playback requires a user gesture');expect(audio.currentTime).toBe(5);expect(audio).toHaveAttribute('src','blob:blocked-audio');view.unmount();
});

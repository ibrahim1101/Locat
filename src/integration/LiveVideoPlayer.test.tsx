import {fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {StrictMode,type ReactNode} from 'react';
import type {PlaybackView} from '../contracts';
import type {LocalMediaItem} from './localMediaStore';
import {LiveVideoPlayer} from './LiveVideoPlayer';
const {update}=vi.hoisted(()=>({update:vi.fn()}));
vi.mock('./liveMedia',()=>({useLiveMedia:()=>({update})}));
vi.mock('../screens/cinema/VideoPlayer',()=>({PlayerChrome:({surface,state}:{surface:ReactNode;state:PlaybackView})=><div>{surface}<p>{state.error?.message ?? state.state}</p></div>}));
afterEach(()=>{vi.restoreAllMocks();vi.clearAllMocks();});
function setup(autoStart=false,onEnded=vi.fn()){
 vi.spyOn(URL,'createObjectURL').mockReturnValue('blob:video');vi.spyOn(URL,'revokeObjectURL').mockImplementation(()=>{});
 vi.spyOn(HTMLMediaElement.prototype,'pause').mockImplementation(()=>{});vi.spyOn(HTMLMediaElement.prototype,'load').mockImplementation(()=>{});
 const result=render(<LiveVideoPlayer item={{id:'v',kind:'video',name:'video.mp4',file:new Blob(),position:15} as LocalMediaItem} autoStart={autoStart} onEnded={onEnded} onClose={()=>{}}/>);
 const video=result.container.querySelector('video')!;Object.defineProperty(video,'duration',{value:120});Object.defineProperty(video,'readyState',{value:4});return {...result,video,onEnded};
}
it('resumes manually selected videos and advances only after an actual ended event',async()=>{
 const play=vi.spyOn(HTMLMediaElement.prototype,'play').mockResolvedValue();const {video,onEnded,unmount}=setup();
 fireEvent.loadedMetadata(video);expect(video.currentTime).toBe(15);expect(play).not.toHaveBeenCalled();expect(onEnded).not.toHaveBeenCalled();
 Object.defineProperty(video,'ended',{value:true});fireEvent.ended(video);expect(onEnded).toHaveBeenCalledOnce();expect(update).toHaveBeenCalledWith(expect.objectContaining({id:'v',position:0}));
 unmount();await waitFor(()=>expect(video.hasAttribute('src')).toBe(false));
});
it('attempts queued playback and reports a browser autoplay rejection',async()=>{
 const play=vi.spyOn(HTMLMediaElement.prototype,'play').mockRejectedValue(new Error('Playback requires a user gesture'));
 const {video,unmount}=setup(true);fireEvent.loadedMetadata(video);await screen.findByText('Playback requires a user gesture');
 await waitFor(()=>expect(play).toHaveBeenCalledOnce());unmount();
});

it('retains the server source during development StrictMode ref replay',async()=>{
 vi.spyOn(HTMLMediaElement.prototype,'pause').mockImplementation(()=>{});vi.spyOn(HTMLMediaElement.prototype,'load').mockImplementation(()=>{});
 const item={id:'server:'+ 'a'.repeat(64),kind:'video',name:'server.mp4',source:'server',streamUrl:'/api/media/stream/'+ 'a'.repeat(64),file:new Blob(),position:0} as LocalMediaItem;
 const result=render(<StrictMode><LiveVideoPlayer item={item} onClose={()=>{}}/></StrictMode>);
 const video=result.container.querySelector('video')!;
 await Promise.resolve();expect(video).toHaveAttribute('src',item.streamUrl);
 result.unmount();await waitFor(()=>expect(video.hasAttribute('src')).toBe(false));
});

it('loads SRT locally as a subtitle track and preserves it after an invalid replacement',async()=>{
 const {container,unmount}=setup();
 const input=screen.getByLabelText('Load WebVTT or SRT subtitles');
 const valid=new File([], 'English.srt');
 Object.defineProperty(valid,'text',{value:async()=> '1\n00:00:01,000 --> 00:00:03,000\nHello'});
 fireEvent.change(input,{target:{files:[valid]}});
 await waitFor(()=>expect(container.querySelector('track')).toHaveAttribute('label','English.srt'));
 expect(URL.createObjectURL).toHaveBeenCalledWith(expect.any(Blob));
 const invalid=new File([], 'Broken.srt');Object.defineProperty(invalid,'text',{value:async()=> '<html>Invalid</html>'});
 fireEvent.change(input,{target:{files:[invalid]}});
 await screen.findByText('Choose a valid SRT file with numbered, timed cues');
 expect(container.querySelector('track')).toHaveAttribute('label','English.srt');
 unmount();expect(URL.revokeObjectURL).toHaveBeenCalled();
});

it('ignores obsolete subtitle reads and avoids creating URLs after unmount',async()=>{
 const {container,unmount}=setup();const input=screen.getByLabelText('Load WebVTT or SRT subtitles');
 let finish:(text:string)=>void=()=>{};
 const slow=new File([],'Old.srt');Object.defineProperty(slow,'text',{value:()=>new Promise<string>(resolve=>{finish=resolve;})});
 const fresh=new File([],'New.srt');Object.defineProperty(fresh,'text',{value:async()=> '1\n00:00:01,000 --> 00:00:02,000\nNew'});
 fireEvent.change(input,{target:{files:[slow]}});fireEvent.change(input,{target:{files:[fresh]}});
 await waitFor(()=>expect(container.querySelector('track')).toHaveAttribute('label','New.srt'));
 finish('1\n00:00:01,000 --> 00:00:02,000\nOld');await Promise.resolve();await Promise.resolve();
 expect(container.querySelector('track')).toHaveAttribute('label','New.srt');
 fireEvent.change(input,{target:{files:[slow]}});unmount();const allocated=vi.mocked(URL.createObjectURL).mock.calls.length;
 finish('1\n00:00:01,000 --> 00:00:02,000\nOld');await Promise.resolve();await Promise.resolve();
 expect(URL.createObjectURL).toHaveBeenCalledTimes(allocated);
});

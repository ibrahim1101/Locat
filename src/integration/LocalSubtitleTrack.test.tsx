import { fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { LocalSubtitleTrack } from './LocalSubtitleTrack';
const originalTrack=Object.getOwnPropertyDescriptor(HTMLTrackElement.prototype,'track');
afterEach(()=>{if(originalTrack)Object.defineProperty(HTMLTrackElement.prototype,'track',originalTrack);else Reflect.deleteProperty(HTMLTrackElement.prototype,'track');});
it('handles native non-bubbling load once and preserves the captions-off preference',()=>{
 const cues=[{startTime:2,endTime:3},{startTime:5,endTime:12}];
 const track={cues,mode:'disabled',removeCue:(cue:typeof cues[number])=>cues.splice(cues.indexOf(cue),1)};
 Object.defineProperty(HTMLTrackElement.prototype,'track',{configurable:true,get:()=>track});
 const view=render(<video><LocalSubtitleTrack url="blob:captions" name="English" offset={4} active /></video>);
 const element=view.container.querySelector('track')!;
 expect(track.mode).toBe('hidden');
 fireEvent(element,new Event('load',{bubbles:false}));expect(cues).toEqual([{startTime:1,endTime:8}]);expect(track.mode).toBe('showing');
 Object.defineProperty(element,'readyState',{value:2});
 view.rerender(<video><LocalSubtitleTrack url="blob:captions" name="English" offset={4} active={false}/></video>);
 expect(track.mode).toBe('disabled');expect(cues).toEqual([{startTime:1,endTime:8}]);
 fireEvent(element,new Event('load',{bubbles:false}));expect(track.mode).toBe('disabled');expect(cues).toEqual([{startTime:1,endTime:8}]);
 view.unmount();
});

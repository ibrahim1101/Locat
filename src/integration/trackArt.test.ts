import {expect,it} from 'vitest';
import {trackArt} from './trackArt';
it('reads bounded ID3 cover frames and ignores truncated and unsupported input',()=>{
 const img=[255,216,255,12,33,255,217];
 const payload=[0,...new TextEncoder().encode('image/jpeg'),0,3,0,...img];
 const tag=Uint8Array.from([73,68,51,3,0,0,0,0,0,10+payload.length,65,80,73,67,0,0,0,payload.length,0,0,...payload]);
 expect(trackArt(tag)?.size).toBe(img.length);
 expect(trackArt(tag.slice(0,-1))).toBeUndefined();
 tag[3]=2;expect(trackArt(tag)).toBeUndefined();
});

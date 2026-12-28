import { afterEach, expect, it, vi } from 'vitest';
import { inspectMedia, validateMediaProbe } from './mediaInspection';
const url='/api/media/stream/'+'a'.repeat(64);
const probe={container:'matroska',videoCodec:'h264',audioCodec:'ac3',width:1920,height:1080,durationSeconds:120,strategy:'remux',reason:'Copy video, convert audio',audioTracks:[{index:1,codec:'ac3',language:'en',title:'English'}]};
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();});
it('accepts bounded real details and rejects malformed controls',()=>{
 expect(validateMediaProbe(probe)).toEqual(probe);
 for(const patch of [{durationSeconds:NaN},{width:-1},{height:Infinity},{audioTracks:[null]},{audioTracks:[{...probe.audioTracks[0],index:1000}]},{audioTracks:[...probe.audioTracks,...probe.audioTracks]},{reason:'x'.repeat(501)},{strategy:'invented'},{audioTracks:Array(33).fill(probe.audioTracks[0])}])expect(()=>validateMediaProbe({...probe,...patch})).toThrow('invalid media details');
});
it('uses only a same-origin inspection route and never requests conversion',async()=>{
 const fetcher=vi.fn(async()=>new Response(JSON.stringify(probe)));vi.stubGlobal('fetch',fetcher);
 expect(await inspectMedia(url,new AbortController().signal)).toEqual(probe);
 expect(fetcher).toHaveBeenCalledWith(url.replace('/stream/','/probe/'),expect.objectContaining({credentials:'same-origin',redirect:'error',cache:'no-store'}));
 await expect(inspectMedia('https://other.test'+url,new AbortController().signal)).rejects.toThrow();
 expect(fetcher).toHaveBeenCalledTimes(1);
});
it('bounds advertised and streamed bodies and rejects invalid UTF8 or JSON',async()=>{
 for(const response of [new Response('x',{headers:{'content-length':'65537'}}),new Response('x'.repeat(65537)),new Response(new Uint8Array([255])),new Response('null')]){
  vi.stubGlobal('fetch',vi.fn(async()=>response));await expect(inspectMedia(url,new AbortController().signal)).rejects.toThrow('invalid media details');
 }
});
it('keeps a useful bounded server failure reason',async()=>{
 vi.stubGlobal('fetch',vi.fn(async()=>new Response(JSON.stringify({error:'FFprobe unavailable'}),{status:503})));
 await expect(inspectMedia(url,new AbortController().signal)).rejects.toThrow('FFprobe unavailable');
});
it('times out a stalled fetch and clears request resources',async()=>{
 vi.useFakeTimers();
 vi.stubGlobal('fetch',vi.fn((_url:string,options:RequestInit)=>new Promise<Response>((_resolve,reject)=>options.signal?.addEventListener('abort',()=>reject(new DOMException('Aborted','AbortError')),{once:true}))));
 const result=expect(inspectMedia(url,new AbortController().signal)).rejects.toThrow('timed out');
 await vi.advanceTimersByTimeAsync(15000);await result;expect(vi.getTimerCount()).toBe(0);
});
it('cancels body reads and preserves caller cancellation',async()=>{
 vi.useFakeTimers();let cancelled=false;
 vi.stubGlobal('fetch',vi.fn(async(_url:string,options:RequestInit)=>new Response(new ReadableStream({start(controller){options.signal?.addEventListener('abort',()=>controller.error(new DOMException('Aborted','AbortError')));},cancel(){cancelled=true;}}))));
 const control=new AbortController();const result=expect(inspectMedia(url,control.signal)).rejects.toMatchObject({name:'AbortError'});
 await Promise.resolve();control.abort();await result;expect(vi.getTimerCount()).toBe(0);
 // An errored stream does not invoke its underlying cancel callback.
 expect(cancelled).toBe(false);
 const fetcher=vi.mocked(fetch);await expect(inspectMedia(url,control.signal)).rejects.toMatchObject({name:'AbortError'});expect(fetcher).toHaveBeenCalledTimes(1);
});

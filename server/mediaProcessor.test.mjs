import { mediaExecutable } from './mediaExecutables.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, open, readFile, writeFile, rm, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { Writable } from 'node:stream';
import { createServer } from 'node:http';
import { playbackStrategy, probeMedia, createMediaProcessor } from './mediaProcessor.mjs';
const exec = promisify(execFile);
test('seekable authorized input probes tail metadata and decodes a late scene without scanning a sparse gap',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'locat-tail-metadata-'));let fd;
 try{
  const file=join(dir,'tail.mp4');
  await exec(mediaExecutable('ffmpeg'),['-v','error','-f','lavfi','-i','color=c=red:s=160x90:r=10:d=60','-f','lavfi','-i','color=c=blue:s=160x90:r=10:d=60','-f','lavfi','-i','sine=frequency=440:duration=120','-filter_complex','[0:v][1:v]concat=n=2:v=1:a=0[v]','-map','[v]','-map','2:a','-c:v','libx264','-threads','1','-g','20','-pix_fmt','yuv420p','-c:a','aac','-y',file]);
  const original=await readFile(file);let offset=0;
  while(original.toString('ascii',offset+4,offset+8)!=='moov'){const size=original.readUInt32BE(offset);assert.ok(size>=8);offset+=size;assert.ok(offset<original.length);}
  const moov=original.subarray(offset),gap=64*1024*1024,free=Buffer.alloc(8);free.writeUInt32BE(gap);free.write('free',4);
  fd=await open(file,'r+');await fd.write(free,0,8,offset);await fd.truncate(offset+gap+moov.length);await fd.write(moov,0,moov.length,offset+gap);
  let readBytes=0;
  const authorized={fd:fd.fd,stat:()=>fd.stat(),read:async(...args)=>{const result=await fd.read(...args);readBytes+=result.bytesRead;return result;}};
  const probe=await probeMedia(authorized,{inputMode:'http'});assert.equal(probe.videoCodec,'h264');assert.equal(Math.round(probe.durationSeconds),120);
  const chunks=[],sink=new Writable({write(chunk,_encoding,done){chunks.push(chunk);done();}});sink.writeHead=()=>{};
  const processor=createMediaProcessor({inputMode:'http'});await processor.stream(authorized,sink,{transcode:true,startSeconds:90});
  const output=join(dir,'late.mp4');await writeFile(output,Buffer.concat(chunks));
  const pixel=(await exec(mediaExecutable('ffmpeg'),['-v','error','-i',output,'-frames:v','1','-vf','scale=1:1','-pix_fmt','rgb24','-f','rawvideo','pipe:1'],{encoding:'buffer'})).stdout;
  assert.ok(pixel[2]>200&&pixel[0]<40,'seek must decode the blue scene at 90 seconds');
  assert.ok(readBytes<gap/2,`seekable input must avoid the 64MiB sparse gap (read ${readBytes} bytes)`);assert.equal(processor.active,0);assert.ok((await fd.stat()).isFile());
 }finally{await fd?.close();await rm(dir,{recursive:true,force:true});}
});
test('live conversion emits a playable fragment before the source ends and cancels cleanly', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'locat-fragment-'));
  let fd;
  try {
    const source = join(dir, 'long-gop.mp4');
    await exec(mediaExecutable('ffmpeg'), ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=160x90:rate=25', '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '20', '-c:v', 'libx264', '-threads', '1', '-g', '500', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', '-y', source]);
    // Read at source speed, as on a constrained host. A fast desktop otherwise
    // hides muxer/encoder buffering by finishing the whole fixture immediately.
    const processor = createMediaProcessor({ spawnWorker: (executable, args, options) => {
      const live = [...args]; live.splice(live.indexOf('-i'), 0, '-readrate', '1');
      return spawn(executable, live, options);
    } });
    fd = await open(source, 'r');
    let bytes = Buffer.alloc(0), firstFragment = false;
    const response = new Writable({ write(chunk, _encoding, done) {
      bytes = Buffer.concat([bytes, chunk]);
      let offset=0,moof=false;
      while(offset+8<=bytes.length){
        const size=bytes.readUInt32BE(offset),type=bytes.toString('ascii',offset+4,offset+8);
        if(size<8||offset+size>bytes.length)break;
        if(type==='moof')moof=true;
        if(type==='mdat'&&moof)firstFragment=true;
        offset+=size;
      }
      done();
    } });
    response.writeHead = () => {};
    const pending = processor.stream(fd, response, { transcode: true });
    const deadline = Date.now() + 6500;
    try {
      while (!firstFragment && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 50));
      assert.ok(firstFragment, 'initialization bytes alone are not playable: first moof/mdat must arrive within 6.5 seconds');
      assert.equal(processor.active, 1, 'fragment must arrive while conversion is still running');
      const fragment=join(dir,'startup.mp4');await writeFile(fragment,bytes);
      const decoded=await exec(mediaExecutable('ffmpeg'),['-v','error','-i',fragment,'-map','0:v:0','-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','pipe:1'],{encoding:'buffer'});
      assert.equal(decoded.stdout.length,160*90*3,'startup fragment must actually decode');
    } finally { response.destroy(); await pending; }
    assert.equal(processor.active, 0);
  } finally { await fd?.close(); await rm(dir, { recursive: true, force: true }); }
});
test('original compatibility recommendations distinguish remux, conversion and missing video', () => {
  assert.equal(playbackStrategy('matroska', 'h264', 'ac3').strategy, 'remux');
  assert.match(playbackStrategy('mp4', 'h264', 'alac').reason, /AAC conversion/);
  assert.equal(playbackStrategy('mov,mp4', 'h264', 'aac').strategy, 'direct');
  assert.equal(playbackStrategy('matroska,webm', 'h264', 'aac').strategy, 'remux');
  assert.equal(playbackStrategy('matroska,webm', 'hevc', 'aac').strategy, 'transcode');
  assert.equal(playbackStrategy('mp4', 'av1', 'aac').strategy, 'transcode');
  assert.equal(playbackStrategy('matroska', null, 'aac').strategy, 'unsupported');
});

test('direct stream copies H264 packets and converts selected AC3 audio to decodable AAC', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'locat-audio-conversion-'));
  let fd;
  try {
    const source = join(dir, 'source.mkv'), output = join(dir, 'output.mp4');
    await exec(mediaExecutable('ffmpeg'), ['-v','error','-f','lavfi','-i','testsrc=size=160x90:rate=10','-f','lavfi','-i','sine=frequency=880','-t','2','-c:v','libx264','-threads','1','-pix_fmt','yuv420p','-c:a','ac3','-y',source]);
    fd = await open(source, 'r');
    const probe = await probeMedia(fd);
    assert.equal(probe.strategy, 'remux');
    assert.equal(probe.audioCodec, 'ac3');
    const chunks = [], events = [];
    const response = new Writable({write(chunk, _encoding, done) { chunks.push(chunk); done(); }});
    response.writeHead = status => assert.equal(status, 200);
    const processor = createMediaProcessor();
    await processor.stream(fd, response, {convertAudio:true, audioIndex:probe.audioTracks[0].index, diagnostic:(event, fields)=>events.push({event,...fields})});
    await writeFile(output, Buffer.concat(chunks));
    const result = await exec(mediaExecutable('ffprobe'), ['-v','error','-show_entries','stream=codec_name','-of','json',output]);
    assert.deepEqual(JSON.parse(result.stdout).streams.map(stream=>stream.codec_name), ['h264','aac']);
    const videoHash = async file => (await exec(mediaExecutable('ffmpeg'), ['-v','error','-i',file,'-map','0:v:0','-c','copy','-f','hash','-hash','sha256','pipe:1'])).stdout;
    assert.equal(await videoHash(output), await videoHash(source), 'encoded video packets must remain unchanged');
    const decoded = await exec(mediaExecutable('ffmpeg'), ['-v','error','-i',output,'-map','0:a:0','-f','s16le','pipe:1'], {encoding:'buffer'});
    assert.ok(decoded.stdout.length > 10000);
    assert.ok(events.some(entry=>entry.event==='worker_progress' && entry.outputSeconds>0));
    assert.equal(processor.active, 0);
  } finally { await fd?.close(); await rm(dir, {recursive:true,force:true}); }
});
test('movie inputs cannot fetch a nested network playlist disguised as media',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'locat-input-format-'));let fd,server,requests=0;
 try{
  server=createServer((_req,res)=>{requests++;res.end('unexpected network access');});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const file=join(dir,'disguised.mkv');await writeFile(file,`#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\nhttp://127.0.0.1:${server.address().port}/private.ts\n#EXT-X-ENDLIST\n`);fd=await open(file,'r');
  await assert.rejects(probeMedia(fd,{inputMode:'http'}),error=>error.code==='PROBE_EXIT');
  const response=new Writable({write(_chunk,_encoding,done){done();}});response.writeHead=()=>assert.fail('disguised playlist must not produce success');
  await assert.rejects(createMediaProcessor({inputMode:'http'}).stream(fd,response,{transcode:true}),error=>error.code==='FFMPEG_EARLY_EXIT');
  assert.equal(requests,0,'format allowlist must prevent nested network fetches');
 }finally{server?.closeAllConnections();if(server)await new Promise(resolve=>server.close(resolve));await fd?.close();await rm(dir,{recursive:true,force:true});}
});
test('real FFprobe/FFmpeg process authorized open files, preserve selected audio and release capacity', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'locat-processor-'));
  const source = join(dir, 'source.mkv');
  let server;
  try {
    await exec(mediaExecutable('ffmpeg'), ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=160x90:rate=10', '-f', 'lavfi', '-i', 'sine=frequency=440', '-f', 'lavfi', '-i', 'sine=frequency=880', '-t', '1', '-map', '0:v', '-map', '1:a', '-map', '2:a', '-c:v', 'libx264', '-threads', '1', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-y', source]);
    const fd = await open(source, 'r');
    let probe;
    try { probe = await probeMedia(fd); } finally { await fd.close(); }
    assert.equal(probe.strategy, 'remux'); assert.equal(probe.audioTracks.length, 2);
    assert.equal(probe.width, 160);
    const processor = createMediaProcessor();
    server = createServer(async (req, res) => {
      const fd = await open(source, 'r');
      try { const inspected = await probeMedia(fd); assert.equal(inspected.width,160); assert.ok((await fd.stat()).isFile()); await processor.stream(fd, res, { transcode: req.url === '/transcode', audioIndex: probe.audioTracks[1].index }); }
      catch (error) { if (!res.headersSent) { res.writeHead(error.status ?? 500); res.end(); } else res.destroy(); }
      finally { await fd.close(); }
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    for (const mode of ['remux', 'transcode']) {
      const response = await fetch(`http://127.0.0.1:${server.address().port}/${mode}`);
      assert.equal(response.status, 200);
      const output = join(dir, mode + '.mp4'); await writeFile(output, Buffer.from(await response.arrayBuffer()));
      assert.ok((await readFile(output)).length > 1000);
      const result = JSON.parse((await exec(mediaExecutable('ffprobe'), ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,width,height', '-of', 'json', output])).stdout);
      assert.equal(result.streams.filter(stream => stream.codec_type === 'audio').length, 1);
      const outputVideo = result.streams.find(stream => stream.codec_type === 'video');
      assert.equal(outputVideo.codec_name, 'h264'); assert.equal(outputVideo.width, 160); assert.equal(outputVideo.height, 90);
      const pcm = (await exec(mediaExecutable('ffmpeg'), ['-hide_banner', '-loglevel', 'error', '-i', output, '-ss', '0.1', '-t', '0.5', '-map', '0:a:0', '-ac', '1', '-ar', '8000', '-f', 's16le', 'pipe:1'], { encoding: 'buffer' })).stdout;
      let crossings = 0, previous = 0;
      for (let i = 0; i + 1 < pcm.length; i += 2) { const value = pcm.readInt16LE(i); const sign = value > 20 ? 1 : value < -20 ? -1 : previous; if (previous && sign !== previous) crossings++; previous = sign; }
      const frequency = crossings / 2 / (pcm.length / 2 / 8000);
      assert.ok(frequency > 850 && frequency < 910, 'selected second audio must contain the 880 Hz fixture tone');

    }
    assert.equal(processor.active, 0);
    const bounded = createMediaProcessor({ maximum: 1 });
    const sink = new Writable({ write(_chunk, _encoding, done) { done(); } });
    sink.writeHead = () => {};
    const boundedFd = await open(source, 'r');
    try {
      const running = bounded.stream(boundedFd, sink);
      await assert.rejects(bounded.stream(null, null), /capacity/);
      await running;
      assert.equal(bounded.active, 0);
    } finally { await boundedFd.close(); }
    const missing = createMediaProcessor({ executable: join(dir, 'missing-ffmpeg') });
    const rejected = await open(source, 'r');
    try { await assert.rejects(missing.stream(rejected, { once() {}, off() {}, writableFinished: false }), /unavailable/); } finally { await rejected.close(); }
    assert.equal(missing.active, 0);
    const limited = createMediaProcessor({ maximum: 0 });
    await assert.rejects(limited.stream(null, null), /capacity/);
  } finally {
    if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    await rm(dir, { recursive: true, force: true });
  }
});

test('a converter that produces no output fails before HTTP success and releases its slot',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'locat-empty-conversion-'));let fd;
 try{
  const file=join(dir,'invalid.mkv');await writeFile(file,'not a video');fd=await open(file,'r');let headers=false;
  const processor=createMediaProcessor({executable:process.execPath});
  const response=new Writable({write(_chunk,_encoding,done){done();}});response.writeHead=()=>{headers=true;};
  await assert.rejects(processor.stream(fd,response),error=>error.status===503&&/could not produce/.test(error.message));assert.equal(headers,false);assert.equal(processor.active,0);
 }finally{await fd?.close();await rm(dir,{recursive:true,force:true});}
});

test('real 4K HEVC/AAC source probes correctly and converts to bounded H264/AAC output',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'locat-hevc-4k-'));let server;
 try{
  const source=join(dir,'hevc.mkv');
  await exec(mediaExecutable('ffmpeg'),['-hide_banner','-loglevel','error','-f','lavfi','-i','color=c=blue:size=3840x2160:rate=2','-f','lavfi','-i','sine=frequency=440:sample_rate=48000','-t','1','-c:v','libx265','-threads','1','-preset','ultrafast','-pix_fmt','yuv420p','-x265-params','pools=1:frame-threads=1:log-level=error','-c:a','aac','-y',source],{timeout:30000});
  let fd=await open(source,'r');try{const result=await probeMedia(fd);assert.equal(result.videoCodec,'hevc');assert.equal(result.audioCodec,'aac');assert.equal(result.width,3840);assert.equal(result.height,2160);assert.equal(result.strategy,'transcode');}finally{await fd.close();}
  const processor=createMediaProcessor();server=createServer(async(req,res)=>{const input=await open(source,'r');try{await processor.stream(input,res,{transcode:true,maxHeight:Number(new URL(req.url,'http://localhost').searchParams.get('height')??1080)});}catch(error){if(!res.headersSent){res.writeHead(error.status??500);res.end();}else res.destroy();}finally{await input.close();}});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const response=await fetch('http://127.0.0.1:'+server.address().port);assert.equal(response.status,200);const output=join(dir,'compatible.mp4');await writeFile(output,Buffer.from(await response.arrayBuffer()));
  const result=JSON.parse((await exec(mediaExecutable('ffprobe'),['-v','error','-show_entries','stream=codec_type,codec_name,width,height','-of','json',output])).stdout);assert.deepEqual(result.streams.find(stream=>stream.codec_type==='video'),{codec_name:'h264',codec_type:'video',width:1920,height:1080});assert.equal(result.streams.find(stream=>stream.codec_type==='audio').codec_name,'aac');assert.equal(processor.active,0);
  for(const height of [720,480]){
   const lower=await fetch('http://127.0.0.1:'+server.address().port+'?height='+height);assert.equal(lower.status,200);
   const path=join(dir,`compatible-${height}.mp4`);await writeFile(path,Buffer.from(await lower.arrayBuffer()));
   const probe=JSON.parse((await exec(mediaExecutable('ffprobe'),['-v','error','-show_entries','stream=codec_type,codec_name,width,height','-of','json',path])).stdout);
   const video=probe.streams.find(stream=>stream.codec_type==='video');assert.equal(video.codec_name,'h264');assert.ok(video.height<=height&&video.height>height-3);assert.ok(video.width<={720:1280,480:854}[height]);assert.equal(probe.streams.find(stream=>stream.codec_type==='audio').codec_name,'aac');
  }
 }finally{if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}await rm(dir,{recursive:true,force:true});}
});

test('conversion rejects invalid start positions before allocating a worker',async()=>{
 const processor=createMediaProcessor({maximum:1});
 for(const startSeconds of [-1,86401,1.5,NaN,Infinity]){
  await assert.rejects(processor.stream(null,null,{startSeconds}),error=>error.status===400);
 }
 for(const maxHeight of [0,100,4320,'720',NaN,Infinity])await assert.rejects(processor.stream(null,null,{maxHeight}),error=>error.status===400);
 assert.equal(processor.active,0);
});

test('accurate conversion seek decodes the requested scene from a long-GOP authorized inode',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'locat-seek-'));let server;
 try{
  const source=join(dir,'scenes.mkv');
  await exec(mediaExecutable('ffmpeg'),['-v','error','-f','lavfi','-i','color=c=red:s=160x90:r=10:d=2','-f','lavfi','-i','color=c=blue:s=160x90:r=10:d=2','-f','lavfi','-i','sine=frequency=440:duration=4','-filter_complex','[0:v][1:v]concat=n=2:v=1:a=0[v]','-map','[v]','-map','2:a','-c:v','libx264','-threads','1','-g','100','-sc_threshold','0','-c:a','aac','-y',source]);
  const processor=createMediaProcessor();
  server=createServer(async(req,res)=>{const fd=await open(source,'r');try{await probeMedia(fd);await processor.stream(fd,res,{transcode:true,startSeconds:2});}catch(error){if(!res.headersSent){res.writeHead(error.status??500);res.end();}else res.destroy();}finally{await fd.close();}});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const response=await fetch('http://127.0.0.1:'+server.address().port);assert.equal(response.status,200);
  const output=join(dir,'seek.mp4');await writeFile(output,Buffer.from(await response.arrayBuffer()));
  const pixel=(await exec(mediaExecutable('ffmpeg'),['-v','error','-i',output,'-map','0:v:0','-frames:v','1','-vf','scale=1:1','-pix_fmt','rgb24','-f','rawvideo','pipe:1'],{encoding:'buffer'})).stdout;
  assert.ok(pixel[2]>200&&pixel[0]<40&&pixel[1]<40,'first decoded frame must be the blue scene after the requested offset');assert.equal(processor.active,0);
  const fd=await open(source,'r');try{await assert.rejects(processor.stream(fd,null,{startSeconds:2}),error=>error.status===400&&/Remux/.test(error.message));assert.equal(processor.active,0);}finally{await fd.close();}
 }finally{if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}await rm(dir,{recursive:true,force:true});}
});


test('stalled workers release capacity after timeout and client cancellation', {skip:process.platform==='win32'}, async()=>{
 const dir=await mkdtemp(join(tmpdir(),'locat-worker-stop-'));let fd;
 try{
  const executable=join(dir,'stall');await writeFile(executable,'#!/bin/sh\nexec sleep 30\n');await chmod(executable,0o700);
  const source=join(dir,'source');await writeFile(source,'synthetic');fd=await open(source,'r');
  for(const disconnect of [false,true]){
   const processor=createMediaProcessor({maximum:1,timeoutMs:disconnect?5000:50,executable});let headers=false;
   const response=new Writable({write(_chunk,_encoding,done){done();}});response.writeHead=()=>{headers=true;};
   const pending=processor.stream(fd,response);assert.equal(processor.active,1);
   const timer=disconnect?setTimeout(()=>response.destroy(),50):null;
   try{if(disconnect)await pending;else await assert.rejects(pending,error=>error.status===503&&error.code==='STREAM_TIMEOUT');}finally{if(timer)clearTimeout(timer);}
   assert.equal(headers,false);assert.equal(processor.active,0);
  }
 }finally{await fd?.close();await rm(dir,{recursive:true,force:true});}
});
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';

function stalledWorker() {
 const child=new EventEmitter(); child.stdout=new PassThrough();child.stderr=new PassThrough();child.stdin=new PassThrough();
 child.kill=()=>{setImmediate(()=>{child.stdout.end();child.emit('close',null,'SIGTERM');});return true;};
 setImmediate(()=>child.emit('spawn'));return child;
}

test('portable direct stream preserves video-copy policy and parses worker progress',async()=>{
 for(const convertAudio of [false,true]){
  let argumentsUsed;
  const events=[];
  const processor=createMediaProcessor({inputMode:'pipe',spawnWorker:(_executable,args)=>{
   argumentsUsed=args;
   const child=stalledWorker();
   setImmediate(()=>{
    child.stderr.write('out_time_us=2000000\nspeed=1.25x\nprogress=end\n');
    child.stdout.end('synthetic output');
    setImmediate(()=>child.emit('close',0,null));
   });
   return child;
  }});
  const response=new Writable({write(_chunk,_encoding,done){done();}});response.writeHead=()=>{};
  await processor.stream({read:async()=>({bytesRead:0})},response,{convertAudio,audioIndex:2,diagnostic:(event,fields)=>events.push({event,...fields})});
  assert.equal(argumentsUsed[argumentsUsed.indexOf('-map')+3],'0:2');
  assert.equal(argumentsUsed.includes('libx264'),false);
  if(convertAudio){
   assert.equal(argumentsUsed[argumentsUsed.indexOf('-c:v')+1],'copy');
   assert.equal(argumentsUsed[argumentsUsed.indexOf('-c:a')+1],'aac');
  }else assert.equal(argumentsUsed[argumentsUsed.indexOf('-c')+1],'copy');
  assert.ok(events.some(entry=>entry.event==='worker_progress'&&entry.outputSeconds===2&&entry.speed===1.25));
  assert.equal(processor.active,0);
 }
});
test('cancelled inspections retain capacity until actual worker exit and then allow replacement',async()=>{
 const children=[];
 const spawnWorker=()=>{const child=stalledWorker();child.kill=()=>{setTimeout(()=>child.emit('close',null,'SIGTERM'),60);return true;};children.push(child);return child;};
 const first=new AbortController(),second=new AbortController(),fd={read:async()=>({bytesRead:0})};
 const options={spawnWorker,inputMode:'pipe',timeoutMs:2000};
 const one=probeMedia(fd,{...options,signal:first.signal}),two=probeMedia(fd,{...options,signal:second.signal});
 const stopped=Promise.all([assert.rejects(one,error=>error.code==='PROBE_CANCELLED'),assert.rejects(two,error=>error.code==='PROBE_CANCELLED')]);
 await new Promise(resolve=>setImmediate(resolve));assert.equal(children.length,2);
 first.abort();second.abort();
 await assert.rejects(probeMedia(fd,options),error=>error.code==='PROBE_CAPACITY');
 await stopped;
 const next=new AbortController(),replacement=probeMedia(fd,{...options,signal:next.signal});
 const cancelled=assert.rejects(replacement,error=>error.code==='PROBE_CANCELLED');await new Promise(resolve=>setImmediate(resolve));next.abort();await cancelled;
 assert.equal(children.length,3);
 await assert.rejects(probeMedia(fd,{...options,signal:next.signal}),error=>error.code==='PROBE_CANCELLED');assert.equal(children.length,3,'pre-aborted inspection must not spawn');
});
test('portable cancellation is normal and a replacement receives an independent worker',async()=>{
 const events=[];const processor=createMediaProcessor({maximum:1,inputMode: 'pipe',spawnWorker:stalledWorker});
 const response=new Writable({write(_chunk,_encoding,done){done();}});response.writeHead=()=>assert.fail('cancelled startup must not commit headers');
 const pending=processor.stream({fd:0,read:async()=>({bytesRead:0})},response,{transcode:true,startSeconds:78,diagnostic:(event,fields)=>events.push({event,...fields})});
 response.destroy();await pending;assert.equal(processor.active,0);assert.ok(events.some(e=>e.event==='client_cancelled'));
 const next=new Writable({write(_chunk,_encoding,done){done();}});next.writeHead=()=>{};
 const replacement=processor.stream({fd:0,read:async()=>({bytesRead:0})},next,{transcode:true,startSeconds:91});next.destroy();await replacement;assert.equal(processor.active,0);
});
test('portable startup and lifetime timeouts have distinct 503 reasons',async()=>{
 for(const [options,code] of [[{startupMs:20,timeoutMs:2000},'STARTUP_TIMEOUT'],[{startupMs:2000,timeoutMs:20},'STREAM_TIMEOUT']]){
  const processor=createMediaProcessor({...options,inputMode: 'pipe',spawnWorker:stalledWorker});
  const response=new Writable({write(_chunk,_encoding,done){done();}});response.writeHead=()=>assert.fail('timeout must not commit headers');
  await assert.rejects(processor.stream({fd:0,read:async()=>({bytesRead:0})},response),error=>error.status===503&&error.code===code);assert.equal(processor.active,0);
 }
});
test('old stream cancellation cannot terminate an overlapping replacement; capacity is explicit',async()=>{
 const children=[];const processor=createMediaProcessor({maximum:2,inputMode: 'pipe',spawnWorker:()=>{const child=stalledWorker();children.push(child);return child;}});
 const sink=()=>{const response=new Writable({write(_chunk,_encoding,done){done();}});response.writeHead=()=>{};return response;};
 const old=sink(),replacement=sink();const fd={fd:0,read:async()=>({bytesRead:0})};
 const first=processor.stream(fd,old,{transcode:true,startSeconds:78});
 const second=processor.stream(fd,replacement,{transcode:true,startSeconds:91});
 await assert.rejects(processor.stream(fd,sink()),error=>error.status===503&&error.code==='CONVERSION_CAPACITY');
 old.destroy();await first;assert.equal(processor.active,1);assert.equal(replacement.destroyed,false);
 children[1].stdout.end(Buffer.from('synthetic MP4 bytes'));setImmediate(()=>children[1].emit('close',0,null));
 await second;assert.equal(replacement.writableEnded,true);assert.equal(processor.active,0);
});

test('portable post-header output stalls terminate the worker and release its slot',async()=>{
 for(const ended of [false,true]){
 const events=[];
 const processor=createMediaProcessor({stallMs:25,timeoutMs:2000,inputMode:'pipe',spawnWorker:()=>{
  const child=stalledWorker();setImmediate(()=>ended?child.stdout.end('initialization bytes'):child.stdout.write('initialization bytes'));return child;
 }});
 const response=new Writable({write(_chunk,_encoding,done){done();}});let status;response.writeHead=code=>{status=code;};
 await processor.stream({read:async()=>({bytesRead:0})},response,{diagnostic:(event,fields)=>events.push({event,...fields})});
 assert.equal(status,200);assert.equal(response.destroyed,true);assert.equal(processor.active,0);
 assert.ok(events.some(event=>event.event==='stream_failed'&&event.reason==='OUTPUT_STALL'));
 }
});

test('portable output backpressure does not count as an encoder stall',async()=>{
 let child,release;
 const processor=createMediaProcessor({stallMs:25,timeoutMs:2000,inputMode:'pipe',spawnWorker:()=>{
  child=stalledWorker();setImmediate(()=>child.stdout.write(Buffer.alloc(1024)));return child;
 }});
 const response=new Writable({highWaterMark:1,write(_chunk,_encoding,done){release=done;}});response.writeHead=()=>{};
 const pending=processor.stream({read:async()=>({bytesRead:0})},response);
 await new Promise(resolve=>setTimeout(resolve,100));
 assert.equal(response.writableNeedDrain,true);assert.equal(processor.active,1);assert.equal(response.destroyed,false);
  const finished=new Promise(resolve=>response.once('finish',resolve));
  child.stdout.end();setImmediate(()=>child.emit('close',0,null));release();await pending;await finished;
 assert.equal(response.writableFinished,true);assert.equal(processor.active,0);
});

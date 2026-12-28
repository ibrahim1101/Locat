import {test,expect} from '@playwright/test';
import {randomBytes} from 'node:crypto';
import {startBrowserFixture} from '../tools/browser-fixture.mjs';
let fixture;
test.beforeAll(async()=>{fixture=await startBrowserFixture({media:true});});
test.afterAll(async()=>{await fixture?.stop();});

test('Cinema direct stream decodes AC3-to-AAC audio and local SRT survives converted seeking',async({browser})=>{
 const context=await browser.newContext({ignoreHTTPSErrors:true,serviceWorkers:'block'}),page=await context.newPage();
 try{
  await page.goto(fixture.origin);
  const username='captions_'+randomBytes(6).toString('hex'),password=randomBytes(24).toString('base64url');
  expect(await page.evaluate(async input=>(await fetch('/api/auth/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)})).status,{username,password,displayName:'Caption QA'})).toBe(201);
  await page.getByTestId('login-username').fill(username);await page.getByTestId('login-password').fill(password);await page.getByTestId('login-submit').click();await expect(page.getByTestId('entry-flow')).toHaveCount(0);await page.goto(fixture.origin+'/cinema');
  await page.getByRole('button').filter({hasText:'Browser-AC3.mkv'}).click();
  await page.getByTestId('video-player').hover();await page.getByRole('button',{name:'Playback options',exact:true}).click();
  await page.getByRole('button',{name:'Direct stream · copy video, convert audio to AAC',exact:true}).click();
  const video=page.locator('video');await expect(video).toHaveAttribute('src',/mode=remux/);
  await expect.poll(()=>video.evaluate(v=>v.readyState>=2&&v.videoWidth===160&&v.videoHeight===90)).toBe(true);
  await page.getByTestId('video-player').hover();await page.getByTestId('player-play-toggle').click();
  await video.evaluate(async v=>{
   const audio=new AudioContext(),source=audio.createMediaElementSource(v),analyser=audio.createAnalyser();source.connect(analyser);analyser.connect(audio.destination);await audio.resume();
   v.cinemaAudioLevel=()=>{const samples=new Float32Array(analyser.fftSize);analyser.getFloatTimeDomainData(samples);return Math.max(...samples.map(Math.abs));};
  });
  await expect.poll(()=>video.evaluate(v=>v.cinemaAudioLevel())).toBeGreaterThan(0.001);
  await expect.poll(()=>video.evaluate(v=>v.currentTime)).toBeGreaterThan(0.25);await video.evaluate(v=>v.pause());
  await page.getByLabel('Load WebVTT or SRT subtitles').setInputFiles({name:'English.srt',mimeType:'application/x-subrip',buffer:Buffer.from('1\n00:00:01,000 --> 00:00:03,000\nFirst caption\n\n2\n00:00:05,000 --> 00:00:12,000\nLater caption')});
  await expect.poll(()=>video.evaluate(v=>v.textTracks[0]?.cues?.length)).toBe(2);
  await page.getByTestId('video-player').hover();await page.getByRole('button',{name:'Playback options',exact:true}).click();
  await page.getByRole('button',{name:/Convert to H.264\/AAC/}).click();
  await expect.poll(()=>video.evaluate(v=>v.readyState>=2)).toBe(true);
  const restarts=[];
  page.on('request', request => {
   const url=new URL(request.url());
   if(url.pathname.startsWith('/api/media/stream/') && url.searchParams.get('mode')==='transcode')restarts.push(url.searchParams.get('start'));
  });
  const seek=page.getByLabel('Seek',{exact:true});await seek.focus();await page.keyboard.press('Home');await page.keyboard.press('ArrowRight');await page.keyboard.press('ArrowRight');await page.keyboard.press('ArrowRight');await page.keyboard.press('ArrowRight');
  await expect(video).toHaveAttribute('src',/start=4/);await expect.poll(()=>video.evaluate(v=>v.readyState>=2)).toBe(true);
  expect([...new Set(restarts)]).toEqual(['4']);
  await expect.poll(()=>video.evaluate(v=>{const cue=v.textTracks[0]?.cues?.[0];return cue?{start:cue.startTime,end:cue.endTime,text:cue.text}:null;})).toEqual({start:1,end:8,text:'Later caption'});
  await expect(page.getByTestId('player-error')).toHaveCount(0);
 }finally{await context.close();}
});
test('same H264 MP4: direct and converted playback advance for 60 seconds and retain all five controls',async({browser})=>{
 test.setTimeout(200000);
 const context=await browser.newContext({ignoreHTTPSErrors:true,serviceWorkers:'block'}),page=await context.newPage();
 const responses=[];
 page.on('response',response=>{if(response.url().includes('/api/media/stream/'))responses.push({url:response.url(),status:response.status(),type:response.headers()['content-type'],id:response.headers()['x-locat-stream-id']});});
 try{
  await page.goto(fixture.origin);
  const username='controls_'+randomBytes(6).toString('hex'),password=randomBytes(24).toString('base64url');
  expect(await page.evaluate(async input=>(await fetch('/api/auth/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)})).status,{username,password,displayName:'Playback controls QA'})).toBe(201);
  await page.getByTestId('login-username').fill(username);await page.getByTestId('login-password').fill(password);await page.getByTestId('login-submit').click();await expect(page.getByTestId('entry-flow')).toHaveCount(0);await page.goto(fixture.origin+'/cinema');
  await page.getByRole('button').filter({hasText:'Browser-Controls.mp4'}).click();
  const video=page.locator('video'),seek=page.getByLabel('Seek',{exact:true});
  async function toggle(){await page.getByTestId('video-player').hover();await page.getByTestId('player-play-toggle').click();}
  for(const mode of ['direct','transcode']){
   if(mode==='transcode'){
    await page.getByTestId('video-player').hover();await page.getByRole('button',{name:'Playback options',exact:true}).click();
    await page.getByRole('dialog',{name:'Playback compatibility'}).getByRole('button',{name:'Convert to H.264/AAC · up to 1080p'}).click();
    await expect(video).toHaveAttribute('src',/mode=transcode/);
   }
   await expect.poll(()=>video.evaluate(v=>v.readyState>=2&&v.videoWidth===160&&v.videoHeight===90)).toBe(true);
   await seek.focus();await page.keyboard.press('Home');
   await expect.poll(()=>video.evaluate(v=>v.readyState>=2)).toBe(true);
   if(await video.evaluate(v=>v.paused))await toggle();
   await video.evaluate(async v=>{
    const context=new AudioContext(),source=context.createMediaElementSource(v),analyser=context.createAnalyser();source.connect(analyser);analyser.connect(context.destination);await context.resume();
    v.cinemaAudioLevel=()=>{const samples=new Float32Array(analyser.fftSize);analyser.getFloatTimeDomainData(samples);return Math.max(...samples.map(Math.abs));};
   });
   await expect.poll(()=>video.evaluate(v=>v.cinemaAudioLevel())).toBeGreaterThan(0.001);
   await expect.poll(()=>video.evaluate(v=>v.currentTime),{timeout:75000,intervals:[500]}).toBeGreaterThan(60);
   await toggle();await expect.poll(()=>video.evaluate(v=>v.paused)).toBe(true);
   const paused=await video.evaluate(v=>v.currentTime);
   await expect.poll(()=>video.evaluate(v=>v.currentTime)).toBeCloseTo(paused,1);
   await toggle();await expect.poll(()=>video.evaluate(v=>v.currentTime)).toBeGreaterThan(paused+0.2);
   // Return to a bounded position, then exercise actual +/-10 controls while paused.
   await toggle();await seek.focus();await page.keyboard.press('Home');
   await expect.poll(()=>video.evaluate(v=>v.readyState>=2)).toBe(true);
   await page.getByTestId('video-player').hover();await page.getByRole('button',{name:'Forward 10 seconds',exact:true}).click();
   await expect.poll(()=>seek.inputValue()).toMatch(/^10(?:\.|$)/);await expect.poll(()=>video.evaluate(v=>v.readyState>=2)).toBe(true);
   await page.getByRole('button',{name:'Back 10 seconds',exact:true}).click();
   async function seekValue(){return Number(await seek.inputValue());}
   await expect.poll(seekValue).toBeLessThan(1);
   // A middle click exercises the application's seek callback.
   await page.getByTestId('video-player').hover();const box=await seek.boundingBox();await seek.click({position:{x:box.width/2,y:box.height/2}});
   await expect.poll(seekValue).toBeGreaterThanOrEqual(34);
   await expect.poll(()=>video.evaluate(v=>v.readyState>=2&&v.error===null)).toBe(true);
   await toggle();await expect.poll(()=>video.evaluate(v=>v.paused===false&&v.currentTime>0.2)).toBe(true);
   await toggle();await expect(page.getByTestId('player-error')).toHaveCount(0);
  }
  expect(responses.some(r=>!r.url.includes('mode=')&&r.status===206&&r.type==='video/mp4')).toBe(true);
  expect(responses.some(r=>r.url.includes('mode=transcode')&&r.status===200&&r.type==='video/mp4'&&r.id)).toBe(true);
 }finally{await context.close();}
});
test('Cinema: real storage guards, clickable controls, server metadata and compatible HEVC conversion',async({browser})=>{
 test.setTimeout(120000);
 const context=await browser.newContext({ignoreHTTPSErrors:true,serviceWorkers:'block'}),page=await context.newPage();
 const external=[],streams=[],errors=[];
 await context.route('**/*',route=>{if(new URL(route.request().url()).origin===fixture.origin)return route.continue();external.push(true);return route.abort();});
 page.on('response',response=>{if(new URL(response.url()).pathname.startsWith('/api/media/stream/'))console.log('Cinema stream response',new URL(response.url()).search,response.status(),response.headers()['content-type']);});
 page.on('requestfailed',request=>{if(new URL(request.url()).pathname.startsWith('/api/media/stream/'))console.log('Cinema stream failure',new URL(request.url()).search,request.failure());});
 page.on('pageerror',error=>errors.push(error.message));page.on('request',request=>{if(new URL(request.url()).pathname.startsWith('/api/media/stream/'))streams.push(request.url());});
 try{
  const username='cinema_'+randomBytes(6).toString('hex'),password=randomBytes(24).toString('base64url');await page.goto(fixture.origin);
  const account=await page.evaluate(async input=>{const response=await fetch('/api/auth/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)});return {status:response.status,...await response.json()};},{username,password,displayName:'Cinema QA'});expect(account.status).toBe(201);
  await page.getByTestId('login-username').fill(username);await page.getByTestId('login-password').fill(password);await page.getByTestId('login-submit').click();await expect(page.getByTestId('entry-flow')).toHaveCount(0);await page.goto(fixture.origin+'/cinema');
  await page.getByLabel('Import Cinema files').setInputFiles(fixture.mediaFiles.large);await expect(page.getByRole('alert').filter({hasText:'256 MiB'})).toBeVisible();
  const count=await page.evaluate(async owner=>{const db=await new Promise((resolve,reject)=>{const request=indexedDB.open('locat-ui3-media:'+owner);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});try{return await new Promise((resolve,reject)=>{const tx=db.transaction('items'),request=tx.objectStore('items').count();tx.oncomplete=()=>resolve(request.result);tx.onabort=()=>reject(tx.error);});}finally{db.close();}},account.user.id);expect(count).toBe(0);
  await page.getByLabel('Open Cinema video without copying').setInputFiles(fixture.mediaFiles.h264);await expect(page.getByTestId('video-player')).toBeVisible();await page.getByRole('button',{name:'Close player'}).click();await page.reload();await expect(page.getByText(/Device · session only/)).toHaveCount(0);
  await page.getByRole('button').filter({hasText:'Browser-H264.mkv'}).click();await page.getByTestId('video-player').hover();await page.getByRole('button',{name:'Playback options',exact:true}).click();let dialog=page.getByRole('dialog',{name:'Playback compatibility'});
  await expect(dialog.getByText(/h264 \/ aac/)).toBeVisible();const remux=dialog.getByRole('button',{name:'Remux · copy streams into MP4'});await expect(remux).toBeEnabled();await remux.focus();await page.keyboard.press('Space');await expect(dialog).toHaveCount(0);
  await expect.poll(()=>streams.some(url=>url.includes('mode=remux'))).toBe(true);await expect.poll(()=>page.locator('video').evaluate(video=>video.readyState)).toBeGreaterThanOrEqual(1);
  await page.getByTestId('video-player').hover();await page.getByRole('button',{name:'Playback options',exact:true}).click();dialog=page.getByRole('dialog',{name:'Playback compatibility'});await dialog.getByRole('button',{name:'Direct playback · supports seeking'}).click();await expect(dialog).toHaveCount(0);await expect(page.locator('video')).toHaveAttribute('src',/^[^?]+$/);
  await page.getByRole('button',{name:'Close player'}).click();await page.getByRole('button').filter({hasText:'Browser-HEVC-4K.mkv'}).click();await page.getByRole('button',{name:'Stream info'}).click();const info=page.getByRole('dialog',{name:'Stream details'});await expect(info.getByText('hevc · 3840×2160',{exact:true})).toBeVisible();expect(await info.innerText()).not.toContain('undefined');await info.getByRole('button',{name:'Close',exact:true}).last().click();
  await page.getByTestId('video-player').hover();await page.getByRole('button',{name:'Playback options',exact:true}).click();dialog=page.getByRole('dialog',{name:'Playback compatibility'});await expect(dialog.getByRole('button',{name:'Remux · copy streams into MP4'})).toBeDisabled();await expect(dialog.getByText(/Remux keeps the original codec/)).toBeVisible();
  const convert=dialog.getByRole('button',{name:'Convert to H.264/AAC · up to 1080p'});await convert.focus();await page.keyboard.press('Enter');await expect(dialog).toHaveCount(0);await expect.poll(()=>streams.some(url=>url.includes('mode=transcode'))).toBe(true);await expect.poll(()=>page.locator('video').evaluate(video=>({ready:video.readyState,width:video.videoWidth,height:video.videoHeight})) ,{timeout:30000}).toEqual({ready:4,width:1920,height:1080});
  const before=streams.filter(url=>url.includes('mode=transcode')).length;
  await page.getByTestId('video-player').hover();await page.getByRole('button',{name:'Playback options',exact:true}).click();await page.getByRole('dialog',{name:'Playback compatibility'}).getByRole('button',{name:'Convert to H.264/AAC · up to 1080p'}).click();await expect.poll(()=>streams.filter(url=>url.includes('mode=transcode')).length).toBeGreaterThan(before);
  await expect(page.getByLabel('Seek',{exact:true})).toBeEnabled();await expect(page.getByTestId('player-error')).toHaveCount(0);expect(errors).toEqual([]);expect(external).toEqual([]);
  for(const height of [720,480]){
   await page.getByTestId('video-player').hover();await page.getByRole('button',{name:'Playback options',exact:true}).click();
   await page.getByLabel('Conversion resolution').selectOption(String(height));await page.getByRole('button',{name:`Convert to H.264/AAC · up to ${height}p`,exact:true}).click();
   await expect(page.locator('video')).toHaveAttribute('src',new RegExp(`height=${height}`));
   await expect.poll(()=>page.locator('video').evaluate((v,height)=>v.readyState>=2&&v.videoHeight===height,height)).toBe(true);
   expect(await page.locator('video').evaluate(v=>v.videoHeight)).toBe(height);
  }
  await page.getByTestId('video-player').hover();await page.getByRole('button',{name:'Playback options',exact:true}).click();await page.getByLabel('Conversion resolution').selectOption('1080');await page.getByRole('dialog',{name:'Playback compatibility'}).getByRole('button',{name:'Close',exact:true}).last().click();
  await page.route('**/api/media/stream/*?mode=transcode*',route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'FFmpeg is unavailable'})}));
  await page.getByTestId('video-player').hover();await page.getByRole('button',{name:'Playback options',exact:true}).click();await page.getByRole('dialog',{name:'Playback compatibility'}).getByRole('button',{name:'Convert to H.264/AAC · up to 1080p'}).click();await expect(page.getByTestId('player-error')).toContainText('Server conversion could not be played');
 }catch(error){console.log('Cinema native failure',await page.locator('video').evaluate(v=>({src:v.getAttribute('src'),ready:v.readyState,network:v.networkState,paused:v.paused,ended:v.ended,time:v.currentTime,duration:v.duration,preload:v.preload,buffered:v.buffered.length,error:v.error?{code:v.error.code,message:v.error.message}:null})).catch(()=>null));console.log('Cinema player error text',await page.getByTestId('player-error').allTextContents());throw error;}finally{await context.close();}
});

test('Cinema converted timeline restarts at the requested scene and preserves paused playback',async({browser})=>{
 const context=await browser.newContext({ignoreHTTPSErrors:true,serviceWorkers:'block'}),page=await context.newPage();
 try{
  const username='seek_'+randomBytes(6).toString('hex'),password=randomBytes(24).toString('base64url');await page.goto(fixture.origin);
  expect(await page.evaluate(async input=>(await fetch('/api/auth/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)})).status,{username,password,displayName:'Seek QA'})).toBe(201);
  await page.getByTestId('login-username').fill(username);await page.getByTestId('login-password').fill(password);await page.getByTestId('login-submit').click();await expect(page.getByTestId('entry-flow')).toHaveCount(0);await page.goto(fixture.origin+'/cinema');
  await page.getByRole('button').filter({hasText:'Browser-Seek.mkv'}).click();await page.getByTestId('video-player').hover();await page.getByRole('button',{name:'Playback options',exact:true}).click();await page.getByRole('dialog',{name:'Playback compatibility'}).getByRole('button',{name:'Convert to H.264/AAC · up to 1080p'}).click();
  // HAVE_FUTURE_DATA is sufficient; Firefox need not predict uninterrupted playback.
  await expect.poll(()=>page.locator('video').evaluate(v=>v.readyState>=3)).toBe(true);
  await page.locator('video').evaluate(v=>v.pause());
  const seek=page.getByLabel('Seek',{exact:true});await seek.focus();await page.keyboard.press('Home');
  await expect.poll(()=>page.locator('video').evaluate(v=>v.readyState>=2&&v.videoWidth===160&&v.videoHeight===90)).toBe(true);
  await seek.focus();await page.keyboard.press('ArrowRight');await expect(page.locator('video')).toHaveAttribute('src',/start=1/);await expect.poll(()=>page.locator('video').evaluate(v=>v.readyState>=2&&v.videoWidth===160&&v.videoHeight===90)).toBe(true);
  const red=await page.locator('video').evaluate(v=>{const c=document.createElement('canvas');c.width=c.height=1;const x=c.getContext('2d');x.drawImage(v,0,0,1,1);return [...x.getImageData(0,0,1,1).data];});expect(red[0]).toBeGreaterThan(200);expect(red[2]).toBeLessThan(40);
  await seek.focus();await page.keyboard.press('ArrowRight');await expect(page.locator('video')).toHaveAttribute('src',/start=2/);await expect.poll(()=>page.locator('video').evaluate(v=>v.readyState>=2&&v.videoWidth===160&&v.videoHeight===90)).toBe(true);
  const frame=await page.locator('video').evaluate(v=>{const canvas=document.createElement('canvas');canvas.width=canvas.height=1;const ctx=canvas.getContext('2d');ctx.drawImage(v,0,0,1,1);return {paused:v.paused,time:v.currentTime,pixel:[...ctx.getImageData(0,0,1,1).data]};});
  expect(frame.paused).toBe(true);expect(frame.time).toBeLessThan(0.5);expect(frame.pixel[2]).toBeGreaterThan(200);expect(frame.pixel[0]).toBeLessThan(40);
  // Persist the paused seek target through the same pagehide checkpoint used on reload.
  await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')));
  await expect.poll(()=>page.evaluate(async()=>{
   const databases=await indexedDB.databases(),name=databases.find(db=>db.name?.startsWith('locat-ui3-media:'))?.name;
   if(!name)return null;
   return new Promise(resolve=>{const request=indexedDB.open(name);request.onerror=()=>resolve(null);request.onsuccess=()=>{const db=request.result,tx=db.transaction('items','readonly'),rows=tx.objectStore('items').getAll();tx.oncomplete=()=>{const saved=rows.result.find(item=>item.name==='Browser-Seek.mkv');db.close();resolve(saved?{mode:saved.playbackMode,position:Math.floor(saved.position)}:null);};tx.onabort=()=>{db.close();resolve(null);};};});
  })).toEqual({mode:'transcode',position:2});
  await page.reload();await expect(page.locator('video')).toHaveAttribute('src',/mode=transcode.*start=2/);
  await expect.poll(()=>page.locator('video').evaluate(v=>v.readyState>=2)).toBe(true);
  await page.locator('video').evaluate(v=>v.pause());
  await page.getByTestId('video-player').hover();await page.getByTestId('player-play-toggle').click();await expect.poll(()=>page.locator('video').evaluate(v=>v.currentTime)).toBeGreaterThan(0.25);
  let release;const gate=new Promise(resolve=>{release=resolve;}),held=[];
  await page.route('**/api/media/stream/*',async route=>{
   const url=new URL(route.request().url());if(url.searchParams.get('mode')!=='transcode')return route.continue();
   held.push(url);await gate;
   try{if(url.searchParams.get('start')==='2')await route.continue();else await route.abort();}catch{/* Replaced media requests can already be cancelled by the browser. */}
  });
  await seek.focus();await page.keyboard.press('Home');await expect.poll(()=>held.length).toBeGreaterThan(0);
  await seek.focus();await page.keyboard.press('ArrowRight');await expect.poll(()=>held.some(url=>url.searchParams.get('start')==='1')).toBe(true);
  await seek.focus();await page.keyboard.press('ArrowRight');await expect.poll(()=>held.some(url=>url.searchParams.get('start')==='2')).toBe(true);
  release();await expect.poll(()=>page.locator('video').evaluate(v=>v.readyState>=2&&!v.paused&&v.currentTime>0.25)).toBe(true);
  await expect(page.locator('video')).toHaveAttribute('src',/start=2/);
  await expect(page.getByTestId('player-error')).toHaveCount(0);
 }finally{await context.close();}
});

test('Cinema HLS decodes segments, seeks and releases both sessions',async({browser})=>{
 const context=await browser.newContext({ignoreHTTPSErrors:true,serviceWorkers:'block'});
 const page=await context.newPage();
 const streams=[],released=[];
 page.on('response',response=>{
  if(!response.url().includes('/api/media/hls/'))return;
  if(response.request().method()==='DELETE'&&response.ok())released.push(response.url().split('/').pop());
  if(response.url().endsWith('.m4s')&&response.ok())streams.push(response.url().split('/').at(-2));
 });
 try{
  await page.goto(fixture.origin);
  const username='hls_'+randomBytes(6).toString('hex'),password=randomBytes(24).toString('base64url');
  const registration=await context.request.post(fixture.origin+'/api/auth/register',{headers:{origin:fixture.origin},data:{username,password,displayName:'HLS QA'}});
  expect(registration.status()).toBe(201);
  await page.getByTestId('login-username').fill(username);
  await page.getByTestId('login-password').fill(password);
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('entry-flow')).toHaveCount(0);
  await page.goto(fixture.origin+'/cinema');
  await page.getByRole('button').filter({hasText:'Browser-Controls.mp4'}).click();
  const video=page.locator('video');
  const player=page.getByTestId('video-player');
  await player.hover();
  await page.getByRole('button',{name:'Playback options',exact:true}).click();
  await page.getByRole('button',{name:/^Adaptive HLS .*up to/}).click();
  await expect.poll(()=>streams.length).toBeGreaterThan(0);
  await expect.poll(()=>video.evaluate(v=>v.readyState>=2&&v.videoWidth===160)).toBe(true);
  if(await video.evaluate(v=>v.paused)){await player.hover();await page.getByTestId('player-play-toggle').click();}
  await expect.poll(()=>video.evaluate(v=>v.currentTime)).toBeGreaterThan(0.3);
  await player.hover();
  await page.getByRole('button',{name:'Forward 10 seconds',exact:true}).click();
  await expect.poll(()=>new Set(streams).size).toBe(2);
  await expect.poll(()=>video.evaluate(v=>!v.paused&&v.currentTime>0.2&&v.readyState>=2)).toBe(true);
  await expect.poll(async()=>Number(await page.getByLabel('Seek',{exact:true}).inputValue())).toBeGreaterThanOrEqual(10);
  await player.hover();
  await page.getByTestId('player-close').click();
  await expect.poll(()=>new Set(released)).toEqual(new Set(streams));
 }finally{await context.close();await fixture.stop();}
});

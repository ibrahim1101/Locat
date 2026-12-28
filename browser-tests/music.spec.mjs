import {test,expect} from '@playwright/test';
import {randomBytes} from 'node:crypto';
import {startBrowserFixture} from '../tools/browser-fixture.mjs';
let fixture;
test.beforeAll(async()=>{fixture=await startBrowserFixture({media:true});});
test.afterAll(async()=>{await fixture?.stop();});
test('Music decodes authenticated audio and keeps manual navigation independent of repeat-one',async({browser})=>{
 const context=await browser.newContext({ignoreHTTPSErrors:true,serviceWorkers:'block'}),page=await context.newPage();
 try{
  await page.goto(fixture.origin);
  const username='music_'+randomBytes(6).toString('hex'),password=randomBytes(24).toString('base64url');
  expect(await page.evaluate(async input=>(await fetch('/api/auth/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)})).status,{username,password,displayName:'Music QA'})).toBe(201);
  await page.getByTestId('login-username').fill(username);await page.getByTestId('login-password').fill(password);await page.getByTestId('login-submit').click();await expect(page.getByTestId('entry-flow')).toHaveCount(0);await page.goto(fixture.origin+'/music');
  await page.getByLabel('Sort media').selectOption('name');await page.getByRole('button').filter({hasText:'Music-A.wav'}).click();
  const player=page.getByRole('region',{name:'Music player'}),audio=player.locator('audio');
  await expect.poll(()=>audio.evaluate(v=>v.readyState>=2&&v.duration===10)).toBe(true);
  if(await audio.evaluate(v=>v.paused))await player.getByRole('button',{name:'Play',exact:true}).click();
  await expect.poll(()=>audio.evaluate(v=>v.currentTime)).toBeGreaterThan(0.25);
  await player.getByRole('button',{name:'Repeat: off',exact:true}).click();await player.getByRole('button',{name:'Repeat: all',exact:true}).click();
  const firstSource=await audio.getAttribute('src');
  await player.getByRole('button',{name:'Next',exact:true}).click();await expect(player.getByRole('heading',{name:'Music-B.wav'})).toBeVisible();await expect(audio).not.toHaveAttribute('src',firstSource);
  await expect.poll(()=>audio.evaluate(v=>v.readyState>=2&&v.currentTime<3&&v.currentSrc===new URL(v.getAttribute("src"),location.href).href)).toBe(true);
  await audio.evaluate(v=>new Promise(resolve=>{v.pause();v.addEventListener("seeked",resolve,{once:true});v.currentTime=4;}));await expect.poll(()=>audio.evaluate(v=>v.paused&&v.currentTime>3)).toBe(true);
  await player.getByRole('button',{name:'Previous',exact:true}).click();await expect.poll(()=>audio.evaluate(v=>v.currentTime)).toBe(0);await expect(player.getByRole('heading',{name:'Music-B.wav'})).toBeVisible();
  await player.getByRole('button',{name:'Previous',exact:true}).click();await expect(player.getByRole('heading',{name:'Music-A.wav'})).toBeVisible();await expect(audio).toHaveAttribute('src',firstSource);
  await expect.poll(()=>audio.evaluate(v=>v.readyState>=2&&v.currentSrc===new URL(v.getAttribute("src"),location.href).href)).toBe(true);
  await audio.evaluate(v=>{v.currentTime=9.8;});if(await audio.evaluate(v=>v.paused))await player.getByRole('button',{name:'Play',exact:true}).click();
  await expect.poll(()=>audio.evaluate(v=>!v.paused&&v.currentTime<2)).toBe(true);await expect(player.getByRole('heading',{name:'Music-A.wav'})).toBeVisible();
  await audio.evaluate(v=>new Promise(resolve=>{v.pause();v.addEventListener('seeked',resolve,{once:true});v.currentTime=6;}));await expect.poll(()=>audio.evaluate(v=>v.paused&&v.currentTime>=6)).toBe(true);
  await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')));
  await expect.poll(()=>page.evaluate(async()=>{
   const databases=await indexedDB.databases(),name=databases.find(db=>db.name?.startsWith('locat-ui3-media:'))?.name;if(!name)return null;
   return new Promise(resolve=>{const request=indexedDB.open(name);request.onsuccess=()=>{const db=request.result,tx=db.transaction('items'),rows=tx.objectStore('items').getAll();tx.oncomplete=()=>{const item=rows.result.find(row=>row.name==='Music-A.wav');db.close();resolve(item?Math.floor(item.position):null);};request.onerror=()=>resolve(null);};});
  })).toBe(6);
  await page.reload();await page.getByRole('button').filter({hasText:'Music-A.wav'}).click();
  await expect.poll(()=>audio.evaluate(v=>v.readyState>=2&&v.currentTime>=6&&v.currentTime<9)).toBe(true);
  await player.getByRole('button',{name:'Close player',exact:true}).click();await expect(page.locator('audio')).toHaveCount(0);
 }finally{await context.close();}
});

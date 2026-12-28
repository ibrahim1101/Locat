import {test,expect} from '@playwright/test';
import {randomBytes} from 'node:crypto';
import {startBrowserFixture} from '../tools/browser-fixture.mjs';
let fixture;
test.beforeAll(async()=>{fixture=await startBrowserFixture();});
test.afterAll(async()=>{await fixture?.stop();});

test('paired Remote shares only after consent, pauses and releases both peers',async({browser})=>{
 const contexts=[];
 const username='link_'+randomBytes(6).toString('hex'),password=randomBytes(24).toString('base64url');
 async function open(name,register=false){
  const context=await browser.newContext({ignoreHTTPSErrors:true,serviceWorkers:'block',acceptDownloads:true});contexts.push(context);
  await context.route('**/*',route=>new URL(route.request().url()).origin===fixture.origin?route.continue():route.abort());
  const page=await context.newPage();
  await page.goto(fixture.origin);await expect(page.getByTestId('login-submit')).toBeVisible();
  if(register){const result=await page.evaluate(async({username,password})=>{const response=await fetch('/api/auth/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username,password,displayName:'Synthetic Link account'})});return {status:response.status,data:await response.json()};},{username,password});expect(result.status,result.data.error).toBe(201);}
  await page.getByTestId('login-username').fill(username);await page.getByTestId('login-password').fill(password);await page.getByTestId('login-submit').click();await expect(page.getByTestId('entry-flow')).toHaveCount(0);
  await page.goto(fixture.origin+'/devices');await page.getByLabel("Device name").fill(name);await page.getByRole('button',{name:'Save device name',exact:true}).click();await expect(page.getByRole('heading',{name:name+' · This device',exact:true})).toBeVisible();
  return page;
 }
 const refresh=async page=>{await page.getByRole('button',{name:'Refresh',exact:true}).click();await expect(page.getByRole('button',{name:'Refresh',exact:true})).toBeEnabled();};
 const card=(page,name)=>page.locator('article').filter({has:page.getByRole('heading',{name,exact:true})});
 try{
  const a=await open('Browser A',true),b=await open('Browser B');await refresh(a);
  await card(a,'Browser B').getByRole('button',{name:'Pair device',exact:true}).click();
  const first=a.getByRole('dialog',{name:'Compare both device screens',exact:true});await expect(first).toBeVisible();
  const code=await first.locator('p.font-mono').innerText();expect(code).toMatch(/^[A-Z0-9]+-[A-Z0-9]+$/);
  await refresh(b);await b.getByRole('button',{name:'Review pairing',exact:true}).click();
  const second=b.getByRole('dialog',{name:'Compare both device screens',exact:true});await expect(second.locator('p.font-mono')).toHaveText(code);
  await first.getByRole('button',{name:'Codes match — approve on this device',exact:true}).click();await expect(first).toHaveCount(0);
  await expect(a.getByRole('button',{name:'Send to device',exact:true})).toHaveCount(0);
  await second.getByRole('button',{name:'Codes match — approve on this device',exact:true}).click();await expect(second).toHaveCount(0);await refresh(a);
  await Promise.all([a,b].map(page=>page.goto(fixture.origin+'/remote')));
  // The only test double is the OS picker. The two browsers use actual WebRTC,
  // Link pins, consent endpoints, encrypted signaling and video decoding.
  await b.evaluate(()=>{
    window.pickCount=0;
    Object.defineProperty(navigator.mediaDevices,'getDisplayMedia',{value:async()=>{
      window.pickCount++;
      const canvas=document.createElement('canvas');
      canvas.width=320;canvas.height=180;
      const paint=canvas.getContext('2d');
      const timer=setInterval(()=>{paint.fillStyle='rgb(0,220,50)';paint.fillRect(0,0,320,180);paint.fillStyle='#fff';paint.fillText(String(Date.now()),10,20);},80);
      const stream=canvas.captureStream(12);
      window.captureTrack=stream.getVideoTracks()[0];
      window.addEventListener('pagehide',()=>clearInterval(timer),{once:true});
      return stream;
    }});
  });
  const request=()=>a.getByRole('button',{name:'Request screen from Browser B'}).click();
  await request();
  await b.getByRole('button',{name:'Deny request'}).click();
  await expect(b.getByText('denied',{exact:true})).toBeVisible();
  expect(await b.evaluate(()=>window.pickCount)).toBe(0);
  await request();
  await b.getByRole('button',{name:'Choose screen and approve'}).click();
  await a.getByRole('button',{name:'Connect as viewer'}).click();
  const video=a.getByLabel('Remote screen view');
  const green=()=>video.evaluate(v=>{
    if(v.readyState<2)return -1;
    const canvas=document.createElement('canvas');canvas.width=1;canvas.height=1;
    const ctx=canvas.getContext('2d');ctx.drawImage(v,0,0,1,1);
    return ctx.getImageData(0,0,1,1).data[1];
  });
  await expect.poll(green,{timeout:25000}).toBeGreaterThan(140);
  await a.getByRole('button',{name:'Point on host preview'}).click();
  await expect(b.getByTestId('remote-pointer')).toBeVisible();
  await b.getByRole('button',{name:'Pause sharing'}).click();
  await expect.poll(green).toBe(0);
  await b.getByRole('button',{name:'Resume sharing'}).click();
  await expect.poll(green).toBeGreaterThan(140);
  await b.keyboard.press('Control+Shift+x');
  await expect.poll(()=>b.evaluate(()=>window.captureTrack.readyState)).toBe('ended');
  await expect.poll(()=>video.evaluate(v=>v.srcObject===null)).toBe(true);
  expect(await b.evaluate(()=>window.pickCount)).toBe(1);
 } finally {await Promise.all(contexts.map(context=>context.close()));}
});

import {test,expect} from '@playwright/test';
import {randomBytes} from 'node:crypto';
import {startBrowserFixture} from '../tools/browser-fixture.mjs';
test('linked originals are opt-in, account scoped, seekable and revocable',async({browser,browserName})=>{
 const fixture=await startBrowserFixture(),contexts=[];
 const name='source_'+randomBytes(5).toString('hex'),password=randomBytes(20).toString('hex');
 async function open(username,register){
  const context=await browser.newContext({ignoreHTTPSErrors:true,serviceWorkers:'block'});contexts.push(context);
  const page=await context.newPage();
  await page.addInitScript(()=>{
   if('queryPermission' in (window.FileSystemDirectoryHandle?.prototype??{})){
    window.showDirectoryPicker=async()=>{
     const root=await navigator.storage.getDirectory();
     const dir=await root.getDirectoryHandle('Locat fixture',{create:true});
     const file=await dir.getFileHandle('Original.mp4',{create:true});
     const writer=await file.createWritable();
     await writer.write(new Uint8Array(524288));await writer.write(new Uint8Array([1,2,3,4]));await writer.close();
     return dir;
    };
    return;
   }
   window.showDirectoryPicker=async()=>({async *values(){
    yield {kind:'file',getFile:async()=>new File([new Uint8Array(524288),new Uint8Array([1,2,3,4])],'Original.mp4',{type:'video/mp4'})};
   }});
  });
  await page.goto(fixture.origin);
  if(register)expect(await page.evaluate(async({username,password})=>(await fetch('/api/auth/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username,password,displayName:username})})).status,{username,password})).toBe(201);
  await page.getByTestId('login-username').fill(username);
  await page.getByTestId('login-password').fill(password);
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('entry-flow')).toHaveCount(0);
  await page.goto(fixture.origin+'/cinema');return page;
 }
 try{
  const a=await open(name,true),b=await open(name,false),foreign=await open(name+'b',true);
  const list=page=>page.evaluate(async()=> (await (await fetch('/api/device-media')).json()).items);
  await a.getByRole('button',{name:'Link folder'}).click();
  await expect(a.getByText('Original.mp4').first()).toBeVisible();
  expect(await list(b)).toEqual([]);
  await a.getByRole('button',{name:'Share with my devices'}).click();
  await expect.poll(()=>list(b)).toHaveLength(1);
  const [{streamUrl}]=await list(b);
  expect(await list(foreign)).toEqual([]);
  const read=page=>page.evaluate(async url=>{
   const r=await fetch(url,{headers:{Range:'bytes=524288-'}});
   return r.ok?[r.status,...new Uint8Array(await r.arrayBuffer())]:[r.status];
  },streamUrl);
  expect(await read(foreign)).toEqual([404]);
  expect(await read(b)).toEqual([206,1,2,3,4]);
  await expect(b.getByText('Original.mp4').first()).toBeVisible();
  if(browserName==='chromium'){
   const resume=a.getByRole('switch',{name:/Resume sharing saved folders/});
   await resume.click();await expect(resume).toHaveAttribute('aria-checked','true');
   await a.reload();
   await expect(a.getByRole('button',{name:'Stop sharing'})).toBeVisible();
   await expect.poll(async()=> (await list(b)).some(row=>row.streamUrl!==streamUrl)).toBe(true);
  }
  await a.getByRole('button',{name:'Stop sharing'}).click();
  await expect.poll(()=>list(b)).toEqual([]);
  expect(await read(b)).toEqual([404]);
 }finally{await Promise.all(contexts.map(c=>c.close()));await fixture.stop();}
});

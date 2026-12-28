import {randomBytes} from 'node:crypto';
import {chromium} from 'playwright';
import {startBrowserFixture} from './browser-fixture.mjs';

const endpoint=process.env.LOCAT_TEST_CHROMIUM_CDP;
if(!endpoint||new URL(endpoint).hostname!=='127.0.0.1')throw new Error('A disposable loopback Chromium endpoint is required.');
const username='restore_'+randomBytes(8).toString('hex');
const password=randomBytes(32).toString('base64url');
const bound='Device bound and local crypto initialized. Keep messaging active to open conversations.';
let stage='fixture startup',fixture,browser,oldContext,replacement,activeDialog;
try{
  fixture=await startBrowserFixture({matrix:true});
  browser=await chromium.connectOverCDP(endpoint);
  const newContext=async()=>{
    const context=await browser.newContext({ignoreHTTPSErrors:true,serviceWorkers:'block'});
    await context.route('**/*',route=>new URL(route.request().url()).origin===fixture.origin?route.continue():route.abort());
    return context;
  };
  async function login(page){
    await page.goto(fixture.origin);
    await page.getByTestId('login-username').fill(username);
    await page.getByTestId('login-password').fill(password);
    await page.getByTestId('login-submit').click();
    await page.getByTestId('entry-flow').waitFor({state:'detached'});
  }
  async function bind(page){
    await page.goto(fixture.origin+'/settings');
    await page.getByRole('button',{name:'Set up messaging device',exact:true}).click();
    const dialog=page.getByRole('dialog',{name:'Messaging device setup',exact:true});
    activeDialog=dialog;
    await dialog.getByRole('button',{name:'Create and bind managed session',exact:true}).click();
    await dialog.getByText(bound,{exact:true}).waitFor({timeout:60000});
    return dialog;
  }
  stage='disposable account registration';
  oldContext=await newContext();
  const oldPhone=await oldContext.newPage();
  await oldPhone.goto(fixture.origin);
  const registered=await oldPhone.evaluate(async input=>(await fetch('/api/auth/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)})).status,{username,password,displayName:'Recovery rehearsal'});
  if(registered!==201)throw new Error('Registration rejected');
  await login(oldPhone);
  stage='old device binding';
  const old=await bind(oldPhone);
  const oldSigning=await old.getByText(/^Public signing key: /).innerText();
  stage='identity backup';
  await old.getByRole('button',{name:'Create recovery key',exact:true}).click();
  const recoveryKey=await old.getByLabel('Save this recovery key',{exact:true}).inputValue();
  await old.getByRole('checkbox',{name:/I saved this key/}).check();
  await old.getByRole('button',{name:'Enable recovery',exact:true}).click();
  await old.getByText(/^Identity backup confirmed/).waitFor({timeout:75000});
  await oldContext.close();
  oldContext=undefined;

  stage='replacement binding with empty browser storage';
  replacement=await newContext();
  const newPhone=await replacement.newPage();
  await login(newPhone);
  const dialog=await bind(newPhone);
  const newSigning=await dialog.getByText(/^Public signing key: /).innerText();
  if(newSigning===oldSigning)throw new Error('Replacement must use distinct device keys');
  stage='wrong recovery key rejection';
  await dialog.getByRole('button',{name:'Create recovery key',exact:true}).click();
  const wrong=await dialog.getByLabel('Save this recovery key',{exact:true}).inputValue();
  await dialog.getByRole('button',{name:'Restore identity',exact:true}).click();
  await dialog.getByLabel('Saved Matrix recovery key',{exact:true}).fill(wrong);
  await dialog.getByRole('button',{name:'Restore and verify this device',exact:true}).click();
  await dialog.getByText('This key does not unlock the messaging identity for this account.',{exact:true}).waitFor({timeout:75000});

  stage='lost-phone recovery and device trust';
  await dialog.getByLabel('Saved Matrix recovery key',{exact:true}).fill(recoveryKey);
  await dialog.getByRole('button',{name:'Restore and verify this device',exact:true}).click();
  await dialog.getByText('Messaging identity restored. Matrix confirmed trust for this device.',{exact:true}).waitFor({timeout:75000});
  process.stdout.write('PASS: identity backup, distinct replacement device, wrong key rejected, restored identity and cross-signing trust.\\n'.replace('\\n','\n'));
}catch(error){
  process.stderr.write('FAIL: '+stage+' ('+(error?.name??'Error')+')\n');
  if(stage==='fixture startup'&&typeof error?.message==='string'){
    for(const line of error.message.split(String.fromCharCode(10)).slice(0,16)){
      if(/error|exception|failed|timed out|not found|usage|unrecognized|exited|requires/i.test(line))process.stderr.write(line.replace(/[A-Za-z0-9_-]{24,}/g,'[redacted]').slice(0,300)+'\n');
    }
  }
  if(activeDialog){
    const alerts=await activeDialog.getByRole('alert').allTextContents().catch(()=>[]);
    for(const alert of alerts)if(/^[a-zA-Z0-9 .,;:()_'-]{1,220}$/.test(alert))process.stderr.write(alert+'\n');
  }
  process.exitCode=1;
}finally{
  await oldContext?.close().catch(()=>{});
  await replacement?.close().catch(()=>{});
  await browser?.close().catch(()=>{});
  await fixture?.stop();
}

import {test,expect} from '@playwright/test';
import {randomBytes} from 'node:crypto';
import {startBrowserFixture} from '../tools/browser-fixture.mjs';

test('host creates the first admin, signs in with a handle and reloads the console',async({browser})=>{
 const fixture=await startBrowserFixture({hostSetup:true});
 const context=await browser.newContext({ignoreHTTPSErrors:true,serviceWorkers:'block'});
 try {
  const page=await context.newPage();
  await page.goto(fixture.origin);
  await expect(page.getByText('Set up the first administrator',{exact:true})).toBeVisible();
  const password=randomBytes(24).toString('hex');
  const ticket=fixture.hostTicket();
  const claim={ticket,username:'owner',password,serverName:'My Pi',registrationMode:'closed'};
  expect((await context.request.post(fixture.origin+'/api/auth/register',{headers:{origin:fixture.origin},data:claim})).status()).toBe(403);
  const setup=(input,origin=fixture.origin)=>context.request.post(fixture.origin+'/api/server/setup',{headers:{origin},data:input});
  expect((await setup({...claim,ticket:'bad'})).status()).toBe(403);
  expect((await setup(claim,'https://untrusted.invalid')).status()).toBe(403);
  await page.goto(fixture.origin+'/server#host='+ticket);
  await expect(page.getByTestId('host-setup')).toBeVisible();
  expect(new URL(page.url()).hash).toBe('');
  const next=()=>page.getByRole('button',{name:'Continue',exact:true}).click();
  await page.getByLabel('Server name',{exact:true}).fill('My Pi');
  await next();
  await page.getByLabel('Administrator username',{exact:true}).fill('@Owner');
  await page.getByLabel('New password',{exact:true}).fill(password);
  await page.getByLabel('Confirm password',{exact:true}).fill('wrong');
  await next();
  await expect(page.getByText('The passwords do not match.')).toBeVisible();
  await page.getByLabel('Confirm password',{exact:true}).fill(password);
  await next();await next();
  await page.getByRole('button',{name:'Create server administrator'}).click();
  await expect(page).toHaveURL(fixture.origin+'/admin');
  await expect(page.getByRole('heading',{name:'Administration',exact:true}).first()).toBeVisible();
  expect((await setup(claim)).status()).toBe(403);
  const info=await (await context.request.get(fixture.origin+'/api/server/info')).json();
  expect(info).toMatchObject({hasAdmin:true,serverName:'My Pi',registrationMode:'closed'});
  await page.getByRole('button',{name:/Media & Security/}).click();
  await page.getByRole('button',{name:'Enable folder'}).click();
  await page.getByLabel('Your admin password (required)',{exact:true}).fill(password);
  await page.getByTestId('admin-confirm-submit').click();
  await expect(page.getByRole('button',{name:'Disable folder'})).toBeVisible();
  await fixture.restartGateway();
  const config=await (await context.request.get(fixture.origin+'/api/admin/media/config')).json();
  expect(config.hostFolders[0]).toMatchObject({name:'test-library',enabled:true});
  await page.reload();
  await expect(page.getByRole('heading',{name:'Administration',exact:true}).first()).toBeVisible();
  expect((await context.request.get(fixture.origin+'/api/admin/users')).status()).toBe(200);
 } finally {
  try {await Promise.all(context.pages().map(page=>page.close()));await context.close();}
  finally {await fixture.stop();}
 }
});

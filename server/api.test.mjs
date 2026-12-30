import WebSocket from 'ws';
import { once } from "node:events";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm, mkdir, writeFile, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import {request as httpRequest} from 'node:http';
import {randomBytes,createHash} from 'node:crypto';
import {openDatabase} from './database.mjs';

async function freePort() {
  const server = createServer();
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

test("development API: auth, isolation, discovery and messaging security gate", async () => {
  const dir = await mkdtemp(join(tmpdir(), "locat-api-test-"));
  const mediaDir = join(dir, "media");
  await mkdir(mediaDir);
  await writeFile(join(mediaDir, "movie.mp4"), "0123456789");
  await writeFile(join(mediaDir, "song.flac"), "audio-fixture");
  await writeFile(join(mediaDir, "ignored.txt"), "not media");
  const outside = join(dir, "private.mp4");
  await writeFile(outside, "private-outside-root");
  let supportsSymlinks = true;
  try { await symlink(outside, join(mediaDir, "escape.mp4")); } catch { supportsSymlinks = false; }
  const port = await freePort();
  const origin = "http://127.0.0.1:" + port;
  const child = spawn(process.execPath, ["server/index.mjs"], {
    cwd: process.cwd(),
    env: { ...process.env, LOCAT_HOST: "127.0.0.1", LOCAT_PORT: String(port), LOCAT_PUBLIC_ORIGIN:origin, LOCAT_DATABASE_FILE: join(dir, "auth.sqlite"), LOCAT_MEDIA_ACCESS_MODE:'authenticated', LOCAT_DISABLE_LOCAL_MATRIX: '1', LOCAT_MEDIA_AUTHORIZED_ROOTS: mediaDir },
    stdio: "ignore",
  });
  async function request(path, method = "GET", data, cookie, extraHeaders = {}) {
    const headers = { Origin: origin, ...extraHeaders };
    if (data !== undefined) headers["Content-Type"] = "application/json";
    if (cookie) headers.Cookie = cookie;
    return fetch(origin + path, { method, headers, body: data === undefined ? undefined : JSON.stringify(data) });
  }
  try {
    let ready = false;
    for (let i = 0; i < 60; i++) {
      if (child.exitCode !== null) throw new Error("API exited during startup");
      try { const res = await request("/api/ready"); if (res.ok) { ready = true; break; } } catch {}
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.equal(ready, true, "API did not become ready");
    const discoveryResponse=await request('/.well-known/locat');
    assert.equal(discoveryResponse.headers.get('access-control-allow-origin'),'*');
    const discovery=await discoveryResponse.json();assert.equal(discovery.origin,origin);assert.match(discovery.serverId,/^[a-f0-9-]{36}$/);
    assert.equal(discovery.capabilities.privateMessaging,false);assert.equal(discovery.capabilities.federation,false);
    const password = "long-test-password-123";
    assert.equal((await request("/api/auth/register", "POST", { username: "alice", displayName: "Alice", password })).status, 201);
    assert.equal((await request("/api/auth/register", "POST", { username: "bob", displayName: "Bob", password })).status, 201);
    assert.equal((await request("/api/auth/register", "POST", null)).status, 400);
    assert.equal((await request("/api/messages")).status, 401);
    const login = await request("/api/auth/login", "POST", { username: "alice", password });
    assert.equal(login.status, 200);
    const aliceCookie = login.headers.get("set-cookie").split(";")[0];
    const socket=new WebSocket(origin.replace('http:','ws:')+'/api/connect/socket',{headers:{Origin:origin,Cookie:aliceCookie}});
    try{
      assert.equal(JSON.parse((await once(socket,'message'))[0]).type,'ready');
      const pong=once(socket,'message');socket.send(JSON.stringify({type:'ping',id:'api-check'}));
      assert.deepEqual(JSON.parse((await pong)[0]),{type:'pong',id:'api-check'});
    }finally{socket.terminate();}
    const bobLogin = await request("/api/auth/login", "POST", { username: "bob", password });
    const bobCookie = bobLogin.headers.get("set-cookie").split(";")[0];
    const bob = (await (await request("/api/users/search?q=bob", "GET", undefined, aliceCookie)).json()).users[0];
    assert.ok(bob.id);
    for(const path of ['/api/auth/me','/api/media','/api/contacts','/api/users/search?q=bob','/api/preferences','/api/profile/privacy','/api/auth/sessions','/api/private/vault','/api/private/secrets','/api/security/events'])assert.equal((await request(path,'GET',undefined,aliceCookie,{'X-Locat-Account':bob.id})).status,403,'Stale account guard: '+path);
    assert.equal((await request('/api/contacts','GET',undefined,bobCookie,{'X-Locat-Account':bob.id})).status,200,'Matching expected account remains authorized');
    assert.equal(bob.globalIdentity.address,bob.lcCode+'@127.0.0.1:'+port);
    assert.equal((await (await request('/api/users/search?q='+encodeURIComponent(bob.globalIdentity.address),'GET',undefined,aliceCookie)).json()).users[0].id,bob.id);
    assert.equal((await request('/api/users/search?q=LC-1234@elsewhere.test','GET',undefined,aliceCookie)).status,501);
    assert.equal((await request("/api/media")).status, 401);
    const media = await (await request("/api/media", "GET", undefined, aliceCookie)).json();
    assert.equal(media.items.length, 2);
    assert.ok(!JSON.stringify(media).includes(mediaDir), "absolute host paths must not escape");
    assert.equal((await request('/api/media/refresh','POST')).status,401);
    assert.equal((await request('/api/media/refresh','POST',{},aliceCookie,{Origin:'https://wrong.invalid'})).status,403);
    await writeFile(join(mediaDir,'added.png'),'photo-fixture');
    const rescanned=await request('/api/media/refresh','POST',{},aliceCookie);assert.equal(rescanned.status,200);assert.equal((await rescanned.json()).items.length,3);
    await rm(join(mediaDir,'added.png'));
    const removed=await request('/api/media/refresh','POST',{},aliceCookie);assert.equal(removed.status,200);assert.equal((await removed.json()).items.length,2);
    for(let count=0;count<4;count++)assert.equal((await request('/api/media/refresh','POST',{},aliceCookie)).status,200);
    const throttled=await request('/api/media/refresh','POST',{},aliceCookie);assert.equal(throttled.status,429);assert.ok(Number(throttled.headers.get('retry-after'))>0);assert.ok(Number(throttled.headers.get('retry-after'))<=60);
    assert.equal((await request('/api/media','GET',undefined,aliceCookie)).status,200,'cached library remains readable while refresh is throttled');
    assert.equal((await request('/api/media/refresh','POST',{},bobCookie)).status,200,'another account retains its own refresh budget');
    const movie = media.items.find(item => item.name === "movie.mp4");
    const whole = await request(movie.streamUrl, "GET", undefined, aliceCookie);
    assert.equal(whole.status, 200); assert.equal(await whole.text(), "0123456789");
    const partial = await request(movie.streamUrl, "GET", undefined, aliceCookie, { Range: "bytes=2-5" });
    assert.equal(partial.status, 206); assert.equal(partial.headers.get("content-range"), "bytes 2-5/10"); assert.equal(await partial.text(), "2345");
    const suffix = await request(movie.streamUrl, "GET", undefined, bobCookie, { Range: "bytes=-3" });
    assert.equal(await suffix.text(), "789");
    assert.equal((await request(movie.streamUrl, "GET", undefined, aliceCookie, { Range: "bytes=50-" })).status, 416);
    const head = await request(movie.streamUrl, "HEAD", undefined, aliceCookie);
    assert.equal(head.headers.get("content-length"), "10"); assert.equal(await head.text(), "");
    assert.equal((await request(movie.streamUrl)).status, 401);
    assert.equal((await request("/api/media/stream/invalid", "GET", undefined, aliceCookie)).status, 400);
    assert.equal((await request("/api/media/stream/" + "0".repeat(64), "GET", undefined, aliceCookie)).status, 404);
    const probeUrl = movie.streamUrl.replace('/stream/', '/probe/');
    assert.equal((await request(probeUrl)).status, 401);
    assert.equal((await request('/api/media/probe/invalid', 'GET', undefined, aliceCookie)).status, 400);
    assert.equal((await request(movie.streamUrl + '?mode=shell', 'GET', undefined, aliceCookie)).status, 400);
    assert.equal((await request(movie.streamUrl + '?audio=2', 'GET', undefined, aliceCookie)).status, 400);
    assert.equal((await request(movie.streamUrl + '?mode=remux', 'HEAD', undefined, aliceCookie)).status, 405);
    assert.equal((await request(movie.streamUrl + '?mode=remux', 'GET', undefined, aliceCookie, { Range: 'bytes=5-' })).status, 416);
    for(const query of ['mode=transcode&start=-1','mode=transcode&start=1.5','mode=transcode&start=86401','mode=transcode&start=2&start=3','mode=transcode&unknown=1','mode=transcode&request=','mode=transcode&request=a&request=b','mode=transcode&request=../../bad','mode=transcode&request='+('a'.repeat(65)),'start=1'])assert.equal((await request(movie.streamUrl+'?'+query,'GET',undefined,aliceCookie)).status,400);
    // The fixture is deliberately not video: a valid timestamp must reach inspection (503), not be rejected as malformed (400).
    for(const start of [0,1,12,86400])assert.equal((await request(movie.streamUrl+'?mode=transcode&request=fixture-1&start='+start,'GET',undefined,aliceCookie)).status,503);
    for(const query of ['height=720','mode=remux&height=480','mode=transcode&height=4320','mode=transcode&height=0720','mode=transcode&height=720&height=480','mode=transcode&height=480.0'])assert.equal((await request(movie.streamUrl+'?'+query,'GET',undefined,aliceCookie)).status,400);
    for(const height of [2160,1440,1080,720,480,360,240,144])assert.equal((await request(movie.streamUrl+'?mode=transcode&height='+height,'GET',undefined,aliceCookie)).status,503);
    const invalidProbe = await request(probeUrl, 'GET', undefined, aliceCookie);
    assert.equal(invalidProbe.status, 503); assert.ok(!(await invalidProbe.text()).includes(mediaDir));
    if (supportsSymlinks) {
      await rm(join(mediaDir, "movie.mp4")); await symlink(outside, join(mediaDir, "movie.mp4"));
      assert.equal((await request(movie.streamUrl, "GET", undefined, aliceCookie)).status, 404);
    }
    assert.match(bob.lcCode, /^LC-[1-9][0-9]{3}$/);
    const codeLookup = await (await request("/api/users/search?q=" + bob.lcCode, "GET", undefined, aliceCookie)).json();
    assert.equal(codeLookup.users[0].id, bob.id);
    assert.equal((await request("/api/diagnostics")).status, 401);
    const diagnostics = await (await request("/api/diagnostics", "GET", undefined, aliceCookie)).json();
    assert.equal(diagnostics.database.schemaVersion, 27); assert.equal(diagnostics.database.accessible, true);
    assert.equal(diagnostics.privateMessaging, "not-enabled"); assert.ok(!JSON.stringify(diagnostics).includes(dir));
    const privateConfig={v:1,storeId:'11111111-1111-4111-8111-111111111111',salt:Buffer.alloc(16).toString('base64'),iterations:600000,wrappedKey:{v:1,iv:Buffer.alloc(12).toString('base64'),data:Buffer.alloc(48).toString('base64')}};
    const privateEnvelope=privateConfig.wrappedKey;const privateId='22222222-2222-4222-8222-222222222222';
    assert.equal((await request('/api/private/vault')).status,401);
    assert.equal((await request('/api/private/vault/initialize','POST',{config:privateConfig},aliceCookie,{Origin:'https://evil.invalid'})).status,403);
    assert.equal((await request('/api/private/vault/initialize','POST',{config:privateConfig},aliceCookie)).status,201);
    assert.equal((await request('/api/private/vault/initialize','POST',{config:privateConfig},aliceCookie)).status,409);
    const privatePut={id:privateId,expectedRevision:0,envelope:privateEnvelope};
    assert.equal((await request('/api/private/vault/put','POST',{...privatePut,plaintext:'secret'},aliceCookie)).status,400);
    assert.equal((await request('/api/private/vault/put','POST',privatePut,aliceCookie)).status,200);
    assert.equal((await request('/api/private/vault/put','POST',privatePut,aliceCookie)).status,409);
    assert.equal((await request('/api/private/vault/'+privateId,'GET',undefined,bobCookie)).status,404);
    assert.equal((await request('/api/private/secrets/'+privateId,'GET',undefined,aliceCookie)).status,404);
    const privateStatus=await (await request('/api/private/vault','GET',undefined,aliceCookie)).json();assert.equal(privateStatus.objects.length,1);assert.ok(!JSON.stringify(privateStatus.objects).includes('envelope'));
    const nextPrivateConfig={...privateConfig,salt:Buffer.alloc(16,3).toString('base64'),wrappedKey:{v:1,iv:Buffer.alloc(12,3).toString('base64'),data:Buffer.alloc(48,3).toString('base64')}};
    const rewrap={expectedConfig:privateConfig,config:nextPrivateConfig};
    assert.equal((await request('/api/private/vault/rewrap','POST',rewrap)).status,401);
    assert.equal((await request('/api/private/vault/rewrap','POST',rewrap,bobCookie)).status,409);
    assert.equal((await request('/api/private/vault/rewrap','POST',rewrap,aliceCookie,{Origin:'https://evil.invalid'})).status,403);
    assert.equal((await request('/api/private/vault/rewrap','POST',{...rewrap,passphrase:'never-send-this'},aliceCookie)).status,400);
    assert.equal((await request('/api/private/vault/rewrap','POST',{...rewrap,config:{...nextPrivateConfig,storeId:privateId}},aliceCookie)).status,400);
    assert.equal((await request('/api/private/vault/rewrap','POST',rewrap,aliceCookie)).status,200);
    assert.equal((await request('/api/private/vault/rewrap','POST',rewrap,aliceCookie)).status,409);
    const afterRewrap=await(await request('/api/private/vault','GET',undefined,aliceCookie)).json();
    assert.deepEqual(afterRewrap.config,nextPrivateConfig);assert.deepEqual(afterRewrap.objects,privateStatus.objects);
    assert.equal((await request('/api/private/vault/remove','POST',{id:privateId,expectedRevision:2},aliceCookie)).status,409);
    assert.equal((await request('/api/private/vault/remove','POST',{id:privateId,expectedRevision:1},aliceCookie)).status,200);
    for(const event of ['initialized','written','removed','passphrase.changed']){
      const activity=await(await request('/api/security/events?q='+encodeURIComponent('private.vault.'+event),'GET',undefined,aliceCookie)).json();
      assert.equal(activity.events.filter(row=>row.event==='private.vault.'+event).length,1);
    }

    async function registerDevice(name,cookieValue) {
      const identity=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},false,['deriveBits']);
      const publicKey=Buffer.from(await crypto.subtle.exportKey('spki',identity.publicKey)).toString('base64');
      const registered=await request('/api/link/register','POST',{name,platform:'web',publicKey},cookieValue);assert.equal(registered.status,201);const {id}=await registered.json();
      const challenge=await (await request('/api/link/challenge','POST',{id},cookieValue)).json();
      const remote=await crypto.subtle.importKey('spki',Buffer.from(challenge.publicKey,'base64'),{name:'ECDH',namedCurve:'P-256'},false,[]);
      const bits=await crypto.subtle.deriveBits({name:'ECDH',public:remote},identity.privateKey,256);const keyBase=await crypto.subtle.importKey('raw',bits,'HKDF',false,['deriveKey']);
      const context=new TextEncoder().encode(`locat-link-device-proof:ui3-v1:${challenge.userId}:${id}:${challenge.id}`);
      const key=await crypto.subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt:context,info:new TextEncoder().encode('challenge-response')},keyBase,{name:'AES-GCM',length:256},false,['decrypt']);
      const answer=Buffer.from(await crypto.subtle.decrypt({name:'AES-GCM',iv:Buffer.from(challenge.iv,'base64'),additionalData:context},key,Buffer.from(challenge.data,'base64'))).toString('base64');
      const proved=await request('/api/link/prove','POST',{id:challenge.id,answer},cookieValue);assert.equal(proved.status,200);const proof=await proved.json();
      assert.equal((await request('/api/link/prove','POST',{id:challenge.id,answer},cookieValue)).status,403);
      return {id,publicKey,identity,userId:challenge.userId,headers:{'X-Locat-Device-Proof':proof.token}};
    }
    assert.equal((await request('/api/link/devices')).status,401);
    assert.equal((await request('/api/link/devices','GET',undefined,aliceCookie)).status,403);
    const firstDevice=await registerDevice('First',aliceCookie),secondDevice=await registerDevice('Second',aliceCookie),foreignDevice=await registerDevice('Foreign',bobCookie);
    assert.equal((await request('/api/link/matrix/status')).status,401);
    assert.equal((await request('/api/link/matrix/status','GET',undefined,aliceCookie)).status,403);
    const matrixStatus=await (await request('/api/link/matrix/status','GET',undefined,aliceCookie,firstDevice.headers)).json();assert.equal(matrixStatus.configured,false);assert.equal(matrixStatus.device,null);
    assert.equal((await request('/_matrix/client/v3/account/whoami','GET',undefined,aliceCookie)).status,503);
    assert.equal((await request('/api/link/connectivity')).status,401);
    assert.equal((await request('/api/link/connectivity','GET',undefined,aliceCookie)).status,403);
    assert.deepEqual(await (await request('/api/link/connectivity','GET',undefined,aliceCookie,firstDevice.headers)).json(),{iceServers:[],hasRelay:false,expiresAt:null});
    assert.equal((await request('/api/link/connectivity','GET',undefined,bobCookie,firstDevice.headers)).status,403);
    assert.equal((await request('/api/link/devices','GET',undefined,bobCookie,firstDevice.headers)).status,403);
    assert.equal((await request('/api/link/pair','POST',{peer:foreignDevice.id},aliceCookie,firstDevice.headers)).status,404);
    assert.equal((await request('/api/link/rename','POST',{name:'Forged',id:secondDevice.id},aliceCookie,firstDevice.headers)).status,400);
    assert.equal((await request('/api/link/rename','POST',{name:'Forged'},aliceCookie,{...firstDevice.headers,Origin:'https://evil.invalid'})).status,403);
    const pairingResponse=await request('/api/link/pair','POST',{peer:secondDevice.id},aliceCookie,firstDevice.headers);assert.equal(pairingResponse.status,201);const pairingId=(await pairingResponse.json()).id;
    const confirmOne=await (await request('/api/link/confirm','POST',{id:pairingId,approved:true},aliceCookie,firstDevice.headers)).json();assert.equal(confirmOne.verified,false);
    const confirmTwo=await (await request('/api/link/confirm','POST',{id:pairingId,approved:true},aliceCookie,secondDevice.headers)).json();assert.equal(confirmTwo.verified,true);
    assert.equal((await request('/api/link/confirm','POST',{id:pairingId,approved:true},bobCookie,foreignDevice.headers)).status,404);
    const liveDevices=await (await request('/api/link/devices','GET',undefined,aliceCookie,firstDevice.headers)).json();assert.equal(liveDevices.devices.length,2);assert.equal(liveDevices.pairs[0].status,'verified');
    const createLinkPayload=await request('/api/link/payload/create','POST',{pairId:pairingId,peer:secondDevice.id,kind:'text',name:'Encrypted text',mime:'text/plain',size:4},aliceCookie,firstDevice.headers);assert.equal(createLinkPayload.status,201);const relayPayload=(await createLinkPayload.json()).payload;
    const remoteDeviceKey=await crypto.subtle.importKey('spki',Buffer.from(secondDevice.publicKey,'base64'),{name:'ECDH',namedCurve:'P-256'},false,[]);
    const linkBits=await crypto.subtle.deriveBits({name:'ECDH',public:remoteDeviceKey},firstDevice.identity.privateKey,256);const linkBase=await crypto.subtle.importKey('raw',linkBits,'HKDF',false,['deriveKey']);
    const linkKey=await crypto.subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt:new TextEncoder().encode('locat-ui3-link:v1'),info:new TextEncoder().encode(JSON.stringify([firstDevice.userId,pairingId]))},linkBase,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
    const relayAad=new TextEncoder().encode(JSON.stringify(['locat-ui3-link-payload:v1',relayPayload.userId,relayPayload.pairId,relayPayload.id,relayPayload.fromDevice,relayPayload.toDevice,relayPayload.kind,relayPayload.name,relayPayload.mime,relayPayload.size,relayPayload.chunkCount,0]));
    const relayIv=crypto.getRandomValues(new Uint8Array(12));const relayCipher=await crypto.subtle.encrypt({name:'AES-GCM',iv:relayIv,additionalData:relayAad},linkKey,new TextEncoder().encode('link'));
    const relayEnvelope={v:1,iv:Buffer.from(relayIv).toString('base64'),data:Buffer.from(relayCipher).toString('base64')};
    assert.equal((await request('/api/link/payload/chunk','POST',{id:relayPayload.id,seq:0,envelope:relayEnvelope},aliceCookie,secondDevice.headers)).status,403);
    assert.equal((await request('/api/link/payload/chunk','POST',{id:relayPayload.id,seq:0,envelope:relayEnvelope},aliceCookie,firstDevice.headers)).status,200);
    assert.equal((await request('/api/link/payload?id='+relayPayload.id+'&seq=0','GET',undefined,aliceCookie,firstDevice.headers)).status,403);
    assert.equal((await request('/api/link/payload?id='+relayPayload.id+'&seq=0','GET',undefined,bobCookie,foreignDevice.headers)).status,404);
    const relayed=await (await request('/api/link/payload?id='+relayPayload.id+'&seq=0','GET',undefined,aliceCookie,secondDevice.headers)).json();assert.deepEqual(relayed.envelope,relayEnvelope);
    const senderPublicKey=await crypto.subtle.importKey('spki',Buffer.from(firstDevice.publicKey,'base64'),{name:'ECDH',namedCurve:'P-256'},false,[]);const receiverBits=await crypto.subtle.deriveBits({name:'ECDH',public:senderPublicKey},secondDevice.identity.privateKey,256);const receiverBase=await crypto.subtle.importKey('raw',receiverBits,'HKDF',false,['deriveKey']);const receiverKey=await crypto.subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt:new TextEncoder().encode('locat-ui3-link:v1'),info:new TextEncoder().encode(JSON.stringify([firstDevice.userId,pairingId]))},receiverBase,{name:'AES-GCM',length:256},false,['decrypt']);
    assert.equal(new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:Buffer.from(relayed.envelope.iv,'base64'),additionalData:relayAad},receiverKey,Buffer.from(relayed.envelope.data,'base64'))),'link');
    assert.equal((await request('/api/link/payload/finish','POST',{id:relayPayload.id,status:'complete'},aliceCookie,firstDevice.headers)).status,403);
    assert.equal((await request('/api/link/payload/finish','POST',{id:relayPayload.id,status:'complete'},aliceCookie,secondDevice.headers)).status,200);
    assert.equal((await request('/api/link/payload/chunk','POST',{id:relayPayload.id,seq:0,envelope:relayEnvelope},aliceCookie,firstDevice.headers)).status,409);
    const remoteCreated=await request('/api/link/remote/create','POST',{pairId:pairingId,host:secondDevice.id},aliceCookie,firstDevice.headers);assert.equal(remoteCreated.status,201);const remoteId=(await remoteCreated.json()).session.id;
    assert.equal((await request('/api/link/remote/decide','POST',{id:remoteId,approved:true},aliceCookie,firstDevice.headers)).status,403);
    const remoteSignalId=crypto.randomUUID(),remotePlain={type:'offer',sdp:'v=0\r\n'};
    const remoteAad=new TextEncoder().encode(JSON.stringify(['locat-ui3-remote-signal:v1',firstDevice.userId,pairingId,remoteId,remoteSignalId,secondDevice.id,firstDevice.id,'offer']));
    const remoteIv=crypto.getRandomValues(new Uint8Array(12));const remoteCipher=await crypto.subtle.encrypt({name:'AES-GCM',iv:remoteIv,additionalData:remoteAad},linkKey,new TextEncoder().encode(JSON.stringify(remotePlain)));const remoteEnvelope={v:1,iv:Buffer.from(remoteIv).toString('base64'),data:Buffer.from(remoteCipher).toString('base64')};
    const remoteCommand={id:remoteId,signalId:remoteSignalId,kind:'offer',envelope:remoteEnvelope};
    assert.equal((await request('/api/link/remote/signal','POST',remoteCommand,aliceCookie,secondDevice.headers)).status,409);
    assert.equal((await request('/api/link/remote/decide','POST',{id:remoteId,approved:true},aliceCookie,{...secondDevice.headers,Origin:'https://evil.invalid'})).status,403);
    assert.equal((await request('/api/link/remote/decide','POST',{id:remoteId,approved:true},aliceCookie,secondDevice.headers)).status,200);
    assert.equal((await request('/api/link/remote/signal','POST',remoteCommand,aliceCookie,firstDevice.headers)).status,403);
    assert.equal((await request('/api/link/remote/signal','POST',remoteCommand,aliceCookie,secondDevice.headers)).status,200);
    const remoteReceived=await (await request('/api/link/remote/signals?id='+remoteId,'GET',undefined,aliceCookie,firstDevice.headers)).json();assert.equal(remoteReceived.signals.length,1);
    assert.deepEqual(JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:Buffer.from(remoteReceived.signals[0].envelope.iv,'base64'),additionalData:remoteAad},receiverKey,Buffer.from(remoteReceived.signals[0].envelope.data,'base64')))),remotePlain);
    assert.equal((await request('/api/link/remote/signals?id='+remoteId,'GET',undefined,bobCookie,foreignDevice.headers)).status,404);
    assert.equal((await request('/api/link/remote/close','POST',{id:remoteId},aliceCookie,firstDevice.headers)).status,200);
    assert.equal((await request('/api/link/remote/signal','POST',{...remoteCommand,signalId:crypto.randomUUID()},aliceCookie,secondDevice.headers)).status,409);
    assert.equal((await request('/api/link/revoke','POST',{id:secondDevice.id},aliceCookie,firstDevice.headers)).status,200);
    assert.equal((await request('/api/link/connectivity','GET',undefined,aliceCookie,secondDevice.headers)).status,403);
    assert.equal((await request('/api/link/devices','GET',undefined,aliceCookie,secondDevice.headers)).status,403);
    assert.equal((await request('/api/link/register','POST',{name:'Reuse',platform:'web',publicKey:secondDevice.publicKey},aliceCookie)).status,403);
    const payload = { recipientId: bob.id, ciphertext: "A".repeat(48), nonce: "B".repeat(24), algorithm: "client-e2ee-v1" };
    assert.equal((await request('/api/messages','POST',{...payload,plaintext:'synthetic-text'},aliceCookie)).status,501);
    assert.equal((await request('/api/messages','POST',payload,aliceCookie)).status,501);
    assert.equal((await request('/api/messages','GET',undefined,aliceCookie)).status,501);
    assert.equal((await request('/api/messages','GET',undefined,bobCookie)).status,501);
    assert.equal((await request('/api/messages','POST',payload,aliceCookie,{Origin:'https://evil.test'})).status,403);
    const alice = (await (await request("/api/auth/me", "GET", undefined, aliceCookie)).json()).user;
    assert.equal((await request("/api/contacts")).status, 401);
    assert.equal((await request("/api/contacts/request", "POST", { userId: bob.id }, aliceCookie)).status, 200);
    assert.equal((await request('/api/contacts/cancel','POST',{userId:alice.id},bobCookie)).status,404);
    assert.equal((await request('/api/contacts/cancel','POST',{userId:bob.id},aliceCookie)).status,200);
    assert.equal((await request('/api/contacts/request','POST',{userId:bob.id},aliceCookie)).status,200);
    assert.equal((await request("/api/contacts/respond", "POST", { userId: bob.id, accept: true }, aliceCookie)).status, 404);
    assert.equal((await request("/api/contacts/respond", "POST", { userId: alice.id, accept: true }, bobCookie)).status, 200);
    const coverData={op:'cover',peer:bob.id,views:1,payload:'A'.repeat(40)};
    const senderHeaders={'X-Locat-Account':alice.id},recipientHeaders={'X-Locat-Account':bob.id};
    assert.equal((await request('/api/covered','POST',{...coverData,views:0},aliceCookie,senderHeaders)).status,400);
    const sealed=await request('/api/covered','POST',coverData,aliceCookie,senderHeaders);
    assert.equal(sealed.status,201);
    const revealData={op:'reveal',id:(await sealed.json()).id,peer:alice.id};
    assert.equal((await request('/api/covered','POST',revealData,bobCookie,senderHeaders)).status,403);
    const attempts=await Promise.all([1,2].map(()=>request('/api/covered','POST',revealData,bobCookie,recipientHeaders)));
    assert.deepEqual(attempts.map(r=>r.status).sort(),[200,410]);
    const friends = (await (await request("/api/contacts", "GET", undefined, aliceCookie)).json()).contacts;
    assert.equal(friends.length, 1); assert.equal(friends[0].status, "accepted");
    assert.equal((await request('/api/profile','POST',{displayName:'Bob',bio:'Synthetic contact-only bio'},bobCookie)).status,200);
    const privacy={profileVisibility:'contacts',usernameVisibility:'contacts',allowContactRequests:false};
    assert.equal((await request('/api/profile/privacy')).status,401);
    assert.equal((await request('/api/profile/privacy','POST',privacy,bobCookie,{Origin:'https://evil.test'})).status,403);
    assert.equal((await request('/api/profile/privacy','POST',{...privacy,extra:true},bobCookie)).status,400);
    assert.equal((await request('/api/profile/privacy','POST',privacy,bobCookie)).status,200);
    assert.equal((await (await request('/api/users/search?q=bob','GET',undefined,aliceCookie)).json()).users[0].id,bob.id);
    assert.equal((await (await request('/api/contacts','GET',undefined,aliceCookie)).json()).contacts[0].user.bio,'Synthetic contact-only bio');
    assert.equal((await request('/api/contacts/remove','POST',{userId:bob.id},aliceCookie)).status,200);
    assert.deepEqual((await (await request('/api/users/search?q=bob','GET',undefined,aliceCookie)).json()).users,[]);
    const hidden=(await (await request('/api/users/search?q='+bob.lcCode,'GET',undefined,aliceCookie)).json()).users[0];
    assert.equal(hidden.username,'');assert.equal(hidden.bio,'');
    assert.equal((await request('/api/contacts/request','POST',{userId:bob.id},aliceCookie)).status,403);
    assert.equal((await (await request('/api/auth/me','GET',undefined,bobCookie)).json()).user.username,'bob');
    assert.equal((await request('/api/profile/privacy','POST',{profileVisibility:'everyone',usernameVisibility:'everyone',allowContactRequests:true},bobCookie)).status,200);
    assert.equal((await request("/api/contacts/block", "POST", { userId: alice.id, blocked: true }, bobCookie)).status, 200);
    assert.equal((await request("/api/messages", "POST", payload, aliceCookie)).status, 501);
    assert.equal((await request("/api/contacts/request", "POST", { userId: bob.id }, aliceCookie)).status, 403);
    assert.deepEqual((await (await request("/api/users/search?q=bob", "GET", undefined, aliceCookie)).json()).users, []);
    assert.equal((await request("/api/contacts/block", "POST", { userId: alice.id, blocked: false }, bobCookie)).status, 200);
    assert.deepEqual((await (await request("/api/contacts", "GET", undefined, aliceCookie)).json()).contacts, []);
    assert.equal((await request("/api/auth/sessions")).status, 401);
    const aliceSessions = (await (await request("/api/auth/sessions", "GET", undefined, aliceCookie)).json()).sessions;
    assert.equal(aliceSessions.length, 1);
    assert.equal(aliceSessions[0].current, true);
    const bobSessions = (await (await request("/api/auth/sessions", "GET", undefined, bobCookie)).json()).sessions;
    await request("/api/auth/sessions/revoke", "POST", { id: bobSessions[0].id }, aliceCookie);
    assert.equal((await request("/api/auth/me", "GET", undefined, bobCookie)).status, 200);
    assert.equal((await request("/api/profile", "POST", { displayName: "Alice Updated", bio: "My public bio" }, aliceCookie)).status, 200);
    assert.equal((await (await request("/api/auth/me", "GET", undefined, aliceCookie)).json()).user.displayName, "Alice Updated");
    assert.equal((await (await request("/api/auth/me", "GET", undefined, aliceCookie)).json()).user.bio, "My public bio");
    assert.equal((await request("/api/profile", "POST", { displayName: "Alice Updated", lcCode: "LC-1000" }, aliceCookie)).status, 400);
    assert.equal((await request("/api/auth/password", "POST", { currentPassword: "incorrect", newPassword: "new-long-password-123" }, aliceCookie)).status, 401);
    assert.equal((await request("/api/auth/password", "POST", { currentPassword: password, newPassword: "new-long-password-123" }, aliceCookie)).status, 200);
    assert.equal((await request("/api/auth/me", "GET", undefined, aliceCookie)).status, 401);
    assert.equal((await request(movie.streamUrl, "GET", undefined, aliceCookie)).status, 401);
    assert.equal((await request("/api/auth/login", "POST", { username: "alice", password })).status, 401);
    const updatedLogin = await request("/api/auth/login", "POST", { username: "alice", password: "new-long-password-123" });
    assert.equal(updatedLogin.status, 200);
    const updatedCookie = updatedLogin.headers.get("set-cookie").split(";")[0];
    assert.equal((await request("/api/preferences", "POST", { theme: "graphite", startup: "home" }, updatedCookie)).status, 200);
    assert.equal((await request("/api/preferences", "POST", { largeLibraries: true }, updatedCookie)).status, 400);
    assert.equal((await (await request("/api/preferences", "GET", undefined, updatedCookie)).json()).preferences.theme, "graphite");
    assert.deepEqual((await (await request("/api/preferences", "GET", undefined, bobCookie)).json()).preferences, {});
    const events = (await (await request("/api/security/events", "GET", undefined, updatedCookie)).json()).events;
    assert.ok(events.some(event => event.event === "password.changed"));
    assert.ok(events.some(event => event.event === "login.failed"));
    assert.equal((await request("/api/security/events")).status, 401);
    assert.equal((await request("/api/auth/logout", "POST", undefined, updatedCookie)).status, 200);
    assert.equal((await request("/api/auth/me", "GET", undefined, updatedCookie)).status, 401);
    assert.equal((await request("/api/auth/logout", "POST", undefined, aliceCookie)).status, 200);
    assert.equal((await request("/api/auth/me", "GET", undefined, aliceCookie)).status, 401);
    assert.equal((await request(movie.streamUrl, "GET", undefined, aliceCookie)).status, 401);
    // Keep a real request body incomplete while revoking its authenticated session.
    // Use fixture-owned sessions to avoid interfering with login rate-limit acceptance.
    const inspection=openDatabase(join(dir,'auth.sqlite'));
    try{
      const aliceId=inspection.userByName('alice').id,before=inspection.userById(bob.id),preferences=inspection.preferences(bob.id);
      const cases=[
        ['/api/profile',{displayName:'Revoked late profile',bio:'Must not persist'}],
        ['/api/profile/privacy',{profileVisibility:'nobody',usernameVisibility:'nobody',allowContactRequests:false}],
        ['/api/preferences',{theme:'daylight'}],
        ['/api/contacts/block',{userId:aliceId,blocked:true}],
        ['/api/auth/sessions/revoke',{id:createHash('sha256').update(bobCookie.split('=')[1]).digest('hex')}],
      ];
      for(const [path,input] of cases){
        const token=randomBytes(32).toString('hex'),hash=createHash('sha256').update(token).digest('hex'),encoded=JSON.stringify(input);
        inspection.addSession(hash,bob.id,Date.now()+60000);
        let pending;const response=new Promise((resolve,reject)=>{pending=httpRequest(origin+path,{method:'POST',headers:{Origin:origin,Cookie:'locat_session='+token,'Content-Type':'application/json','Content-Length':Buffer.byteLength(encoded)}},res=>{res.resume();res.once('end',()=>resolve(res.statusCode));});pending.on('error',reject);pending.setTimeout(5000,()=>pending.destroy(new Error('Paused account request timed out')));});
        try{pending.write(encoded.slice(0,1));await new Promise(resolve=>setTimeout(resolve,50));inspection.revokeSession(hash);pending.end(encoded.slice(1));assert.equal(await response,401,path+' must reject a session revoked during body reading');}finally{pending.destroy();}
      }
      const after=inspection.userById(bob.id);for(const key of ['displayName','bio','profileVisibility','usernameVisibility','allowContactRequests'])assert.equal(after[key],before[key]);assert.deepEqual(inspection.preferences(bob.id),preferences);assert.equal((await request('/api/auth/me','GET',undefined,bobCookie)).status,200,'Revoked actor must not revoke another owned session');
    }finally{inspection.close();}
    let limited;
    for (let i = 0; i < 25; i++) limited = await request("/api/auth/login", "POST", { username: "x", password: "x" });
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.headers.get("retry-after")) > 0);
    assert.equal((await request("/api/ready")).status, 200);
  } finally {
    if (child.exitCode === null && child.signalCode === null) { child.kill(); await once(child, "exit"); }
    await rm(dir, { recursive: true, force: true });
  }
});

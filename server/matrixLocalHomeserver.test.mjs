import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startLocalMatrixHomeserver } from './matrixLocalHomeserver.mjs';
import { matrixProvider } from './matrixBinding.mjs';
import { openDatabase } from './database.mjs';
import { createManagedMatrixProvisioner } from './matrixProvisioning.mjs';

test('built-in Matrix homeserver supports managed provisioning, key upload/query, rooms, encrypted send, and sync', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'locat-mx-local-'));
  const serviceToken = randomBytes(48).toString('base64url');
  const homeserver = await startLocalMatrixHomeserver({
    dbFile: join(dir, 'matrix-local.sqlite'),
    serverName: 'locat.local',
    serviceToken,
  });
  const db = openDatabase(join(dir, 'locat.sqlite'));

  try {
    const provider = matrixProvider({
      LOCAT_MATRIX_UPSTREAM: homeserver.origin,
      LOCAT_MATRIX_SERVER_NAME: 'locat.local',
    });
    const provisioner = createManagedMatrixProvisioner({
      provider,
      serviceToken,
      serverId: db.serverId,
      store: db.matrixBindings,
      managedDevices: db.matrixManagedDevices,
    });

    const aliceId = 'a'.repeat(32);
    const bobId = 'b'.repeat(32);
    db.addUser({ id: aliceId, username: 'alice', displayName: 'Alice', salt: 's', hash: 'h', role: 'user', status: 'active' });
    db.addUser({ id: bobId, username: 'bob', displayName: 'Bob', salt: 's', hash: 'h', role: 'user', status: 'active' });
    const d1 = db.link.register(aliceId, 'PC', 'windows', 'k1').id;
    const d2 = db.link.register(bobId, 'Phone', 'android', 'k2').id;

    const aliceCreds = await provisioner.provision(aliceId, d1, () => {});
    const bobCreds = await provisioner.provision(bobId, d2, () => {});
    assert.ok(aliceCreds.userId.endsWith(':locat.local'));
    assert.ok(bobCreds.userId.endsWith(':locat.local'));

    const headers={Authorization:'Bearer '+aliceCreds.accessToken,'X-Locat-Ttl':'60'};
    const uploadMedia=await fetch(homeserver.origin+'/_matrix/media/v3/upload',{method:'POST',headers,body:'synthetic'});
    const asset=await uploadMedia.json();
    assert.ok(asset.expires>Date.now());
    const path=homeserver.origin+'/_matrix/media/v3/download/'+asset.content_uri.slice(6);
    assert.equal((await fetch(path,{headers})).status,200);
    const {DatabaseSync}=await import('node:sqlite');
    const check=new DatabaseSync(join(dir,'matrix-local.sqlite'));
    check.exec('UPDATE mx_media SET expires=1');check.close();
    assert.equal((await fetch(path,{headers})).status,404);
    const mx = async (token, method, path, body) => {
      const r = await fetch(homeserver.origin + path, {
        method,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      return { status: r.status, json: await r.json() };
    };

    // Upload device keys
    const upload = await mx(aliceCreds.accessToken, 'POST', '/_matrix/client/v3/keys/upload', {
      device_keys: { user_id: aliceCreds.userId, device_id: aliceCreds.deviceId, algorithms: ['m.megolm.v1.aes-sha2'] },
      one_time_keys: { 'signed_curve25519:AAAAAQ': { key: 'abc' } },
    });
    assert.equal(upload.status, 200);
    assert.equal(upload.json.one_time_key_counts.signed_curve25519, 1);

    // Query keys
    const queried = await mx(bobCreds.accessToken, 'POST', '/_matrix/client/v3/keys/query', {
      device_keys: { [aliceCreds.userId]: [] },
    });
    assert.equal(queried.status, 200);
    assert.equal(queried.json.device_keys[aliceCreds.userId][aliceCreds.deviceId].device_id, aliceCreds.deviceId);

    // Create room, invite Bob, Bob joins, Alice sends encrypted event, Bob syncs
    const created = await mx(aliceCreds.accessToken, 'POST', '/_matrix/client/v3/createRoom', {
      invite: [bobCreds.userId],
      initial_state: [{ type: 'm.room.encryption', state_key: '', content: { algorithm: 'm.megolm.v1.aes-sha2' } }],
    });
    assert.equal(created.status, 200);
    const roomId = created.json.room_id;

    const joined = await mx(bobCreds.accessToken, 'POST', `/_matrix/client/v3/join/${encodeURIComponent(roomId)}`, {});
    assert.equal(joined.status, 200);

    const sent = await mx(aliceCreds.accessToken, 'PUT', `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/send/m.room.encrypted/txn1`, {
      algorithm: 'm.megolm.v1.aes-sha2',
      ciphertext: 'opaque-ciphertext',
    });
    assert.equal(sent.status, 200);
    assert.ok(sent.json.event_id.startsWith('$'));

    const synced = await mx(bobCreds.accessToken, 'GET', '/_matrix/client/v3/sync?since=0');
    assert.equal(synced.status, 200);
    const events = synced.json.rooms.join[roomId].timeline.events;
    assert.ok(events.some((e) => e.type === 'm.room.encrypted' && e.content.ciphertext === 'opaque-ciphertext'));

    // A single sync cursor must advance across room and device traffic in both directions.
    const sendRequest = await mx(aliceCreds.accessToken, 'PUT', '/_matrix/client/v3/sendToDevice/m.key.verification.request/check', {
      messages: { [bobCreds.userId]: { [bobCreds.deviceId]: { transaction_id: 'check' } } },
    });
    assert.equal(sendRequest.status, 200);
    const incremental = async cursor => (await mx(bobCreds.accessToken, 'GET', '/_matrix/client/v3/sync?since=' + cursor)).json;
    const request = await incremental(synced.json.next_batch);
    assert.equal(request.to_device.events[0]?.content.transaction_id, 'check');
    assert.ok(Number(request.next_batch) > Number(synced.json.next_batch));
    await mx(aliceCreds.accessToken, 'PUT', '/_matrix/client/v3/rooms/' + encodeURIComponent(roomId) + '/send/m.room.encrypted/txn2', {
      algorithm: 'm.megolm.v1.aes-sha2', ciphertext: 'next',
    });
    const next = await incremental(request.next_batch);
    assert.equal(next.to_device.events.length, 0);
    assert.equal(next.rooms.join[roomId].timeline.events.at(-1).content.ciphertext, 'next');

    const control=(person,op,extra={})=>homeserver.storage.request(person,false,{room:roomId,op,...extra});
    const a=aliceCreds.userId,b=bobCreds.userId;
    assert.throws(()=>control('@outsider','approve',{days:30}));
    assert.throws(()=>homeserver.storage.request(a,false,{op:'configure',mode:'persistent',hours:1}));
    const ids=[sent.json.event_id,next.rooms.join[roomId].timeline.events.at(-1).event_id];
    const timeline=async()=> (await mx(bobCreds.accessToken,'GET','/_matrix/client/v3/sync?since=0')).json.rooms.join[roomId].timeline.events.filter(e=>ids.includes(e.event_id));
    control(a,'ack',{ids});
    assert.equal((await timeline()).length,2);
    control(b,'ack',{ids});
    assert.equal((await timeline()).length,0);
    assert.equal(control(a,'approve',{days:30}).policy,'privacy');
    assert.throws(()=>control(b,'approve',{days:7}));
    assert.equal(control(b,'approve',{days:30}).policy,'persistent');
    const send=txn=>mx(aliceCreds.accessToken,'PUT','/_matrix/client/v3/rooms/'+encodeURIComponent(roomId)+'/send/m.room.encrypted/'+txn,{ciphertext:'retained'});
    const kept=await send('txn3');
    ids.push(kept.json.event_id);
    assert.equal((await incremental(next.next_batch)).rooms.join[roomId].timeline.events.at(-1).content.ciphertext,'retained');
    control(a,'ack',{ids});control(b,'ack',{ids});
    assert.equal((await timeline()).length,1);
    control(a,'direct');
    assert.equal(control(b,'read').policy,'direct');
    assert.equal((await send('txn4')).status,403);
    assert.equal(control(b,'privacy').policy,'privacy');
    assert.equal((await send('txn5')).status,200);
    assert.equal((await timeline()).length,1);

    // Revoke Alice's device
    await provisioner.revokeDevice(aliceId, d1, () => {});
    const afterRevoke = await mx(aliceCreds.accessToken, 'GET', '/_matrix/client/v3/account/whoami');
    assert.equal(afterRevoke.status, 401);
  } finally {
    homeserver.close();
    db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

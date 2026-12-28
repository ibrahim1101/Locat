import { test } from 'node:test';
import assert from 'node:assert/strict';
import { serverConfig, requestOrigin } from './config.mjs';
test('LAN serving fails closed without TLS and an explicit public origin', () => {
  assert.throws(() => serverConfig({ LOCAT_HOST: '0.0.0.0' }), /TLS/);
  assert.throws(() => serverConfig({ LOCAT_TLS_KEY: 'key' }), /both/);
  assert.throws(() => serverConfig({ LOCAT_PUBLIC_ORIGIN: 'https://host' }), /scheme/);
  assert.throws(() => serverConfig({ LOCAT_PUBLIC_ORIGIN: 'http://host/path' }), /origin only/);
  assert.throws(() => serverConfig({ LOCAT_PORT: 'NaN' }), /PORT/);
  const config = serverConfig({ LOCAT_HOST: '0.0.0.0', LOCAT_TLS_KEY: 'key', LOCAT_TLS_CERT: 'cert', LOCAT_PUBLIC_ORIGIN: 'https://locat.test:8787' });
  assert.equal(requestOrigin({ headers: { host: 'locat.test:8787' } }, config), 'https://locat.test:8787');
  assert.equal(requestOrigin({ headers: { host: 'attacker.test:8787' } }, config), null);
});
test('development supports loopback Vite proxy hosts but rejects DNS rebinding hosts', () => {
  const config = serverConfig({});
  assert.equal(requestOrigin({ headers: { host: '127.0.0.1:5173' } }, config), 'http://127.0.0.1:5173');
  assert.equal(requestOrigin({ headers: { host: 'localhost:8787' } }, config), 'http://localhost:8787');
  assert.equal(requestOrigin({ headers: { host: 'rebind.attacker.test' } }, config), null);
  assert.equal(requestOrigin({ headers: { host: '127.0.0.1@attacker.test' } }, config), null);
});

test('TLS termination trusts exact socket peers and fixed HTTPS origin, never forwarded headers', () => {
  assert.throws(()=>serverConfig({LOCAT_TLS_TERMINATION:'proxy',LOCAT_PUBLIC_ORIGIN:'https://locat.test'}),/PEERS/);
  assert.throws(()=>serverConfig({LOCAT_TLS_TERMINATION:'proxy',LOCAT_PROXY_PEERS:'127.0.0.1',LOCAT_PUBLIC_ORIGIN:'http://locat.test'}),/scheme/);
  const config=serverConfig({LOCAT_HOST:'0.0.0.0',LOCAT_TLS_TERMINATION:'proxy',LOCAT_PROXY_PEERS:'127.0.0.1,172.30.8.2',LOCAT_PUBLIC_ORIGIN:'https://locat.test'});
  const request=(peer,host='locat.test')=>({socket:{remoteAddress:peer},headers:{host,'x-forwarded-proto':'http','x-forwarded-host':'evil.test','x-forwarded-for':'127.0.0.1'}});
  assert.equal(config.tls,false);assert.equal(config.secure,true);
  assert.equal(requestOrigin(request('::ffff:127.0.0.1'),config),'https://locat.test');
  assert.equal(requestOrigin(request('172.30.8.2'),config),'https://locat.test');
  assert.equal(requestOrigin(request('172.30.8.3'),config),null);
  assert.equal(requestOrigin(request('127.0.0.1','evil.test'),config),null);
});

test('explicit Home Wi-Fi LAN mode accepts private LAN/Tailscale hosts but blocks public DNS rebinding hosts', () => {
  const config = serverConfig({ LOCAT_HOST: '0.0.0.0', LOCAT_LAN_MODE: '1' });
  assert.equal(config.lanMode, true);
  assert.equal(config.secure, false);
  assert.equal(requestOrigin({ headers: { host: '192.168.1.6:8787' } }, config), 'http://192.168.1.6:8787');
  assert.equal(requestOrigin({ headers: { host: '10.0.0.5:8787' } }, config), 'http://10.0.0.5:8787');
  assert.equal(requestOrigin({ headers: { host: '100.80.12.34:8787' } }, config), 'http://100.80.12.34:8787');
  assert.equal(requestOrigin({ headers: { host: 'raspberrypi.local:8787' } }, config), 'http://raspberrypi.local:8787');
  assert.equal(requestOrigin({ headers: { host: 'evil.attacker.com:8787' } }, config), null);
  assert.equal(requestOrigin({ headers: { host: '8.8.8.8:8787' } }, config), null);
});

import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const html = readFileSync(new URL('../app/src/main/assets/qr-scanner.html', import.meta.url), 'utf8');

for (const scenario of ['unsupported', 'cancel', 'pagehide', 'late permission']) {
  test('QR camera lifecycle — ' + scenario, async t => {
    const dom = new JSDOM(html, {
      runScripts: 'outside-only', pretendToBeVisual: true,
      url: 'https://appassets.androidplatform.net/assets/qr-scanner.html'
    });
    const w = dom.window;
    t.after(() => w.close());
    let stops = 0;
    let resolvePermission;
    const stream = { getTracks: () => [{ stop: () => { stops++; } }] };
    if (scenario !== 'unsupported') w.BarcodeDetector = class { async detect() { return []; } };
    w.navigator.mediaDevices = {
      getUserMedia: () => scenario === 'late permission'
        ? new Promise(resolve => { resolvePermission = resolve; })
        : Promise.resolve(stream)
    };
    w.HTMLMediaElement.prototype.play = async () => {};
    w.eval(w.document.querySelector('script').textContent);
    await new Promise(resolve => setImmediate(resolve));
    if (scenario === 'unsupported') {
      assert.match(w.document.querySelector('#status').textContent, /unavailable/);
      return;
    }
    if (scenario === 'cancel') w.document.querySelector('button:last-child').click();
    else w.dispatchEvent(new w.Event('pagehide'));
    resolvePermission?.(stream);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(stops, 1);
    assert.ok(!w.document.querySelector('#cam').srcObject);
  });
}

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMediaWatcher } from './mediaWatcher.mjs';

test('mediaWatcher debounces bursts of media file changes and cleans up on stop', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'locat-watch-'));
  let triggers = 0;
  const watcher = createMediaWatcher([dir], () => { triggers++; }, { debounceMs: 120 });
  try {
    assert.equal(watcher.active, 1);
    await writeFile(join(dir, 'ignored.txt'), 'nope');
    await writeFile(join(dir, 'movie.mp4'), 'video');
    await writeFile(join(dir, 'song.flac'), 'audio');
    await new Promise(r => setTimeout(r, 300));
    assert.equal(triggers, 1, 'Multiple simultaneous media writes should coalesce into one scan');
  } finally {
    watcher.stop();
    assert.equal(watcher.active, 0);
    await rm(dir, { recursive: true, force: true });
  }
});

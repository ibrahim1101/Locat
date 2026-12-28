import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mediaExecutable } from './mediaExecutables.mjs';
test('media tool discovery honors explicit overrides, companion location and PATH fallback', async () => {
 const dir=await mkdtemp(join(tmpdir(),'locat-tools-'));
 try {
 const sibling=join(dir,'ffprobe'+(process.platform==='win32'?'.exe':''));await writeFile(sibling,'fixture');
 assert.equal(mediaExecutable('ffmpeg',{}),'ffmpeg');
 assert.equal(mediaExecutable('ffprobe',{LOCAT_FFMPEG_PATH:join(dir,'ffmpeg')}),sibling);
 assert.equal(mediaExecutable('ffprobe',{LOCAT_FFMPEG_PATH:join(dir,'ffmpeg'),LOCAT_FFPROBE_PATH:'explicit'}),'explicit');
 assert.equal(mediaExecutable('ffmpeg',{LOCAT_FFMPEG_PATH:'missing-explicit'}),'missing-explicit');
 assert.throws(()=>mediaExecutable('other',{}));
 } finally { await rm(dir,{recursive:true,force:true}); }
});

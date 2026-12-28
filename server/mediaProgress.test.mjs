import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mediaProgress} from './mediaProgress.mjs';
test('progress reports numeric conversion speed and time across arbitrary chunk boundaries',()=>{
 const events=[],parse=mediaProgress((event,fields)=>events.push({event,...fields}));
 parse(Buffer.from('frame=15\nfps=23.5\nout_time_us=1500'));parse(Buffer.from('000\ntotal_size=1024\nspeed=0.75x\nprogress=continue\n'));
 parse(Buffer.from('frame=30\nspeed=2.0x\nprogress=end\n'));
 assert.deepEqual(events,[{event:'worker_progress',frames:15,fps:23.5,outputSeconds:1.5,outputBytes:1024,speed:0.75,complete:false},{event:'worker_progress',frames:30,speed:2,complete:true}]);
});
test('progress drops stderr, paths, tokens, nonfinite values and oversized lines',()=>{
 const events=[],parse=mediaProgress((event,fields)=>events.push({event,...fields}));
 parse(Buffer.from('http://127.0.0.1/private-token\nframe=NaN\nfps=Infinity\nspeed=N/A\nout_time_us=-50\ntotal_size=9007199254740992\nprogress=continue\n'));
 parse(Buffer.from('frame='+('9'.repeat(10000))));parse(Buffer.from('\nspeed=1x\nerror=private-path\nprogress=end\n'));
 assert.deepEqual(events,[{event:'worker_progress',speed:1,complete:true}]);
});

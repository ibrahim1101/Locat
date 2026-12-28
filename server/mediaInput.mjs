import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { parseMediaRange } from './mediaRange.mjs';

// Positional reads leave both the authorized descriptor and its shared offset
// owned by the caller. Never reopen a pathname, including during FFmpeg seeks.
export function mediaInput(fd, start = 0, end = Infinity) {
  return Readable.from((async function* () {
    let position = start;
    while (position <= end) {
      const buffer = Buffer.allocUnsafe(Math.min(64 * 1024, end - position + 1));
      const { bytesRead } = await fd.read(buffer, 0, buffer.length, position);
      if (!bytesRead) return;
      position += bytesRead;
      yield buffer.subarray(0, bytesRead);
    }
  })());
}

/** Ephemeral seekable transport for a single already-authorized file handle. */
export async function openMediaInput(fd, { mode = process.platform === 'linux' ? 'descriptor' : 'http' } = {}) {
  if (mode === 'descriptor') return { url: '/proc/self/fd/3', stdio: ['ignore', 'pipe', 'pipe', fd.fd], feed() {}, async close() {} };
  if (mode === 'pipe') {
    let input;
    return { url: 'pipe:0', stdio: ['pipe', 'pipe', 'pipe'], feed(child) { input=mediaInput(fd);child.stdin.on('error',()=>{});input.pipe(child.stdin);return input; }, async close() { input?.destroy(); } };
  }
  if (mode !== 'http') throw new Error('Invalid media input transport');
  const stat=await fd.stat();
  if(!stat.isFile() || !Number.isSafeInteger(stat.size))throw new Error('Invalid authorized media file');
  const path='/'+randomBytes(32).toString('hex'),pending=new Set();
  let authority,closing=false;
  async function handle(req,res){
    if(closing||req.url!==path||req.headers.host!==authority||req.headers.origin||!['GET','HEAD'].includes(req.method)){res.writeHead(404);res.end();return;}
    if(pending.size>=4){res.writeHead(503);res.end();return;}
    const range=parseMediaRange(req.headers.range??null,stat.size);
    const headers={'Accept-Ranges':'bytes','Cache-Control':'no-store','Content-Type':'application/octet-stream','Connection':'close'};
    if(range.status===416){res.writeHead(416,{...headers,'Content-Range':`bytes */${stat.size}`});res.end();return;}
    headers['Content-Length']=String(Math.max(0,range.end-range.start+1));
    if(range.status===206)headers['Content-Range']=`bytes ${range.start}-${range.end}/${stat.size}`;
    res.writeHead(range.status,headers);
    if(req.method==='HEAD'||!stat.size){res.end();return;}
    const input=mediaInput(fd,range.start,range.end),abort=()=>input.destroy();
    res.once('close',abort);
    try{await pipeline(input,res);}finally{res.off('close',abort);}
  }
  const server=createServer({maxHeaderSize:8192},(req,res)=>{
    const task=handle(req,res).catch(()=>res.destroy()).finally(()=>pending.delete(task));
    pending.add(task);
  });
  server.maxConnections=8;
  server.headersTimeout=5000;
  server.requestTimeout=10000;
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  authority='127.0.0.1:'+server.address().port;
  let closed;
  return {url:`http://${authority}${path}`,stdio:['ignore','pipe','pipe'],feed(){},close(){
    return closed??=(async()=>{closing=true;const stopped=new Promise(resolve=>server.close(resolve));server.closeAllConnections();await stopped;await Promise.allSettled([...pending]);})();
  }};
}

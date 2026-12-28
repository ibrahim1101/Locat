import { randomUUID, createHash } from 'node:crypto';

// Only fixed event names and explicitly selected scalar fields enter this sink.
export function mediaDiagnostics(res, id, mode, start, sink = process.env.LOCAT_MEDIA_DIAGNOSTICS === '1' ? entry => console.info(JSON.stringify(entry)) : null) {
  const requestId = randomUUID();
  res.setHeader('X-Locat-Stream-Id', requestId);
  const context = { requestId, media: createHash('sha256').update(id).digest('hex').slice(0, 16), mode, start };
  const emit = (event, fields = {}) => sink?.({ ...context, event, ...fields });
  res.once('finish', () => emit('response_finish', { status: res.statusCode }));
  res.once('close', () => emit('response_close', { status: res.headersSent ? res.statusCode : null, cancelled: !res.writableFinished }));
  let blocked = false;
  const write = res.write;
  res.write = function (...args) { const ready = write.apply(this, args); if(!ready && !blocked){ blocked=true; emit('backpressure'); } return ready; };
  res.on('drain', () => { if(blocked){blocked=false;emit('drain');} });
  emit('request');
  return emit;
}

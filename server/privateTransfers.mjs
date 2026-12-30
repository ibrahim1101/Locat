import {randomUUID} from 'node:crypto';

const maxBytes=8*1024*1024;
const chunkBytes=512*1024;
const uploadRoute=/^\/api\/transfers\/upload\/([a-f0-9-]{36})(?:\/(finish))?$/;
function validName(name){
  return typeof name==='string'&&name.length>0&&name.length<=180&&!/[\x00-\x1f\x7f/\\]/.test(name);
}
async function readChunk(req,length){
  const chunks=[];
  let size=0;
  for await(const chunk of req){
    size+=chunk.length;
    if(size>length)return null;
    chunks.push(chunk);
  }
  return size===length?Buffer.concat(chunks,size):null;
}
export function privateTransferHandler({db,sessionUser,json,limit}){
  const eligible=(sender,recipient)=>db.userById(recipient)?.status==='active'&&
    db.acceptedContact(sender,recipient)&&!db.blocked(sender,recipient);
  return async function handle(req,res,url,origin){
    const path=url.pathname;
    if(path!=='/api/transfers'&&!path.startsWith('/api/transfers/'))return false;
    const user=sessionUser(req);
    const reply=(status,data)=>{json(res,status,data);return true;};
    if(!user||user.mustChangePassword)return reply(401,{error:'Sign in required'});
    if(req.method!=='GET'&&req.headers.origin!==origin)return reply(403,{error:'Origin mismatch'});
    const upload=uploadRoute.exec(path);
    if(upload){
      if(req.headers['x-locat-account']!==user.id)return reply(403,{error:'Account changed'});
      const [,id,action]=upload;
      const begin=req.method==='POST'&&!action;
      const chunk=req.method==='PUT'&&!action;
      const finish=req.method==='POST'&&action==='finish';
      if(!begin&&!chunk&&!finish)return reply(405,{error:'Unsupported upload action'});
      const existing=db.transferMeta(id,user.id);
      if(existing?.sender===user.id){
        const params=url.searchParams;
        if(begin&&(params.get('recipient')!==existing.recipient||params.get('name')!==existing.name||
          Number(params.get('size'))!==existing.size)){
          return reply(409,{error:'Upload ID already used for another transfer. Start a new upload.'});
        }
        return reply(200,{complete:true,offset:existing.size});
      }
      if(begin){
        if(limit(user.id))return reply(429,{error:'Try again in a minute'});
        const recipient=url.searchParams.get('recipient'),name=url.searchParams.get('name'),size=Number(url.searchParams.get('size'));
        if(!recipient||recipient===user.id||!eligible(user.id,recipient))return reply(403,{error:'Choose an accepted contact'});
        if(!validName(name)||!Number.isInteger(size)||size<1||size>maxBytes)return reply(400,{error:'Invalid filename or size'});
        const row=db.beginTransferUpload({id,sender:user.id,recipient,name,size});
        if(!row)return reply(409,{error:'Upload slots full or file changed. Unfinished uploads expire after 24 hours.'});
        return reply(200,{offset:row.offset});
      }
      const row=db.transferUpload(user.id,id);
      if(!row||row.updated<Date.now()-86400000||!eligible(user.id,row.recipient))return reply(404,{error:'Upload expired or contact changed'});
      if(finish){
        if(!db.finishTransferUpload(user.id,id))return reply(409,{error:'Upload incomplete or inbox storage full'});
        return reply(200,{complete:true,offset:row.size});
      }
      if(chunk){
        const offsets=url.searchParams.getAll('offset');
        if(offsets.length!==1||!/^\d+$/.test(offsets[0]))return reply(400,{error:'Invalid upload offset'});
        const offset=Number(offsets[0]),length=Number(req.headers['content-length']);
        if(!Number.isInteger(length)||length<1||length>chunkBytes||offset+length>row.size)return reply(400,{error:'Invalid upload chunk'});
        if(offset!==row.offset)return reply(409,{error:'Upload position changed. Resume to continue.'});
        const bytes=await readChunk(req,length);
        if(!bytes||sessionUser(req)?.id!==user.id||!eligible(user.id,row.recipient))return reply(409,{error:'Upload interrupted or contact changed'});
        const next=db.appendTransferUpload(user.id,id,offset,bytes);
        if(next===null)return reply(409,{error:'Upload position changed. Resume to continue.'});
        return reply(200,{offset:next});
      }
      return reply(405,{error:'Unsupported upload action'});
    }
    if(path==='/api/transfers'&&req.method==='GET'){
      const entries=db.listTransfers(user.id).map(row=>{
        const peer=db.userById(row.sender===user.id?row.recipient:row.sender);
        return {id:row.id,name:row.name,size:row.size,created:row.created,received:row.received,
          incoming:row.recipient===user.id,peer:peer?.displayName??'Unavailable account'};
      });
      return reply(200,{entries});
    }
    if(path==='/api/transfers'&&req.method==='POST'){
      if(limit(user.id))return reply(429,{error:'Try again in a minute'});
      const recipient=url.searchParams.get('recipient'),name=url.searchParams.get('name');
      if(!recipient||recipient===user.id||!eligible(user.id,recipient))return reply(403,{error:'Choose an accepted contact'});
      if(!name||name.length>180||/[\x00-\x1f\x7f/\\]/.test(name))return reply(400,{error:'Invalid filename'});
      const length=Number(req.headers['content-length']);
      if(!Number.isInteger(length)||length<1||length>maxBytes)return reply(413,{error:'Choose a file between 1 byte and 8 MiB'});
      const chunks=[];
      let size=0;
      for await(const chunk of req){
        size+=chunk.length;
        if(size>length)return reply(413,{error:'Upload exceeded declared size'});
        chunks.push(chunk);
      }
      if(size!==length||sessionUser(req)?.id!==user.id||!eligible(user.id,recipient))return reply(409,{error:'Transfer interrupted or contact changed'});
      const id=randomUUID();
      if(!db.addTransfer({id,sender:user.id,recipient,name,bytes:Buffer.concat(chunks,size)}))return reply(409,{error:'Inbox storage is full. Remove completed transfers.'});
      return reply(201,{id});
    }
    const match=/^\/api\/transfers\/([a-f0-9-]{36})(?:\/(download|received))?$/.exec(path);
    const row=match&&db.transferMeta(match[1],user.id);
    if(!row)return reply(404,{error:'Transfer unavailable'});
    if(req.method==='DELETE'&&!match[2]){
      db.removeTransfer(row.id,user.id);
      return reply(200,{ok:true});
    }
    if(row.recipient!==user.id||!eligible(row.sender,user.id))return reply(403,{error:'Transfer unavailable'});
    if(req.method==='POST'&&match[2]==='received'){
      db.acknowledgeTransfer(row.id,user.id);
      return reply(200,{ok:true});
    }
    if(req.method==='GET'&&match[2]==='download'){
      const bytes=db.transferBytes(row.id,user.id);
      if(!bytes)return reply(404,{error:'Transfer unavailable'});
      const filename=encodeURIComponent(row.name).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16));
      res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':bytes.length,
        'Content-Disposition':"attachment; filename*=UTF-8''"+filename,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'});
      res.end(bytes);
      return true;
    }
    return reply(405,{error:'Unsupported transfer action'});
  };
}

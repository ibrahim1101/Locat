import {WebSocketServer} from 'ws';
import {randomBytes,createHash} from 'node:crypto';
const types={mp4:'video/mp4',m4v:'video/mp4',webm:'video/webm',mov:'video/quicktime',mkv:'video/x-matroska',avi:'video/x-msvideo',mp3:'audio/mpeg',ogg:'audio/ogg',opus:'audio/ogg',flac:'audio/flac',wav:'audio/wav',m4a:'audio/mp4',aac:'audio/aac',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',gif:'image/gif',avif:'image/avif',bmp:'image/bmp'};
const block=512*1024;
export function deviceMedia(sessionUser,json,db){
 const sockets=new WebSocketServer({noServer:true,maxPayload:2097152,perMessageDeflate:false});
 const sources=new Map();
 let serial=0;
 function upgrade(req,socket,head,user){
  if(sockets.clients.size>=64||[...sources.values()].filter(s=>s.owner===user.id).length>=8)return socket.destroy();
  sockets.handleUpgrade(req,socket,head,ws=>{
   const id=randomBytes(16).toString('hex'),pending=new Map();
   const source={id,owner:user.id,ws,pending,files:new Map(),valid:()=>sessionUser(req)?.id===user.id&&ws.readyState===1};
   source.alive=true;
   ws.on('pong',()=>{source.alive=true;});
   sources.set(id,source);
   ws.on('error',()=>ws.terminate());
   ws.on('close',()=>{sources.delete(id);for(const job of pending.values())job.end(null);});
   ws.on('message',(data,binary)=>{
    try{
     if(!source.valid())return ws.terminate();
     if(binary){
      const job=pending.get(data.readUInt32BE(0));
      if(job)job.end(data.length===job.length+4?data.subarray(4):null);
      return;
     }
     if(source.ready)return ws.terminate();
     const {account,label,files,sourceKey}=JSON.parse(data);
     if(account!==user.id||typeof label!=='string'||!label.trim()||label.length>60||!Array.isArray(files)||!files.length||files.length>5000)return ws.terminate();
     source.label=label;
     source.key=typeof sourceKey==='string'&&/^[a-f0-9-]{36}$/.test(sourceKey)?sourceKey:null;
     const occurrences=new Map();
     for(const [index,f] of files.entries()){
      if(typeof f.name!=='string'||f.name.length>255||/[\\/\x00-\x1f]/.test(f.name)||!Number.isSafeInteger(f.size)||f.size<=0)return ws.terminate();
      const ext=f.name.split('.').pop().toLowerCase();
      if(!Object.hasOwn(types,ext))return ws.terminate();
      const identity=JSON.stringify([f.name,f.size]);
      const occurrence=occurrences.get(identity)??0;
      occurrences.set(identity,occurrence+1);
      const type=types[ext], key=source.key?createHash('sha256').update(JSON.stringify([user.id,source.key,identity,occurrence])).digest('hex').slice(0,32):randomBytes(16).toString('hex');
      source.files.set(key,{index,type,name:f.name,size:f.size,kind:type.startsWith('image')?'photo':type.split('/')[0],addedAt:Date.now()});
     }
     if(source.key&&db&&!db.saveDeviceCatalog(user.id,source.key,label,[...source.files].map(([key,f])=>({key,name:f.name,size:f.size,kind:f.kind}))))return ws.terminate();
     if(source.key)for(const other of sources.values())if(other!==source&&other.owner===source.owner&&other.key===source.key)other.ws.terminate();
     source.ready=true;ws.send(JSON.stringify({id}));
    }catch{ws.terminate();}
   });
  });
 }
 const timer=setInterval(()=>{
  for(const s of sources.values()){
   if(!s.valid()||!s.alive){s.ws.terminate();continue;}
   s.alive=false;
   s.ws.ping();
  }
 },10000);
 timer.unref();
 async function handle(req,res,url){
  const user=sessionUser(req);
  if(!user||user.mustChangePassword)return json(res,401,{error:'Sign in required'});
  if(req.method!=='GET'&&req.method!=='HEAD')return json(res,405,{error:'Read only'});
  const visible=[...sources.values()].filter(s=>s.owner===user.id&&s.ready&&s.valid());
  if(url.pathname==='/api/device-media')return json(res,200,{sources:(db?.deviceCatalog(user.id)??[]).map(row=>({id:row.source,name:row.label,lastSeen:row.updated,online:visible.some(s=>s.key===row.source),files:JSON.parse(row.files)})),items:visible.flatMap(s=>[...s.files].map(([key,f])=>({
   id:'server:'+key,source:'server',name:f.name,kind:f.kind,size:f.size,album:s.label,addedAt:f.addedAt,favorite:false,position:0,streamUrl:'/api/device-media/'+s.id+'/'+key
  })))});
  const [,,,id,key]=url.pathname.split('/');
  const s=visible.find(row=>row.id===id),f=s?.files.get(key);
  if(!f)return json(res,404,{error:'Source offline'});
  const range=req.headers.range,match=/^bytes=(\d*)-(\d*)$/.exec(range);
  let start=0,end=f.size-1;
  if(range){
   if(match?.[1]){start=Number(match[1]);if(match[2])end=Math.min(end,Number(match[2]));}
   else if(match?.[2])start=Math.max(0,f.size-Number(match[2]));
   else start=f.size;
   if(start>end){res.writeHead(416,{'Content-Range':'bytes */'+f.size});return res.end();}
  }
  if(s.pending.size>=12)return json(res,429,{error:'Source busy'});
  res.writeHead(range?206:200,{'Content-Type':f.type,'Content-Length':end-start+1,'Accept-Ranges':'bytes','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox",...(range?{'Content-Range':'bytes '+start+'-'+end+'/'+f.size}:{})});
  if(req.method==='HEAD')return res.end();
  while(start<=end&&!res.destroyed){
   if(!s.valid()||sessionUser(req)?.id!==user.id||s.pending.size>=12)return res.destroy();
   const length=Math.min(block,end-start+1),ticket=serial=(serial+1)>>>0;
   const bytes=await new Promise(resolve=>{
    const abort=()=>finish(null),timeout=setTimeout(abort,15000);
    function finish(value){clearTimeout(timeout);res.off('close',abort);s.pending.delete(ticket);resolve(value);}
    res.once('close',abort);s.pending.set(ticket,{length,end:finish});
    s.ws.send(JSON.stringify({ticket,index:f.index,start,length}));
   });
   if(!bytes||res.destroyed)return res.destroy();
   if(!res.write(bytes))await new Promise(resolve=>{
    function done(){res.off('close',done);res.off('drain',done);resolve();}
    res.once('drain',done);res.once('close',done);
   });
   start+=length;
  }
  res.end();
 }
 return {upgrade,handle,close(){clearInterval(timer);for(const ws of sockets.clients)ws.terminate();sockets.close();}};
}

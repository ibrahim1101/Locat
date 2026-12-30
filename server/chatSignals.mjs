// Volatile direct-chat metadata. No message text, typing contents or public presence directory.
export function createChatSignals(now=Date.now){
 const rooms=new Map();
 return (roomId,userId,peerId,input)=>{
  const {typing,delivered,read}=input??{};
  const valid=ids=>Array.isArray(ids)&&ids.length<=32&&ids.every(id=>typeof id==='string'&&/^\$[^\s/]{1,254}$/.test(id));
  if(typeof typing!=='boolean'||!valid(delivered)||!valid(read)||Object.keys(input).some(k=>!['roomId','typing','delivered','read'].includes(k)))
   throw Object.assign(Error('Invalid chat activity'),{status:400});
  const time=now(),room=rooms.get(roomId)??new Map();
  rooms.delete(roomId);
  rooms.set(roomId,room);
  if(rooms.size>1000)rooms.delete(rooms.keys().next().value);
  const own=room.get(userId)??{delivered:[],read:[]};
  const merge=(old,ids)=>[...new Set([...old,...ids])].slice(-200);
  room.set(userId,{time,typing,delivered:merge(own.delivered,[...delivered,...read]),read:merge(own.read,read)});
  const peer=room.get(peerId),age=peer?time-peer.time:Infinity;
  return {online:age<12000,typing:age<5500&&peer.typing,delivered:age<86400000?peer.delivered:[],read:age<86400000?peer.read:[]};
 };
}

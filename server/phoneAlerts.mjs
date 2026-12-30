// Only the signed-in local phone host may subscribe. Recheck the live session,
// device grant and contact relationship before emitting a content-free signal.
export function createPhoneAlerts(db,emit){
 let owner;
 const seen=new Set();
 return {
  register({userId,actor,sessionHash,muted,enabled}){
   owner=enabled?{userId,actor,sessionHash,muted:new Set(muted)}:undefined;
  },
  sent(sender,roomId,eventId){
   if(!owner||sender===owner.userId||typeof eventId!=='string'||!eventId.startsWith('$')||seen.has(eventId)||owner.muted.has(sender))return;
   const {userId,actor,sessionHash}=owner;
   const device=db.matrixBindings.current(userId,actor);
   if(!device||device.sessionHash!==sessionHash||device.expiresAt<=Date.now()||db.sessionUser(sessionHash,Date.now())?.id!==userId)return;
   if(!db.matrixConversations.inbox(userId).some(r=>r.peerId===sender&&r.roomId===roomId))return;
   seen.add(eventId);
   if(seen.size>512)seen.delete(seen.values().next().value);
   emit();
  }
 };
}

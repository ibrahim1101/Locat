import {roomArchive} from './roomArchive.ts';
import {applyAction,type ChatAction} from './chatActions.ts';
import type {MatrixOutbox,PendingMatrixSend} from './matrixOutbox';
import {MatrixEvent,EventStatus,MsgType,type MatrixClient} from 'matrix-js-sdk';
import type {VerificationPeer} from './matrixVerificationSession';
import {trackAuthorizedMatrixPeer} from './matrixTrackedPeer.mjs';
export type ConversationAttachment={expires?:number;mxc:string;keyB64:string;ivB64:string;name:string;mime:string;size:number};
export type ConversationMessage={removed?:boolean;editedAt?:number;reactions?:Record<string,string>;id:string;text?:string;attachment?:ConversationAttachment;senderName?:string;mine:boolean;createdAt:number;failed:boolean};
export type ConversationSnapshot={roomId?:string;groupName?:string;peer?:VerificationPeer;transport:string;busy:boolean;roomReady?:boolean;historyAvailable?:boolean;pendingSend?:PendingMatrixSend;error?:string;messages:ConversationMessage[]};
/** Account-owned controller. Plaintext is projected only from successfully decrypted SDK events. */
export function createMatrixConversationSession(client:MatrixClient,resolvePeer:(accountId:string)=>Promise<VerificationPeer>,bootstrap:(accountId:string)=>Promise<{roomId:string}>,enableSync:()=>Promise<void>,outbox?:MatrixOutbox,confirmed?:(peer:string,device:string,key?:string)=>boolean,mediaFetch:typeof fetch=fetch,archiveAccount?:string,archiveDevice?:string){
 let archive:ReturnType<typeof roomArchive>|undefined,archiveRoom:string|undefined;
 let retry:{roomId:string;text:string;transaction:string;createdAt:number;attempts:number;devices:string;event?:MatrixEvent}|null=null;
 let closing:Promise<void>|null=null;
 let closed=false,busy=false,version=0,historyPages=0,state:ConversationSnapshot={transport:'connecting',busy:false,messages:[]};
 const decrypting=new WeakSet<MatrixEvent>();
 const listeners=new Set<(state:ConversationSnapshot)=>void>(),pending=new Set<Promise<unknown>>();
 const publish=(patch:Partial<ConversationSnapshot>)=>{if(closed)return;state={...state,...patch};for(const listener of listeners)listener(state);};
 const requireCurrent=(epoch:number)=>{if(closed||version!==epoch)throw new Error('Conversation changed or messaging closed.');};
 const track=<T,>(operation:()=>Promise<T>)=>{const task=operation();pending.add(task);void task.finally(()=>pending.delete(task)).catch(()=>{});return task;};
 function project(){
  if(closed)return;const room=state.roomId?client.getRoom(state.roomId):null;
  const messages:ConversationMessage[]=[];
  if(archiveRoom!==state.roomId){
   archive?.close();archiveRoom=state.roomId;
   archive=archiveRoom&&archiveAccount&&archiveDevice&&typeof indexedDB!=='undefined'?roomArchive(archiveAccount,archiveDevice,archiveRoom):undefined;
  }
  const live=room?.getLiveTimeline().getEvents()??[];
  if(room?.getMyMembership()==='join')void archive?.save(live);
  for(const event of (room?.getMyMembership()==='join'&&archive?archive.merge(live):live.slice(-200))){
   if(event.getWireType()!=='m.room.encrypted'||!event.getId()?.startsWith('$'))continue;
   if(!state.groupName&&![client.getUserId(),state.peer?.matrixUserId].includes(event.getSender()))continue;
   if(event.isBeingDecrypted()||event.shouldAttemptDecryption()){if(!decrypting.has(event)){decrypting.add(event);void track(()=>event.isBeingDecrypted()?event.getDecryptionPromise()??Promise.resolve():client.decryptEventIfNeeded(event)).finally(()=>decrypting.delete(event)).catch(()=>{});}continue;}
   const content=event.getContent();if(event.isDecryptionFailure()){messages.push({id:event.getId()!,mine:event.getSender()===client.getUserId(),createdAt:event.getTs(),failed:true});continue;}
   if(event.getType()!=='m.room.message')continue;
   if(content['app.locat.action']){
    applyAction(messages,content['app.locat.action'] as ChatAction,event.getSender(),event.getTs());continue;
   }
   if(content.msgtype==='m.file'&&content.locatAttachment&&typeof content.locatAttachment==='object'){
    const att=content.locatAttachment as ConversationAttachment;
    if(typeof att.mxc==='string'&&typeof att.keyB64==='string'&&typeof att.ivB64==='string'&&typeof att.name==='string'&&typeof att.mime==='string'&&Number.isSafeInteger(att.size)&&att.size>0&&att.size<=9*1024*1024){
     messages.push({id:event.getId()!,text:`Encrypted file: ${att.name}`,attachment:att,senderName:event.getSender(),mine:event.getSender()===client.getUserId(),createdAt:event.getTs(),failed:false});
    }
    continue;
   }
   if(content.msgtype!=='m.text'||typeof content.body!=='string'||new TextEncoder().encode(content.body).length>16384)continue;
   messages.push({id:event.getId()!,text:content.body,senderName:event.getSender(),mine:event.getSender()===client.getUserId(),createdAt:event.getTs(),failed:false});
  }
  const unique=[...new Map(messages.map(message=>[message.id,message])).values()];
  const historyAvailable=!!room?.oldState.paginationToken&&historyPages<3&&(room?.getLiveTimeline().getEvents().length??200)<200;
  const transport=client.getSyncState()??'connecting',roomReady=room?.getMyMembership()==='join'&&(Boolean(state.groupName)||room?.getMember(state.peer?.matrixUserId??'')?.membership==='join')&&room?.currentState.getStateEvents('m.room.encryption','')?.getContent().algorithm==='m.megolm.v1.aes-sha2';if(JSON.stringify(unique)!==JSON.stringify(state.messages)||transport!==state.transport||roomReady!==state.roomReady||historyAvailable!==state.historyAvailable)publish({messages:unique,transport,roomReady,historyAvailable});
 }
 const timer=setInterval(project,300);
 async function refreshPending(){if(!outbox)return;let pending=await outbox.load();if(pending&&!pending.body){await outbox.complete(pending.transaction);if(retry?.transaction===pending.transaction)retry=null;pending=undefined;}publish({pendingSend:pending});}
 async function guard(epoch:number){
  const selected=state.peer,roomId=state.roomId;if(!selected||!roomId)throw new Error('Open a contact conversation first.');
  const peer=await resolvePeer(selected.accountId);requireCurrent(epoch);if(peer.matrixUserId!==selected.matrixUserId||!peer.devices.length)throw new Error('Contact or device authorization changed.');
  await trackAuthorizedMatrixPeer(client,peer.matrixUserId,true);requireCurrent(epoch);
  const crypto=client.getCrypto();if(!crypto)throw new Error('Messaging encryption is unavailable.');
  const devices=await crypto.getUserDeviceInfo([peer.matrixUserId],true);requireCurrent(epoch);
  for(const {deviceId} of peer.devices){
   if(!devices.get(peer.matrixUserId)?.has(deviceId))throw new Error('Verify every active contact device before sending.');
   const status=await crypto.getDeviceVerificationStatus(peer.matrixUserId,deviceId);requireCurrent(epoch);
   if(status?.isVerified()!==true || (confirmed&&!confirmed(peer.matrixUserId,deviceId,devices.get(peer.matrixUserId)?.get(deviceId)?.getFingerprint()))){
    throw new Error('Verify every active contact device before sending. Open Settings → Messaging device → Enable device verification.');
   }
  }
  const room=client.getRoom(roomId),encryption=room?.currentState.getStateEvents('m.room.encryption','')?.getContent();
  if(!room||encryption?.algorithm!=='m.megolm.v1.aes-sha2'||!await crypto.isEncryptionEnabledInRoom(roomId))throw new Error('This conversation has no confirmed encrypted room state.');requireCurrent(epoch);
  const members=room.getMembers().filter(member=>['join','invite'].includes(member.membership??''));
  if(room.getMyMembership()!=='join'||room.getMember(peer.matrixUserId)?.membership!=='join'||members.length!==2||members.some(member=>![client.getUserId(),peer.matrixUserId].includes(member.userId)))throw new Error('Wait for both contacts to join the private room.');
  // Recheck authorization after SDK/network waits. Every send gets a fresh outbound session.
  const latest=await resolvePeer(peer.accountId);requireCurrent(epoch);
  if(latest.matrixUserId!==peer.matrixUserId||JSON.stringify(latest.devices.map(d=>d.deviceId).sort())!==JSON.stringify(peer.devices.map(d=>d.deviceId).sort()))throw new Error('Contact devices changed. Verify the current devices before retrying.');
  return {roomId,crypto,devices:JSON.stringify(peer.devices.map(device=>device.deviceId).sort())};
 }
 return {
  serverQueue(room:string,change?:{cancel:string}|{text:string;due:number}){
   return track(async()=>{
    if(closed||room!==state.roomId||state.groupName||!state.peer)throw Error('Open a direct conversation first.');
    const epoch=version;
    const adding=change&&'text' in change;
    if(adding&&(busy||state.pendingSend||retry))throw Error('Resolve the current send first.');
    if(adding){busy=true;publish({busy:true});}
    try{
     let input:object={op:'list',room};
     if(change&&'cancel' in change)input={op:'cancel',id:change.cancel,room};
     if(change&&'text' in change){
      if(!change.text.trim()||new TextEncoder().encode(change.text).length>16384)throw Error('Choose text up to 16 KiB.');
      const {crypto,devices}=await guard(epoch);
      const target=client.getRoom(room);
      if(!target||!('encryptEvent' in crypto)||typeof crypto.encryptEvent!=='function')throw Error('Pre-encryption unavailable on this device.');
      await crypto.forceDiscardSession(room);requireCurrent(epoch);
      const event=new MatrixEvent({type:'m.room.message',room_id:room,sender:client.getUserId()!,content:{msgtype:MsgType.Text,body:change.text}});
      await crypto.encryptEvent(event,target);
      requireCurrent(epoch);
      if(event.getWireType()!=='m.room.encrypted'||(await guard(epoch)).devices!==devices)throw Error('Verify the current contact devices again.');
      const {algorithm,ciphertext,session_id,sender_key,device_id}=event.getWireContent();
      if(!ciphertext||!session_id||!sender_key||!device_id)throw Error('No encrypted envelope available.');
      input={op:'add',room,due:change.due,wire:{algorithm,ciphertext,session_id,sender_key,device_id}};
     }
     requireCurrent(epoch);
     const response=await mediaFetch('/_matrix/locat/schedule',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)});
     const value=await response.json();requireCurrent(epoch);
     if(!response.ok||!Array.isArray(value.rows))throw Error(value.error||'Scheduling unavailable.');
     return value.rows as {id:string;due:number}[];
    }finally{if(adding){busy=false;publish({busy:false});}}
   });
  },
  subscribe(listener:(state:ConversationSnapshot)=>void){listeners.add(listener);listener(state);return()=>{listeners.delete(listener);};},
  openGroup(roomId:string,groupName:string){return track(async()=>{if(closed||busy)throw new Error('Wait for the current messaging operation.');busy=true;historyPages=0;const epoch=++version;publish({busy:true,error:undefined,messages:[],roomId,groupName,peer:undefined,historyAvailable:false});try{await client.joinRoom(roomId);requireCurrent(epoch);await enableSync();requireCurrent(epoch);project();}catch(reason){if(!closed&&version===epoch)publish({error:reason instanceof Error?reason.message:'Group setup failed.',roomId:undefined,groupName:undefined,messages:[],roomReady:false,historyAvailable:false});throw reason;}finally{busy=false;if(!closed&&version===epoch)publish({busy:false});}});},
  sendGroupText(roomId:string,text:string){return track(async()=>{if(closed||busy)throw new Error('Wait for the current messaging operation.');if(!text.trim()||new TextEncoder().encode(text).length>16384)throw new Error('Enter a message of at most 16 KiB.');busy=true;const epoch=version;publish({busy:true,error:undefined});try{if(!['PREPARED','SYNCING'].includes(client.getSyncState()??''))throw new Error('Messaging is reconnecting.');const res=await client.sendTextMessage(roomId,text,'locat_'+globalThis.crypto.randomUUID());requireCurrent(epoch);project();return {eventId:res.event_id};}catch(reason){if(!closed&&version===epoch)publish({error:reason instanceof Error?reason.message:'Group send failed.'});throw reason;}finally{busy=false;if(!closed&&version===epoch)publish({busy:false});}});},
  open(accountId:string){return track(async()=>{if(closed||busy)throw new Error('Wait for the current messaging operation.');busy=true;historyPages=0;const epoch=++version;publish({busy:true,error:undefined,messages:[],roomId:undefined,groupName:undefined,peer:undefined,historyAvailable:false});try{await refreshPending();requireCurrent(epoch);const peer=await resolvePeer(accountId);requireCurrent(epoch);const {roomId}=await bootstrap(accountId);requireCurrent(epoch);await client.joinRoom(roomId);requireCurrent(epoch);publish({peer,roomId});await enableSync();requireCurrent(epoch);await refreshPending();requireCurrent(epoch);project();}catch(reason){if(!closed&&version===epoch)publish({error:reason instanceof Error?reason.message:'Conversation setup failed.',roomId:undefined,peer:undefined,messages:[],roomReady:false,historyAvailable:false});throw reason;}finally{busy=false;if(!closed&&version===epoch)publish({busy:false});}});},
  loadOlder(){return track(async()=>{if(closed||busy)throw new Error('Wait for the current messaging operation.');busy=true;const epoch=version;publish({busy:true,error:undefined});try{
   if(!['PREPARED','SYNCING'].includes(client.getSyncState()??''))throw new Error('Messaging is reconnecting. History was not requested.');
   const {roomId}=await guard(epoch),room=client.getRoom(roomId)!;
   const remaining=200-room.getLiveTimeline().getEvents().length;
   if(historyPages>=3||remaining<=0||!room.oldState.paginationToken)return;
   await client.scrollback(room,Math.min(50,remaining));requireCurrent(epoch);historyPages++;project();
  }catch(reason){if(!closed&&version===epoch)publish({error:reason instanceof Error?reason.message:'Older encrypted history could not be loaded.'});throw reason;}finally{busy=false;if(!closed&&version===epoch)publish({busy:false});}});},
  queueIds(roomId:string,peerId:string){return outbox?.queueIds(roomId,peerId)??Promise.resolve([]);},
  scheduled(roomId:string,peerId:string){return outbox?.scheduled(roomId,peerId)??Promise.resolve([]);},
  enqueue(text:string,peerId:string,roomId:string,due=Date.now()){
   if(closed||!outbox||!state.peer||state.peer.accountId!==peerId||state.roomId!==roomId)throw Error('Open the original chat.');
   return track(()=>outbox.enqueue({roomId,peerId,devices:JSON.stringify(state.peer!.devices.map(d=>d.deviceId).sort()),transaction:'locat_'+globalThis.crypto.randomUUID(),createdAt:due},text));
  },
  discardQueued(id:string){if(!outbox||closed||busy)throw Error('Wait for the current operation.');return track(()=>outbox.discard(id));},
  send(text:string,action?:ChatAction,queued?:{id:string;peerId:string;roomId:string}){return track(async()=>{if(closed||busy)throw new Error('Wait for the current messaging operation.');if(!queued&&(!text.trim()||new TextEncoder().encode(text).length>16384))throw new Error('Enter a message of at most 16 KiB.');busy=true;const epoch=version;publish({busy:true,error:undefined});try{if(!['PREPARED','SYNCING'].includes(client.getSyncState()??''))throw new Error('Messaging is reconnecting. Your draft was not sent.');const {roomId,crypto,devices}=await guard(epoch);
   if(queued){
    if(!outbox||action||queued.roomId!==roomId||state.peer?.accountId!==queued.peerId)throw Error('Offline conversation changed.');
    const draft=await outbox.unseal(roomId,queued.peerId,queued.id);requireCurrent(epoch);
    if(draft.devices!==devices)throw Error('Device list changed. Review queued messages.');
    text=draft.text;
   }
   if(action){
    const target=state.messages.find(m=>m.id===action.target);
    if(!target||target.failed||target.removed||(action.kind!=='reaction'&&!target.mine))throw Error('Message action unavailable.');
    if(action.kind==='edit'&&(!action.value.trim()||new TextEncoder().encode(action.value).length>16384))throw Error('Edit must fit in 16 KiB.');
   }
   if(retry&&((queued&&queued.id!==retry.transaction)||action||retry.roomId!==roomId||retry.text!==text||retry.devices!==devices))throw new Error('An uncertain send is pending. Keep the same draft and devices, or stop messaging and inspect history before sending anything else.');
   // Synapse transaction mappings are finite-lived; an old transaction is not a permanent deduplication guarantee.
   if(retry&&(Date.now()<retry.createdAt||Date.now()-retry.createdAt>300000))throw new Error('The five-minute retry window expired. Stop messaging and inspect history before another send.');
   if(retry&&retry.attempts>=3)throw new Error('The three-attempt retry limit was reached. Stop messaging and inspect history before another send.');
   if(outbox&&state.pendingSend)throw new Error('Review the pending encrypted send before composing another message.');
   if(!retry){await crypto.forceDiscardSession(roomId);requireCurrent(epoch);const checked=await guard(epoch);if(checked.devices!==devices)throw new Error('Contact devices changed while rotating encryption.');const fresh={roomId,text,devices,transaction:queued?.id??('locat_'+globalThis.crypto.randomUUID()),createdAt:Date.now(),attempts:0};if(outbox){await outbox.prepare({peerId:state.peer!.accountId,roomId,transaction:fresh.transaction,devices,createdAt:fresh.createdAt});requireCurrent(epoch);}retry=fresh;}
   const pendingSend=retry;pendingSend.attempts++;let result;
   try{if(pendingSend.attempts>1){if(!pendingSend.event)throw new Error('The original SDK event is unavailable; automatic replay is blocked.');result=pendingSend.event.getId()?.startsWith('$')?{event_id:pendingSend.event.getId()!}:await client.resendEvent(pendingSend.event,client.getRoom(roomId)!);}else if(action){
     const payload={msgtype:MsgType.Text as const,body:text,'app.locat.action':action};
     result=await client.sendMessage(roomId,payload,pendingSend.transaction);
    }else result=await client.sendTextMessage(roomId,text,pendingSend.transaction);}
   catch(reason){const room=client.getRoom(roomId);const pendingEvents:MatrixEvent[]=[];try{pendingEvents.push(...(room?.getPendingEvents()??[]));}catch{/* Chronological rooms keep pending events on their timeline. */}pendingEvents.push(...(room?.getLiveTimeline().getEvents()??[]));pendingSend.event=pendingEvents.find(event=>event.getTxnId()===pendingSend.transaction);if(pendingSend.event?.getId()?.startsWith('$'))result={event_id:pendingSend.event.getId()!};else throw reason;}
   if(outbox)await outbox.complete(pendingSend.transaction);requireCurrent(epoch);retry=null;publish({pendingSend:undefined});project();return {eventId:result.event_id};}catch(reason){if(outbox&&!closed){try{await refreshPending();}catch{/* Preserve the original failure; storage failures still prevent sends. */}}if(!closed&&version===epoch)publish({error:'Send was not confirmed. Check the conversation before retrying; a server-accepted message may still arrive. '+(reason instanceof Error?reason.message:'Encryption failed.')});throw reason;}finally{busy=false;if(!closed&&version===epoch)publish({busy:false});}});},
  recoverPending(){return track(async()=>{if(!outbox||closed||busy)throw new Error('Wait for the current messaging operation.');busy=true;const epoch=version;publish({busy:true,error:undefined});try{
   if(!['PREPARED','SYNCING'].includes(client.getSyncState()??''))throw new Error('Wait for messaging to reconnect.');
   const pending=await outbox.load();requireCurrent(epoch);if(!pending?.body||pending.peerId!==state.peer?.accountId||pending.roomId!==state.roomId)throw new Error('Open the original pending conversation.');
   const checked=await guard(epoch);if(checked.devices!==pending.devices)throw new Error('Contact devices changed. Pending ciphertext was not resent.');
   const room=client.getRoom(pending.roomId)!,wire=JSON.parse(pending.body) as Record<string,string>;
   const acknowledged=(event:MatrixEvent)=>event.getId()?.startsWith('$')&&event.getSender()===client.getUserId()&&event.getRoomId()===pending.roomId&&event.getWireType()==='m.room.encrypted'&&(event.getTxnId()===pending.transaction||event.getUnsigned().transaction_id===pending.transaction)&&Object.keys(event.getWireContent()).length===Object.keys(wire).length&&Object.keys(wire).every(key=>event.getWireContent()[key]===wire[key]);
   let event=room.getEventForTxnId(pending.transaction);const known=[...(event?[event]:[]),...room.getLiveTimeline().getEvents().slice(-200)].find(acknowledged);
   let eventId=known?.getId();if(!eventId){outbox.check(pending);

    if(event&&(event.getWireType()!=='m.room.encrypted'||event.getTxnId()!==pending.transaction||Object.keys(event.getWireContent()).length!==Object.keys(wire).length||!Object.keys(wire).every(k=>wire[k]===event!.getWireContent()[k])))throw Error('Pending encrypted event changed.');
    if(!event){event=new MatrixEvent({event_id:'~'+pending.transaction,room_id:pending.roomId,sender:client.getUserId()!,type:'m.room.encrypted',content:JSON.parse(pending.body),origin_server_ts:pending.createdAt});event.setTxnId(pending.transaction);event.setStatus(EventStatus.NOT_SENT);room.addPendingEvent(event,pending.transaction);}
    const result=await client.resendEvent(event,room);eventId=result.event_id;
   }
   if(!eventId?.startsWith('$'))throw new Error('The encrypted retry was not acknowledged.');await outbox.complete(pending.transaction);requireCurrent(epoch);retry=null;publish({pendingSend:undefined});project();return {eventId};
  }catch(reason){if(!closed){await refreshPending().catch(()=>{});publish({error:reason instanceof Error?reason.message:'Encrypted retry failed.'});}throw reason;}finally{busy=false;if(!closed&&version===epoch)publish({busy:false});}});},
  forgetPending(){return track(async()=>{if(!outbox||closed||busy)throw new Error('Wait for the current messaging operation.');busy=true;const epoch=version;try{const pending=await outbox.load();requireCurrent(epoch);if(!pending)throw new Error('No pending encrypted retry remains.');await outbox.complete(pending.transaction);requireCurrent(epoch);retry=null;publish({pendingSend:undefined,error:undefined});}finally{busy=false;if(!closed&&version===epoch)publish({busy:false});}});},
  sendAttachment(file:File,ttl=0){return track(async()=>{if(closed||busy)throw new Error('Wait for the current messaging operation.');if(file.size<=0||file.size>9*1024*1024)throw new Error('Choose a file up to 9 MiB.');busy=true;const epoch=version;publish({busy:true,error:undefined});try{if(!['PREPARED','SYNCING'].includes(client.getSyncState()??''))throw new Error('Messaging is reconnecting.');if(state.pendingSend||retry)throw Error('Review the pending send first.');const {roomId,crypto,devices}=await guard(epoch);const rawKey=globalThis.crypto.getRandomValues(new Uint8Array(32));const iv=globalThis.crypto.getRandomValues(new Uint8Array(12));const aesKey=await globalThis.crypto.subtle.importKey('raw',rawKey,{name:'AES-GCM'},false,['encrypt']);const plain=await file.arrayBuffer();const cipher=await globalThis.crypto.subtle.encrypt({name:'AES-GCM',iv},aesKey,plain);const up=await mediaFetch('/_matrix/media/v3/upload',{method:'POST',headers:{'Content-Type':'application/octet-stream',...(ttl?{'X-Locat-Ttl':String(ttl)}:{})},body:cipher});if(!up.ok)throw Error('Encrypted upload failed.');const {content_uri:mxc,expires}=await up.json();if(ttl&&!Number.isSafeInteger(expires))throw Error('Expiry unsupported. Message not sent.');requireCurrent(epoch);if(!mxc||!mxc.startsWith('mxc://'))throw new Error('Encrypted media upload failed.');const toB64=(arr:Uint8Array)=>btoa(String.fromCharCode(...arr));await crypto.forceDiscardSession(roomId);requireCurrent(epoch);const payload={msgtype:'m.file',body:file.name,locatAttachment:{mxc,...(ttl?{expires}:{}),keyB64:toB64(rawKey),ivB64:toB64(iv),name:file.name,mime:file.type||'application/octet-stream',size:file.size}};if((await guard(epoch)).devices!==devices)throw Error('Contact devices changed during upload.');requireCurrent(epoch);
   const txn='locat_'+globalThis.crypto.randomUUID();
   if(outbox)await outbox.prepare({peerId:state.peer!.accountId,roomId,transaction:txn,devices,createdAt:Date.now()});
   requireCurrent(epoch);const res=await (client as unknown as {sendMessage(roomId:string,content:object,txnId?:string):Promise<{event_id:string}>}).sendMessage(roomId,payload,txn);if(outbox)await outbox.complete(txn);requireCurrent(epoch);project();return {eventId:res.event_id};}catch(reason){if(outbox&&!closed)await refreshPending().catch(()=>{});if(!closed&&version===epoch)publish({error:reason instanceof Error?reason.message:'Attachment send failed.'});throw reason;}finally{busy=false;if(!closed&&version===epoch)publish({busy:false});}});},
  async decryptAttachmentUrl(att:ConversationAttachment){const m=/^mxc:\/\/([^/]+)\/([a-f0-9]+)$/.exec(att.mxc);if(!m)throw new Error('Invalid encrypted attachment');const httpUrl=`/_matrix/media/v3/download/${encodeURIComponent(m[1])}/${encodeURIComponent(m[2])}`;const resp=await mediaFetch(httpUrl,{credentials:'same-origin'});if(!resp.ok)throw new Error('Attachment download failed');const cipher=await resp.arrayBuffer();const fromB64=(s:string)=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));const aesKey=await globalThis.crypto.subtle.importKey('raw',fromB64(att.keyB64),{name:'AES-GCM'},false,['decrypt']);const plain=await globalThis.crypto.subtle.decrypt({name:'AES-GCM',iv:fromB64(att.ivB64)},aesKey,cipher);return URL.createObjectURL(new Blob([plain],{type:att.mime||'application/octet-stream'}));},
  async downloadAttachment(att:ConversationAttachment){const url=await this.decryptAttachmentUrl(att);const a=document.createElement('a');a.href=url;a.download=att.name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);},
  close(){if(closing)return closing;closed=true;version++;clearInterval(timer);archive?.close();retry=null;listeners.clear();return closing=Promise.allSettled([...pending]).then(()=>{});},
 };
}
export type MatrixConversationSession=ReturnType<typeof createMatrixConversationSession>;

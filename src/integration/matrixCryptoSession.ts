import {countMatches} from './sessionSearch';
import {chatPrefs} from './chatPreferences';
import {contactTrust} from './matrixTrust';
import {createMatrixIdentityRecovery} from './matrixIdentityRecovery';
import {createMatrixOutbox,type MatrixOutbox} from './matrixOutbox';
import {createMatrixConversationSession,type MatrixConversationSession} from './matrixConversationSession';
import {createMatrixVerificationSession,type MatrixVerificationSession} from './matrixVerificationSession';
import {encryptHistoryExport,decryptHistoryFile} from './matrixHistory';
import {BrowserLinkClient} from './linkClient';
import {createClient,ClientEvent,type MatrixClient} from 'matrix-js-sdk';

export type MatrixPublicKeys={ed25519:string;curve25519:string};
export type MatrixSessionBinding={accountId:string;userId:string;deviceId:string;accessToken:string;resume?:boolean;expectedPublicKeys?:MatrixPublicKeys};
/** Account-owned persistent crypto lifecycle; peer verification starts only by explicit action. */
export async function openMatrixCryptoSession(binding:MatrixSessionBinding,signal?:AbortSignal){
 if(!window.isSecureContext||!navigator.locks||!window.indexedDB)throw new Error('Persistent messaging keys require a secure context, IndexedDB and exclusive browser locks.');
 if(!/^[a-f0-9]{32}$/.test(binding.accountId)||!/^@[^\s:]{1,255}:[^\s]{1,255}$/.test(binding.userId)||!binding.deviceId||binding.deviceId.length>255||!binding.accessToken||binding.accessToken.length>8192)throw new Error('Invalid authorized messaging session binding.');
 if(signal?.aborted)throw new Error('Messaging initialization cancelled.');
 // Matrix tokens are supplied by authorized account mapping; never reuse a Locat password/cookie.
 const scope=JSON.stringify([window.location.origin,binding.accountId,binding.userId,binding.deviceId]);
 const identityRecovery=createMatrixIdentityRecovery();
 const link=new BrowserLinkClient(binding.accountId);
 const lifecycle=new AbortController();
 let outbox:MatrixOutbox|null=null;
 let client:MatrixClient|null=null,closed=false,release:()=>void=()=>{};
 let verification:MatrixVerificationSession|null=null,bound=false;
 let historyBusy=false,conversationMode=false,conversationGeneration=0,conversationSyncedGeneration=0,lastSyncError='';let conversations:MatrixConversationSession|null=null;const syncRequests=new Set<AbortController>();
 // Rebuild the authorized recent room window after a real network transition; keep SDK keys and identity.
 const recoverSync=()=>{if(closed||!conversationMode)return;conversationGeneration++;for(const control of syncRequests)control.abort();};
 window.addEventListener('online',recoverSync);
 async function enableConversationSync(active:MatrixClient){
  if(!conversationMode)await verification?.close();if(closed)throw new Error('Messaging device closed');conversationMode=true;recoverSync();const generation=conversationGeneration;
  let stopWaiting=()=>{};
  const ready=new Promise<void>((resolve,reject)=>{
   const sync=(value:string,_prev:unknown,data?:{error?:unknown})=>{
    if(value==='ERROR'){if(data?.error)lastSyncError=data.error instanceof Error?data.error.message:String(data.error);setTimeout(()=>{if(!closed&&active.getSyncState()==='ERROR')active.retryImmediately?.();},1200);}
    if(conversationSyncedGeneration>=generation&&conversationSyncedGeneration===conversationGeneration&&['PREPARED','SYNCING'].includes(value))resolve();
   };
   const cancelled=()=>reject(new Error('Messaging device closed'));
   const timer=setTimeout(()=>reject(new Error(lastSyncError?`Room synchronization failed: ${lastSyncError}`:'Room synchronization was not confirmed. Retry conversation setup after reconnecting.')),30000);
   active.on(ClientEvent.Sync,sync);lifecycle.signal.addEventListener('abort',cancelled,{once:true});
   stopWaiting=()=>{clearTimeout(timer);active.off(ClientEvent.Sync,sync);lifecycle.signal.removeEventListener('abort',cancelled);};
  });void ready.catch(()=>{});
  try{if(!active.getSyncState())await active.startClient({initialSyncLimit:50,disablePresence:true,lazyLoadMembers:false,resolveInvitesToProfiles:false});else setTimeout(()=>{if(!closed)active.retryImmediately?.();},0);await ready;}finally{stopWaiting();}
 }
 async function history<T>(operation:()=>Promise<T>){if(closed)throw new Error('Messaging device closed');if(historyBusy)throw new Error('Another history-key operation is running.');historyBusy=true;try{return await operation();}finally{historyBusy=false;}}
 const pendingCrypto=new Set<Promise<unknown>>();
 async function runCrypto<T>(operation:()=>Promise<T>){if(closed)throw new Error('Messaging device closed');const task=Promise.resolve().then(()=>{if(closed)throw new Error('Messaging device closed');return operation();});pendingCrypto.add(task);try{return await task;}finally{pendingCrypto.delete(task);}}
 const held=new Promise<void>(resolve=>{release=resolve;});
 type Result={accountId:string;userId:string;deviceId:string;publicKeys:{ed25519:string;curve25519:string};readonly closed:boolean;bind():Promise<void>;revoke():Promise<void>;exportHistory(passphrase:string):Promise<string>;importHistory(encrypted:string,passphrase:string):Promise<number>;recoverIdentity(mode:'prepare'|'restore',key:string):Promise<void>;startInbox(force?:boolean):Promise<void>;syncStatus():string;phoneAlerts(enabled:boolean):Promise<void>;chatActivity(input:{roomId:string;typing:boolean;read:string[];delivered:string[]}):Promise<{typing:boolean;online:boolean;read:string[];delivered:string[]}>;
 countMatches?(roomId:string,q:string,since:number):number;activity(roomId:string,incoming?:boolean):number;listInbox():Promise<{direct:{peerId:string;roomId:string}[];groups:{roomId:string;name:string;memberCount:number}[]}>;listGroups():Promise<{roomId:string;name:string;memberCount:number}[]>;createGroup(name:string,memberIds:string[]):Promise<{roomId:string;name:string}>;verification():MatrixVerificationSession;conversations():MatrixConversationSession;close():Promise<void>};
 let ready:(result:Result)=>void=()=>{},failed:(error:unknown)=>void=()=>{};
 const initialized=new Promise<Result>((resolve,reject)=>{ready=resolve;failed=reject;});
 const cancel=()=>{closed=true;window.removeEventListener('online',recoverSync);lifecycle.abort();release();};signal?.addEventListener('abort',cancel,{once:true});
 const task=navigator.locks.request('locat-ui3-matrix:'+scope,{ifAvailable:true},async lock=>{
  if(!lock)throw new Error('This messaging device is already open in another tab.');
  try{
   if(closed)throw new Error('Messaging initialization cancelled.');
   const quiet={trace(){},debug(){},info(){},warn(){},error(){},getChild(){return this;}};
   const fetchFn:typeof fetch=async(input,init)=>{
    const target=new URL(input instanceof Request?input.url:String(input),window.location.origin);
    if(target.origin!==window.location.origin||!target.pathname.startsWith('/_matrix/'))throw new Error('Matrix transport must stay on the protected same-origin gateway.');
    if(closed)throw new Error('Messaging device closed');const proof=await link.connect();if(closed)throw new Error('Messaging device closed');
    const headers=new Headers(init?.headers??(input instanceof Request?input.headers:undefined));headers.set('X-Locat-Device-Proof',proof.token);headers.set('Authorization','Bearer '+binding.accessToken);
    const callerSignal=init?.signal??(input instanceof Request?input.signal:undefined);
    const isSync=target.pathname==='/_matrix/client/v3/sync',control=new AbortController();
    // A room added after an earlier filtered sync needs its state even if no state changed since.
    const generation=conversationGeneration,initial=conversationMode&&conversationSyncedGeneration<generation&&isSync;
    if(conversationMode&&isSync){target.searchParams.set('locat_conversations','1');if(initial){target.searchParams.delete('since');target.searchParams.set('full_state','true');}}
    if(isSync)syncRequests.add(control);
    try{const method=(init?.method??(input instanceof Request?input.method:'GET')).toUpperCase(),send=/^\/_matrix\/client\/v3\/rooms\/([^/]+)\/send\/m\.room\.encrypted\/([^/]+)$/.exec(target.pathname);if(method==='PUT'&&send){if(!/^locat_[a-f0-9-]{36}$/.test(send[2])||!outbox||typeof init?.body!=='string')throw new Error('Encrypted retry storage is unavailable.');await outbox.beforeSend(decodeURIComponent(send[1]),send[2],init.body);if(closed)throw new Error('Messaging device closed');}const signal=AbortSignal.any([lifecycle.signal,control.signal,...(callerSignal?[callerSignal]:[])]),request=()=>fetch(input instanceof Request?new Request(target.href,input):target.href,{...init,headers,signal,credentials:'same-origin',cache:'no-store'});let response=await request();if(response.status===403&&method==='GET'&&!signal.aborted){const renewed=await link.renewRejectedProof(proof.token);signal.throwIfAborted();headers.set('X-Locat-Device-Proof',renewed.token);response=await request();}if(response.ok&&initial&&!control.signal.aborted&&generation===conversationGeneration)conversationSyncedGeneration=generation;return response;}finally{syncRequests.delete(control);}
   };
   client=createClient({fetchFn,cryptoCallbacks:{getSecretStorageKey:identityRecovery.getSecretStorageKey},baseUrl:window.location.origin,userId:binding.userId,deviceId:binding.deviceId,accessToken:binding.accessToken,verificationMethods:['m.sas.v1'],logger:quiet});
   await client.initRustCrypto({useIndexedDB:true,cryptoDatabasePrefix:'locat-ui3-matrix:'+scope});
   if(closed)throw new Error('Messaging initialization cancelled.');
   const crypto=client.getCrypto();if(!crypto)throw new Error('Reviewed messaging encryption is unavailable.');
   crypto.globalBlacklistUnverifiedDevices=true;
   const publicKeys=await crypto.getOwnDeviceKeys();if(closed)throw new Error('Messaging initialization cancelled.');
   if(binding.expectedPublicKeys&&(publicKeys.ed25519!==binding.expectedPublicKeys.ed25519||publicKeys.curve25519!==binding.expectedPublicKeys.curve25519))throw new Error('Stored messaging keys do not match this device binding. Recovery is required; existing keys were not replaced.');
   outbox=createMatrixOutbox(scope,binding.deviceId,publicKeys.curve25519);
   const trust=contactTrust(scope,publicKeys.ed25519);
   ready({accountId:binding.accountId,userId:binding.userId,deviceId:binding.deviceId,publicKeys,get closed(){return closed;},async bind(){if(closed)throw new Error('Messaging device closed');await link.request(binding.resume?'matrix/resume-bind':'matrix/bind',{userId:binding.userId,deviceId:binding.deviceId,accessToken:binding.accessToken,publicKeys});if(closed)throw new Error('Messaging device closed');bound=true;},async startInbox(force=false){
    if(closed||!bound||!client)throw new Error('Enable messaging first.');
    if(force||!conversationMode||!client.getSyncState())await enableConversationSync(client);
    else if(client.getSyncState()==='ERROR')client.retryImmediately();
   },
   async phoneAlerts(enabled){
    if(!bound||closed||window.location.origin!=='http://127.0.0.1:18790')return;
    const muted=Object.entries(chatPrefs(binding.accountId)).filter(([,v])=>v.muted).map(([id])=>id);
    await link.request('matrix/phone-alerts',{enabled,muted});
   },
   syncStatus(){return client?.getSyncState()??'connecting';},
   async chatActivity(input){
    if(closed||!bound)throw Error('Messaging inactive');
    return link.request('matrix/activity',input);
   },
   countMatches(roomId,q,since){
    const room=client?.getRoom(roomId);
    if(closed||!bound||room?.getMyMembership()!=='join')return 0;
    return countMatches(room.getLiveTimeline().getEvents(),q,since);
   },
   activity(roomId,incoming=false){
    const room=client?.getRoom(roomId);
    if(closed||room?.getMyMembership()!=='join')return 0;
    const events=room.getLiveTimeline().getEvents();
    for(let i=events.length-1;i>=0;i--){
     const event=events[i];
     if(incoming&&event.getSender()===binding.userId)continue;
     if(event.getWireType()==="m.room.encrypted"&&event.getId()?.startsWith("$"))return event.getTs();
    }
    return 0;
   },
   async listInbox(){
    if(closed||!bound)throw new Error('Enable messaging first.');
    const result=await link.request('matrix/groups') as Awaited<ReturnType<Result['listInbox']>>;
    return {direct:result.direct??[],groups:result.groups??[]};
   },
   async listGroups(){if(closed||!bound)return [];const res=await link.request('matrix/groups') as {groups?:{roomId:string;name:string;memberCount:number}[]};return res?.groups??[];},async createGroup(name:string,memberIds:string[]){if(closed||!bound)throw new Error('Enable messaging first.');return await link.request('matrix/group',{name,memberIds,accessToken:binding.accessToken}) as {roomId:string;name:string};},verification(){if(closed||!bound||!client)throw new Error('Bind this device before enabling verification.');if(!verification||verification.closed)verification=createMatrixVerificationSession(client,query=>link.request('matrix/peer?'+new URLSearchParams(query)),trust.record,!!client.getSyncState());return verification;},conversations(){if(closed||!bound||!client)throw new Error('Bind this device before opening conversations.');const active=client;return conversations??=createMatrixConversationSession(active,accountId=>link.request('matrix/peer?'+new URLSearchParams({accountId})),accountId=>link.request('matrix/conversation',{accountId,accessToken:binding.accessToken}),()=>enableConversationSync(active),outbox!,trust.matches,fetchFn,binding.accountId,binding.deviceId);},async exportHistory(passphrase){return history(async()=>{if(closed)throw new Error('Messaging device closed');const keys=await runCrypto(()=>crypto.exportRoomKeysAsJson());if(closed)throw new Error('Messaging device closed');if(keys==='[]')throw new Error('There are no room history keys to export yet.');return encryptHistoryExport(keys,passphrase,lifecycle.signal);});},async importHistory(encrypted,passphrase){return history(async()=>{if(closed)throw new Error('Messaging device closed');const value=await decryptHistoryFile(encrypted,passphrase,lifecycle.signal);if(closed)throw new Error('History import cancelled');await runCrypto(()=>crypto.importRoomKeysAsJson(value.json));if(closed)throw new Error('History import completed locally while the device was closing; reopen setup to check its state.');return value.entries;});},async recoverIdentity(mode,key){return history(()=>runCrypto(()=>{if(!bound||!client)throw Error('Bind this device before recovering messaging identity.');return identityRecovery.run(client,crypto,binding.userId,binding.deviceId,mode,key,lifecycle.signal);}));},async revoke(){if(closed)throw new Error('Messaging device closed');await link.request('matrix/logout',{accessToken:binding.accessToken});},async close(){cancel();await task;}});
   await held;
  }finally{await verification?.close();await conversations?.close();closed=true;await Promise.allSettled([...pendingCrypto]);client?.stopClient();window.removeEventListener('online',recoverSync);link.close();signal?.removeEventListener('abort',cancel);}
 });
 void task.catch(error=>{closed=true;window.removeEventListener('online',recoverSync);lifecycle.abort();link.close();signal?.removeEventListener('abort',cancel);failed(error);});
 return initialized;
}

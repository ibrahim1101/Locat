import {ClientEvent,type MatrixClient} from 'matrix-js-sdk';
import type {CryptoApi} from 'matrix-js-sdk/lib/crypto-api/index.js';
import {decodeRecoveryKey,encodeRecoveryKey} from 'matrix-js-sdk/lib/crypto-api/recovery-key.js';

const crossSigningSecrets=['m.cross_signing.master','m.cross_signing.self_signing','m.cross_signing.user_signing'] as const;
export function generateMatrixRecoveryKey(){
  const bytes=globalThis.crypto.getRandomValues(new Uint8Array(32));
  try{
    const key=encodeRecoveryKey(bytes);
    if(!key)throw Error('Could not create a messaging recovery key.');
    return key;
  }finally{bytes.fill(0);}
}

async function prepareMessagingSync(client:MatrixClient,signal:AbortSignal){
  signal.throwIfAborted();
  if(client.isInitialSyncComplete())return;
  let clear=()=>{};
  const ready=new Promise<void>((resolve,reject)=>{
    const synced=()=>{if(client.isInitialSyncComplete())resolve();};
    const abort=()=>reject(new Error('Messaging recovery cancelled.'));
    const timer=setTimeout(()=>reject(new Error('Matrix did not complete initial synchronization. Reconnect and retry recovery.')),30000);
    client.on(ClientEvent.Sync,synced);
    signal.addEventListener('abort',abort,{once:true});
    clear=()=>{clearTimeout(timer);client.off(ClientEvent.Sync,synced);signal.removeEventListener('abort',abort);};
    synced();
  });
  void ready.catch(()=>{});
  try{
    if(!client.getSyncState())await client.startClient({initialSyncLimit:0,disablePresence:true,lazyLoadMembers:false,resolveInvitesToProfiles:false});
    await ready;
  }finally{clear();}
}

export function createMatrixIdentityRecovery(){
  let activatedKey:Uint8Array<ArrayBuffer>|undefined;
  let active=false;
  return {
    async getSecretStorageKey({keys}:{keys:Record<string,unknown>}):Promise<[string,Uint8Array<ArrayBuffer>]|null>{
      const ids=Object.keys(keys);
      return activatedKey&&ids.length===1?[ids[0],activatedKey]:null;
    },
    async run(client:MatrixClient,crypto:CryptoApi,userId:string,deviceId:string,mode:'prepare'|'restore',encoded:string,signal:AbortSignal){
      if(active)throw Error('Another messaging recovery operation is in progress.');
      const key=decodeRecoveryKey(encoded.trim().replace(/\s+/g,' '));
      active=true;
      activatedKey=key;
      try{
        await prepareMessagingSync(client,signal);
        const keyEntry=await client.secretStorage.getKey();
        const published=await crypto.userHasCrossSigningKeys(userId,true);
        signal.throwIfAborted();
        if(mode==='restore'){
          if(!keyEntry||!published)throw Error('No recoverable messaging identity was found for this account.');
          const [keyId,info]=keyEntry;
          if(!await client.secretStorage.checkKey(key,info))throw Error('This key does not unlock the messaging identity for this account.');
          const available=await Promise.all(crossSigningSecrets.map(name=>client.secretStorage.isStored(name)));
          if(!available.every(entry=>entry&&Object.hasOwn(entry,keyId)))throw Error('The saved identity backup is incomplete. Keep access to any device that still has the keys.');
          signal.throwIfAborted();
          await crypto.bootstrapCrossSigning({});
        }else{
          if(keyEntry&&!await client.secretStorage.checkKey(key,keyEntry[1]))throw Error('A recovery key already protects this account. Use Restore identity with that original key.');
          const cached=(await crypto.getCrossSigningStatus()).privateKeysCachedLocally;
          if(published&&!(cached.masterKey&&cached.selfSigningKey&&cached.userSigningKey)){
            throw Error('An identity already exists. Prepare recovery on the device that holds its keys, or restore with the original key.');
          }
          if(!published){
            await crypto.bootstrapCrossSigning({setupNewCrossSigning:true,authUploadDeviceSigningKeys:request=>request(null)});
            if(!await crypto.getCrossSigningKeyId())throw Error('Matrix did not confirm the new messaging identity.');
          }
          signal.throwIfAborted();
          await crypto.bootstrapSecretStorage({createSecretStorageKey:async()=>({privateKey:key})});
          const saved=await client.secretStorage.getKey();
          const available=await Promise.all(crossSigningSecrets.map(name=>client.secretStorage.isStored(name)));
          if(!saved||!await client.secretStorage.checkKey(key,saved[1])||!available.every(entry=>entry&&Object.hasOwn(entry,saved[0]))){
            throw Error('Matrix did not confirm the complete encrypted identity backup.');
          }
        }
        signal.throwIfAborted();
        await crypto.crossSignDevice(deviceId);
        // The signature upload updates Synapse first. Refresh the SDK device list before reading trust.
        await crypto.userHasCrossSigningKeys(userId,true);
        const status=await crypto.getDeviceVerificationStatus(userId,deviceId);
        if(!status?.signedByOwner||!status.crossSigningVerified||!await crypto.isCrossSigningReady()){
          throw Error('Matrix did not confirm trust for this device.');
        }
      }finally{
        activatedKey=undefined;
        key.fill(0);
        active=false;
      }
    },
  };
}

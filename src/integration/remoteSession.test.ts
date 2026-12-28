import {webcrypto} from 'node:crypto';import {afterEach,beforeEach,expect,it,vi} from 'vitest';import {BrowserRemoteSession,sealRemoteSignal,openRemoteSignal,type RemoteSession} from './remoteSession';import type {BrowserLinkClient} from './linkClient';
beforeEach(()=>vi.stubGlobal('crypto',webcrypto));afterEach(()=>vi.unstubAllGlobals());
const session={id:'session',userId:'owner',pairId:'pair',viewer:1,host:2,status:'active',createdAt:Date.now(),expiresAt:Date.now()+1200000} as RemoteSession;
it('authenticates signaling before SDP/ICE processing and rejects session/device/type substitution',async()=>{
 const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);const input={type:'offer',sdp:'v=0\r\n'};const envelope=await sealRemoteSignal(key,session,'signal',2,'offer',input);const signal={sequence:1,signalId:'signal',fromDevice:2,kind:'offer' as const,envelope};expect(await openRemoteSignal(key,session,signal)).toEqual(input);
 for(const value of [{...signal,signalId:'other'},{...signal,fromDevice:1},{...signal,kind:'answer' as const}])await expect(openRemoteSignal(key,session,value)).rejects.toThrow();
 await expect(openRemoteSignal(key,{...session,id:'other'},signal)).rejects.toThrow();await expect(openRemoteSignal(key,{...session,userId:'other'},signal)).rejects.toThrow();
});
it('stops capture immediately when peer proof fails and does not create a connection',async()=>{
 const stop=vi.fn();const capture={getTracks:()=>[{stop}]} as unknown as MediaStream;const create=vi.fn();vi.stubGlobal('RTCPeerConnection',create);const client={sharedKey:async()=>{throw new Error('Peer pin missing');},request:vi.fn().mockResolvedValue({ok:true})} as unknown as BrowserLinkClient;
 const callbacks={stream:vi.fn(),state:vi.fn(),error:vi.fn()};const remote=new BrowserRemoteSession(client,session,2,callbacks);await expect(remote.start(capture)).rejects.toThrow('Peer pin missing');expect(stop).toHaveBeenCalled();expect(create).not.toHaveBeenCalled();expect(callbacks.error).toHaveBeenCalledWith('Peer pin missing');
});
it('closes WebRTC and source tracks when signaling authorization is lost',async()=>{
 const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);const stop=vi.fn();const track={stop,onended:null};const capture={getTracks:()=>[track],getVideoTracks:()=>[track],getAudioTracks:()=>[]} as unknown as MediaStream;const close=vi.fn();
 class Peer{onicecandidate=null;ontrack=null;onconnectionstatechange=null;connectionState='new';remoteDescription=null;localDescription={toJSON:()=>({type:'offer',sdp:'sdp'})};addTrack=vi.fn();createOffer=async()=>({type:'offer',sdp:'sdp'});setLocalDescription=async()=>{};close=close;}
 vi.stubGlobal('RTCPeerConnection',Peer);const request=vi.fn(async(path:string)=>{if(path.startsWith('remote/signals'))throw new Error('Authorization lost');return {ok:true};});const client={sharedKey:async()=>key,request} as unknown as BrowserLinkClient;const callbacks={stream:vi.fn(),state:vi.fn(),error:vi.fn()};const remote=new BrowserRemoteSession(client,session,2,callbacks);await remote.start(capture);expect(close).toHaveBeenCalledOnce();expect(stop).toHaveBeenCalled();expect(callbacks.error).toHaveBeenCalledWith('Authorization lost');remote.dispose();expect(close).toHaveBeenCalledOnce();
});
it('uses configured traversal only after opt-in and fails relay-only without a TURN service',async()=>{
 const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);const configurations:RTCConfiguration[]=[];
 class Peer{onicecandidate=null;ontrack=null;onconnectionstatechange=null;connectionState='new';remoteDescription=null;close=vi.fn();constructor(config:RTCConfiguration){configurations.push(config);}}
 vi.stubGlobal('RTCPeerConnection',Peer);const request=vi.fn(async(path:string)=>path==='connectivity'?{iceServers:[{urls:'turn:relay.test',username:'temporary',credential:'test-only'}],hasRelay:true}:{session,signals:[]});const client={sharedKey:async()=>key,request} as unknown as BrowserLinkClient;const callbacks={stream:vi.fn(),state:vi.fn(),error:vi.fn()};
 const direct=new BrowserRemoteSession(client,session,1,callbacks);await direct.start();expect(request.mock.calls.some(call=>call[0]==='connectivity')).toBe(false);expect(configurations[0]).toEqual({iceServers:[],iceTransportPolicy:'all'});direct.dispose();
 const relay=new BrowserRemoteSession(client,session,1,callbacks,{networkTraversal:true,relayOnly:true});await relay.start();expect(configurations[1]).toEqual({iceServers:[{urls:'turn:relay.test',username:'temporary',credential:'test-only'}],iceTransportPolicy:'relay'});relay.dispose();
 request.mockImplementation(async(path:string)=>path==='connectivity'?{iceServers:[],hasRelay:false}:{session,signals:[]});const unavailable=new BrowserRemoteSession(client,session,1,callbacks,{networkTraversal:true,relayOnly:true});await expect(unavailable.start()).rejects.toThrow('No TURN relay');expect(configurations).toHaveLength(2);
});
it('rejects unknown data channels and invalid or backlogged preview points, then releases the channel on exit',async()=>{
 const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
 const peers:Peer[]=[];
 class Peer {
  constructor(){peers.push(this);}
  ondatachannel!: (event:{channel:unknown})=>void;
  close=vi.fn();
 }
 vi.stubGlobal('RTCPeerConnection',Peer);
 const client={sharedKey:async()=>key,request:async()=>({session,signals:[]})} as unknown as BrowserLinkClient;
 const remote=new BrowserRemoteSession(client,session,1,{stream:vi.fn(),state:vi.fn(),error:vi.fn()});
 await remote.start();
 try {
  const [peer]=peers;
  const unknown={label:'unknown',close:vi.fn()};
  peer.ondatachannel({channel:unknown});
  expect(unknown.close).toHaveBeenCalledOnce();
  const channel={label:'locat-pointer-v1',readyState:'open',bufferedAmount:257,send:vi.fn(),close:vi.fn()};
  peer.ondatachannel({channel});
  remote.point(0,1);
  channel.bufferedAmount=0;
  remote.point(-1,1);
  remote.point(0,NaN);
  remote.point(1.1,0);
  expect(channel.send).not.toHaveBeenCalled();
  remote.point(0,1);
  expect(Array.from(new Uint8Array(channel.send.mock.calls[0][0]))).toEqual([0,0,255,255]);
  remote.dispose();
  remote.point(0,1);
  expect(channel.send).toHaveBeenCalledOnce();
  expect(channel.close).toHaveBeenCalledOnce();
 } finally {remote.dispose();}
});
it('ends sharing if polling returns a different device or pair',async()=>{
 const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
 const close=vi.fn();
 vi.stubGlobal('RTCPeerConnection',class {close=close;});
 const error=vi.fn();
 const client={sharedKey:async()=>key,request:async()=>({session:{...session,host:3},signals:[]})} as unknown as BrowserLinkClient;
 const remote=new BrowserRemoteSession(client,session,1,{stream:vi.fn(),state:vi.fn(),error});
 await remote.start();
 expect(error).toHaveBeenCalledWith('Remote session identity changed');
 expect(close).toHaveBeenCalledOnce();
});

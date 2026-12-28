import {encodeBase64,decodeBase64} from './privateStoreCrypto';import {validateEnvelope,type PrivateEnvelope} from '../../shared/privateStore.mjs';import {BrowserLinkClient} from './linkClient';
export type RemoteSession={guest?:boolean;peerName?:string;id:string;userId:string;pairId:string;viewer:number;host:number;status:'pending'|'active'|'denied'|'closed'|'expired';createdAt:number;expiresAt:number};
export type RemoteSignal={sequence:number;signalId:string;fromDevice:number;kind:'offer'|'answer'|'candidate';envelope:PrivateEnvelope};
function aad(value:RemoteSession,id:string,from:number,kind:string){if(!value.id||!value.userId||!value.pairId||!value.viewer||!value.host||value.viewer===value.host||![value.viewer,value.host].includes(from)||!['offer','answer','candidate'].includes(kind))throw new Error('Invalid remote signaling context');return new TextEncoder().encode(JSON.stringify(['locat-ui3-remote-signal:v1',value.userId,value.pairId,value.id,id,from,from===value.host?value.viewer:value.host,kind]));}
export async function sealRemoteSignal(key:CryptoKey,value:RemoteSession,id:string,from:number,kind:string,input:unknown):Promise<PrivateEnvelope>{const bytes=new TextEncoder().encode(JSON.stringify(input));if(bytes.length>65536)throw new Error('Remote signal exceeds 64 KiB');const iv=crypto.getRandomValues(new Uint8Array(12));const data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad(value,id,from,kind)},key,bytes);return {v:1,iv:encodeBase64(iv),data:encodeBase64(new Uint8Array(data))};}
export async function openRemoteSignal(key:CryptoKey,value:RemoteSession,signal:RemoteSignal):Promise<unknown>{const envelope=validateEnvelope(signal.envelope);const bytes=await crypto.subtle.decrypt({name:'AES-GCM',iv:decodeBase64(envelope.iv),additionalData:aad(value,signal.signalId,signal.fromDevice,signal.kind)},key,decodeBase64(envelope.data));if(bytes.byteLength>65536)throw new Error('Remote signal exceeds 64 KiB');return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}
export class BrowserRemoteSession {
 private game:RTCDataChannel|null=null;
 private gameListener:((value:ArrayBuffer|null)=>void)|null=null;
 watchGame(listener:((value:ArrayBuffer|null)=>void)|null){
  this.gameListener=listener;
  if(this.game?.readyState==='open')listener?.(new ArrayBuffer(0));
 }
 private bindGame(channel:RTCDataChannel){
  if(this.closed||this.game||channel.label!=='locat-game-v1'){channel.close();return;}
  this.game=channel;channel.binaryType='arraybuffer';
  channel.onopen=()=>this.gameListener?.(new ArrayBuffer(0));
  channel.onclose=()=>this.gameListener?.(null);
  channel.onmessage=event=>{
   const host=this.actor===this.session.host;
   if(this.closed||!(event.data instanceof ArrayBuffer)||!(host?[9,14,22]:[1]).includes(event.data.byteLength))return;
   if(host&&!this.capture?.getVideoTracks()[0]?.enabled)return;
   this.gameListener?.(event.data);
  };
 }
 sendGame(frame:ArrayBuffer){
  if(this.closed||this.game?.readyState!=='open'||this.game.bufferedAmount>1024)return;
  if(!(this.actor===this.session.host?[1]:[9,14,22]).includes(frame.byteLength))return;
  this.game.send(frame);
 }
 private pointer:RTCDataChannel|null=null;
 private lastPointer=-Infinity;
 private bindPointer(channel:RTCDataChannel){
  if(this.closed||channel.label!=='locat-pointer-v1'||this.pointer){channel.close();return;}
  this.pointer=channel;
  channel.binaryType="arraybuffer";
  channel.onopen=()=>this.callbacks.pointerReady?.(true);
  channel.onclose=()=>this.callbacks.pointerReady?.(false);
  // A hint on the preview only. Never synthesize input or handle text/commands.
  channel.onmessage=event=>{
   if(this.closed||this.actor!==this.session.host||!(event.data instanceof ArrayBuffer)||event.data.byteLength!==4)return;
   if(performance.now()-this.lastPointer<100||!this.capture?.getVideoTracks()[0]?.enabled)return;
   this.lastPointer=performance.now();
   const view=new DataView(event.data);
   this.callbacks.point?.(view.getUint16(0)/65535,view.getUint16(2)/65535);
  };
 }
 point(x:number,y:number){
  if(this.actor!==this.session.viewer||this.closed||this.pointer?.readyState!=='open'||this.pointer.bufferedAmount>256)return;
  if(![x,y].every(n=>Number.isFinite(n)&&n>=0&&n<=1))return;
  const view=new DataView(new ArrayBuffer(4));
  view.setUint16(0,Math.round(x*65535));view.setUint16(2,Math.round(y*65535));
  this.pointer.send(view.buffer);
 }
 private lossTimer:ReturnType<typeof setTimeout>|null=null;
 private handshakeTimer:ReturnType<typeof setTimeout>|null=null;
 private lastSample:{at:number;bytes:number}|null=null;
 async metrics(){
  const peer=this.peer;
  if(!peer||this.closed)return null;
  const report=await peer.getStats();
  let bytes=0,fps=0,width=0,height=0,rtt:number|null=null,relayed=false;
  report.forEach(stat=>{
   if(stat.type===(this.actor===this.session.host?'outbound-rtp':'inbound-rtp')&&stat.kind==='video'){
    bytes+=Number(stat.bytesSent??stat.bytesReceived??0);
    fps=stat.framesPerSecond??0;width=stat.frameWidth??0;height=stat.frameHeight??0;
   }
   if(stat.type==='candidate-pair'&&stat.nominated&&stat.state==='succeeded'){
    if(Number.isFinite(stat.currentRoundTripTime))rtt=Math.round(stat.currentRoundTripTime*1000);
    relayed=[stat.localCandidateId,stat.remoteCandidateId].some(id=>report.get(id)?.candidateType==='relay');
   }
  });
  const at=performance.now(),last=this.lastSample;
  this.lastSample={at,bytes};
  const kbps=last&&at>last.at?Math.max(0,Math.round((bytes-last.bytes)*8/(at-last.at))):null;
  return {kbps,fps,width,height,rtt,relayed};
 }
 private peer:RTCPeerConnection|null=null;private key:CryptoKey|null=null;private timer:ReturnType<typeof setInterval>|null=null;private deadline:ReturnType<typeof setTimeout>|null=null;private cursor=0;private closed=false;private polling=false;private candidates:RTCIceCandidateInit[]=[];private capture:MediaStream|null=null;
 constructor(readonly client:BrowserLinkClient,readonly session:RemoteSession,readonly actor:number,readonly callbacks:{point?(x:number,y:number):void;pointerReady?(ready:boolean):void;stream(stream:MediaStream):void;state(value:string):void;error(message:string):void},readonly options:{networkTraversal?:boolean;relayOnly?:boolean;shareAudio?:boolean;videoBitrate?:number;guestKey?:CryptoKey}={}){}
 supportsLowLatencyPlayback(){
  return this.peer?.getReceivers().some(receiver=>receiver.track?.kind==='video'&&'jitterBufferTarget' in receiver)??false;
 }
 setLowLatencyPlayback(enabled:boolean){
  let applied=false;
  for(const receiver of this.peer?.getReceivers()??[]){
   if(!receiver.track||!('jitterBufferTarget' in receiver))continue;
   const adjustable=receiver as RTCRtpReceiver&{jitterBufferTarget:number|null};
   try{adjustable.jitterBufferTarget=enabled?35:null;applied ||= receiver.track.kind==='video';}
   catch{/* Browser can reject advisory playout settings. */}
  }
  return applied;
 }
 private async applyVideoProfile(){
  const sender=this.peer?.getSenders().find(sender=>sender.track?.kind==='video');
  if(!sender?.track||!this.options.videoBitrate)return;
  const parameters=sender.getParameters();
  if(!parameters.encodings?.length)return;
  for(const encoding of parameters.encodings)encoding.maxBitrate=this.options.videoBitrate;
  parameters.degradationPreference=sender.track.contentHint==='motion'?'maintain-framerate':'balanced';
  try{await sender.setParameters(parameters);}catch{
   // Keep the negotiated stream active if the browser rejects these preferences.
  }
 }
 async switchDisplay(next:MediaStream){
  const previous=this.capture;
  const track=next.getVideoTracks()[0];
  const peer=this.peer;
  const sender=peer?.getSenders().find(item=>item.track===previous?.getVideoTracks()[0]);
  if(this.closed||!previous||!sender||!track||track.readyState!=='live')throw Error('No active display to switch');
  const old=previous.getVideoTracks()[0];
  old.enabled=false;
  try{
   await sender.replaceTrack(track);
   if(this.closed||track.readyState!=='live'){
    await this.stop();
    throw Error('The new display stopped sharing');
   }
   track.onended=()=>void this.stop().catch(error=>this.callbacks.error(error.message));
   this.capture=next;
   for(const item of previous.getTracks()){item.onended=null;item.stop();}
   await this.applyVideoProfile();
  }catch(error){
   if(!this.closed&&sender.track===old)old.enabled=true;
   throw error;
  }
 }
 async start(capture?:MediaStream){this.capture=capture??null;try{if(this.session.status!=="active")throw new Error("Approval required");if(this.actor!==this.session.host&&this.actor!==this.session.viewer)throw new Error('Wrong remote device');if(capture&&this.actor!==this.session.host)throw new Error('Only the host can share a screen');const key=this.session.guest?this.options.guestKey:await this.client.sharedKey(this.session.pairId,this.actor===this.session.host?this.session.viewer:this.session.host);if(!key)throw Error('Missing invitation key');if(this.closed){capture?.getTracks().forEach(track=>track.stop());return;}this.key=key;const configuration=this.options.networkTraversal?await this.client.request('connectivity'):{iceServers:[],hasRelay:false};if(this.closed)return;if(this.options.relayOnly&&!configuration.hasRelay)throw new Error('No TURN relay is configured on this server');const peer=new RTCPeerConnection({iceServers:configuration.iceServers,iceTransportPolicy:this.options.relayOnly?'relay':'all'});this.peer=peer;
  if(capture&&peer.createDataChannel)this.bindPointer(peer.createDataChannel('locat-pointer-v1',{ordered:false,maxRetransmits:0}));
  if(capture&&peer.createDataChannel)this.bindGame(peer.createDataChannel('locat-game-v1',{ordered:true}));
  peer.ondatachannel=event=>{
   if(this.actor!==this.session.viewer)event.channel.close();
   else if(event.channel.label==='locat-game-v1')this.bindGame(event.channel);
   else this.bindPointer(event.channel);
  };
  peer.onicecandidate=event=>{if(event.candidate)void this.send('candidate',event.candidate.toJSON()).catch(error=>this.fail(error));};
  peer.ontrack=event=>{if(this.actor!==this.session.viewer||!['video','audio'].includes(event.track.kind)){event.track.stop();return;}if(!this.closed){
   const receiver=event.receiver as RTCRtpReceiver & {jitterBufferTarget?:number};
   if(receiver&&'jitterBufferTarget' in receiver){try{receiver.jitterBufferTarget=event.track.kind==='audio'?40:20;}catch{/* Receiver chooses buffering on older engines. */}}
   const stream=event.streams[0]??new MediaStream([event.track]);this.callbacks.stream(stream);}};
  this.handshakeTimer=setTimeout(()=>this.fail(new Error('Connection timed out. Request a new session.')),60000);
  peer.onconnectionstatechange=()=>{if(this.closed)return;
   if(peer.connectionState==='connected'&&this.handshakeTimer)clearTimeout(this.handshakeTimer);
   if(this.lossTimer)clearTimeout(this.lossTimer);
   if(peer.connectionState==='disconnected')this.lossTimer=setTimeout(()=>this.fail(new Error('Connection lost. Sharing stopped.')),8000);
   this.callbacks.state(peer.connectionState);if(['failed','closed'].includes(peer.connectionState))this.fail(new Error('Remote connection ended'));};
  if(capture){for(const audio of capture.getAudioTracks()){if(this.options.shareAudio)peer.addTrack(audio,capture);else audio.stop();}for(const track of capture.getVideoTracks()){track.onended=()=>void this.stop().catch(error=>this.callbacks.error(error instanceof Error?error.message:'Could not close session'));peer.addTrack(track,capture);
  }await peer.setLocalDescription(await peer.createOffer());await this.send('offer',peer.localDescription!.toJSON());}
  if(this.closed)return;this.callbacks.state('connecting');this.deadline=setTimeout(()=>void this.stop().catch(error=>this.callbacks.error(error instanceof Error?error.message:"Could not close session")),20*60000);await this.poll();if(!this.closed)this.timer=setInterval(()=>void this.poll(),2000);
 }catch(error){this.fail(error);throw error;}}
 private async send(kind:'offer'|'answer'|'candidate',input:unknown){if(this.closed||!this.key)return;const signalId=crypto.randomUUID();const envelope=await sealRemoteSignal(this.key,this.session,signalId,this.actor,kind,input);if(this.closed)return;await this.client.request('remote/signal',{id:this.session.id,signalId,kind,envelope});}
 private async poll(){if(this.closed||this.polling||!this.peer||!this.key)return;this.polling=true;try{const value:{session:RemoteSession;signals:RemoteSignal[]}=await this.client.request('remote/signals?id='+encodeURIComponent(this.session.id)+'&cursor='+this.cursor);if(this.closed)return;if(value.session.id!==this.session.id||value.session.host!==this.session.host||value.session.viewer!==this.session.viewer||value.session.pairId!==this.session.pairId)throw new Error('Remote session identity changed');
  if(value.session.status!=='active'){this.dispose();this.callbacks.state(value.session.status);return;}
  if(this.deadline)clearTimeout(this.deadline);
  this.deadline=setTimeout(()=>void this.stop().catch(()=>{}),Math.max(0,Math.min(1200000,value.session.expiresAt-Date.now())));
  for(const signal of value.signals){if(this.closed)return;const input=await openRemoteSignal(this.key,this.session,signal);if(this.closed)return;
   if(signal.kind==='offer'){if(this.actor!==this.session.viewer||signal.fromDevice!==this.session.host||!input||typeof input!=='object'||(input as RTCSessionDescriptionInit).type!=='offer'||typeof (input as RTCSessionDescriptionInit).sdp!=='string')throw new Error('Invalid authenticated offer');await this.peer.setRemoteDescription(input as RTCSessionDescriptionInit);await this.peer.setLocalDescription(await this.peer.createAnswer());await this.send('answer',this.peer.localDescription!.toJSON());}
   else if(signal.kind==='answer'){if(this.actor!==this.session.host||signal.fromDevice!==this.session.viewer||!input||typeof input!=='object'||(input as RTCSessionDescriptionInit).type!=='answer'||typeof (input as RTCSessionDescriptionInit).sdp!=='string')throw new Error('Invalid authenticated answer');await this.peer.setRemoteDescription(input as RTCSessionDescriptionInit);await this.applyVideoProfile();}
   else{if(!input||typeof input!=='object'||typeof (input as RTCIceCandidateInit).candidate!=='string')throw new Error('Invalid authenticated ICE candidate');if(this.peer.remoteDescription)await this.peer.addIceCandidate(input as RTCIceCandidateInit);else this.candidates.push(input as RTCIceCandidateInit);}
   if(this.peer.remoteDescription&&this.candidates.length){for(const candidate of this.candidates)await this.peer.addIceCandidate(candidate);this.candidates=[];}this.cursor=signal.sequence;
  }
 }catch(error){this.fail(error);}finally{this.polling=false;}}
 private fail(error:unknown){if(this.closed)return;this.dispose();this.callbacks.error(error instanceof Error?error.message:'Remote session failed');void this.client.request('remote/close',{id:this.session.id}).catch(()=>{});}
 dispose(){if(this.closed)return;this.closed=true;
 if(this.game){this.gameListener?.(null);this.gameListener=null;this.game.onmessage=null;this.game.onclose=null;this.game.onopen=null;this.game.close();this.game=null;}
 if(this.timer)clearInterval(this.timer);if(this.handshakeTimer)clearTimeout(this.handshakeTimer);if(this.lossTimer)clearTimeout(this.lossTimer);if(this.deadline)clearTimeout(this.deadline);if(this.pointer){this.pointer.onmessage=null;this.pointer.onopen=null;this.pointer.onclose=null;this.pointer.close();this.pointer=null;}
 if(this.peer){this.peer.ondatachannel=null;this.peer.ontrack=null;this.peer.onicecandidate=null;this.peer.onconnectionstatechange=null;this.peer.close();}this.capture?.getTracks().forEach(track=>{track.onended=null;track.stop();});this.capture=null;this.peer=null;this.key=null;this.candidates=[];}
 async stop(){this.dispose();this.callbacks.state('closed');await this.client.request('remote/close',{id:this.session.id});}
}

import {exportMessages} from "./chatExport";
import {download as saveLocal} from "./localExport";
import {StoragePanel} from './StoragePanel';
import {PersonalSettings} from './Personal';
import {usePersonal} from './usePersonal';
import {Covered} from './Covered';
import {covered,cover} from './privateText';
import {VoiceClip} from './VoiceClip';
import {emoji,type ChatAction} from './chatActions';
import {useChatSignals} from './useChatSignals';
import {useEffect,useRef,useState} from 'react';
import {useNavigate,useSearchParams} from 'react-router';
import {ArrowLeft,Search,MoreVertical, Phone, Video} from 'lucide-react';
import {Avatar,Button,IconButton,SearchField,Sheet,StateView} from '../ui';
import {useSession} from '../app/session';
import {accountRequest} from './accountRequest';
import {Composer} from '../screens/messages/Composer';
import {MessageBubble} from '../screens/messages/MessageBubble';
import {cannot} from '../contracts/common';
import type {ComposerDraft} from '../contracts/messaging';
import {useMatrixOwner} from './matrixOwnerContext';
import type {ConversationSnapshot} from './matrixConversationSession';
// Full native Chromium conversation/security acceptance: workflow 38868622567.
export const conversationSendAccepted=true;
export function LiveConversation({peerId,onCall}:{peerId:string;onCall?:(request:{calleeId:string;kind:'audio'|'video'})=>void}){
 const owner=useMatrixOwner(),navigate=useNavigate();const [searchParams]=useSearchParams();const {user}=useSession();const handle=owner?.handle;
 const isGroup=peerId.startsWith('group:'),groupRoomId=isGroup?peerId.slice('group:'.length):'';
 const scope=JSON.stringify([user?.id,peerId]);
 const disappearKey='locat-disappear:'+scope;
 const [disappearMs,setDisappearMs]=useState<number>(()=>{try{return Number(localStorage.getItem(disappearKey)||'0')||0;}catch{return 0;}});
 const [nowMs,setNowMs]=useState<number>(()=>Date.now());
 useEffect(()=>{const t=window.setInterval(()=>setNowMs(Date.now()),5000);return()=>window.clearInterval(t);},[]);
 const [editing,setEditing]=useState('');
 const [editText,setEditText]=useState('');
 const [pinnedText,setPinnedText]=useState<string>(()=>{try{return localStorage.getItem('locat-pinned:'+scope)||'';}catch{return '';}});
 const {style:globalStyle}=usePersonal();
 const personal=usePersonal(peerId).style;
 const style={...globalStyle,wall:personal.wall||globalStyle.wall};
 const [ttl,expire]=useState(0),[schedule,plan]=useState(false),[when,date]=useState('');
 const [remote,setRemote]=useState<{id:string;due:number}[]>([]);
 const [queueNotice,notice]=useState('');
 const [future,list]=useState<{id:string;due:number}[]>([]);

 const [views,limitViews]=useState(0),[fun,showFun]=useState(false);
 const [msgAction,setMsgAction]=useState<{id:string;text?:string;mine:boolean}|null>(null);
 const [peerProfile,setPeerProfile]=useState<{displayName?:string;username?:string;lcCode?:string}|null>(null);
 const [infoOpen,setInfoOpen]=useState(false);
 const [chatTheme,setChatTheme]=useState<string>(()=>{try{return localStorage.getItem('locat-chat-theme:'+scope)||'ember';}catch{return 'ember';}});
 useEffect(()=>{
  if(isGroup||!user)return;
  let active=true;
  void accountRequest('/api/contacts',user.id).then((d:{contacts?:{user:{id:string;displayName:string;username:string;lcCode:string}}[]})=>{
   const found=d.contacts?.find(c=>c.user.id===peerId)?.user;
   if(active&&found)setPeerProfile(found);
  }).catch(()=>{});
  return()=>{active=false;};
 },[isGroup,user,peerId]);
 async function command(action:ChatAction){
  if(!handle||isGroup||!ready||pending||queued)return;
  setError('');
  try{
   await handle.conversations().send(({edit:'Edited message',reaction:'Reaction updated',remove:'Message removed'})[action.kind],action);
   setEditing('');setMsgAction(null);
  }catch(reason){setError(reason instanceof Error?reason.message:'Action failed.');setMsgAction(null);setEditing('');}
 }
 const [menuOpen,setMenuOpen]=useState(false),[recordingVoice,setRecordingVoice]=useState(false),[voiceUrls,setVoiceUrls]=useState<Record<string,string>>({});
 const attachInputRef=useRef<HTMLInputElement|null>(null),recorderRef=useRef<MediaRecorder|null>(null);
 const voiceGeneration=useRef(0),limit=useRef(0),urls=useRef(new Set<string>());
 function cancelRecording(){
  voiceGeneration.current++;clearTimeout(limit.current);
  const rec=recorderRef.current;recorderRef.current=null;
  if(rec){rec.onstop=null;rec.stream.getTracks().forEach(t=>t.stop());}
 }
 useEffect(()=>{
  const owned=urls.current;
  return ()=>{cancelRecording();owned.forEach(url=>URL.revokeObjectURL(url));owned.clear();};
 },[handle]);
 async function toggleVoiceNote(){
  if(recorderRef.current){recorderRef.current.stop();return;}
  if(!ready||!handle||isGroup)return;
  const id=++voiceGeneration.current;
  let stream:MediaStream|undefined;
  try{
   stream=await navigator.mediaDevices.getUserMedia({audio:true});
   if(id!==voiceGeneration.current){stream.getTracks().forEach(t=>t.stop());return;}
   const rec=new MediaRecorder(stream);
   const chunks:BlobPart[]=[];
   rec.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
   rec.onerror=()=>{cancelRecording();setRecordingVoice(false);setError('Voice recording failed.');};
   rec.onstop=()=>{
    rec.stream.getTracks().forEach(t=>t.stop());
    if(id!==voiceGeneration.current)return;
    clearTimeout(limit.current);recorderRef.current=null;setRecordingVoice(false);
    const mime=rec.mimeType||'audio/webm',blob=new Blob(chunks,{type:mime});
    if(blob.size)void handle.conversations().sendAttachment(new File([blob],'voice-note-'+Date.now()+(mime.includes('mp4')?'.m4a':'.webm'),{type:mime})).catch(r=>setError(r instanceof Error?r.message:'Voice note failed.'));
   };
   recorderRef.current=rec;rec.start();setRecordingVoice(true);
   limit.current=window.setTimeout(()=>{if(rec.state==='recording')rec.stop();},60000);
  }catch(reason){stream?.getTracks().forEach(t=>t.stop());recorderRef.current=null;setError(reason instanceof Error?reason.message:'Microphone unavailable.');}
 }
 const [state,setState]=useState<ConversationSnapshot>({transport:'connecting',busy:false,messages:[]}),[error,setError]=useState(''),[draft,setDraft]=useState<ComposerDraft>({text:''}),[forget,setForget]=useState(false),[search,setSearch]=useState(''),[replyQuote,setReplyQuote]=useState<{id:string;authorName:string;excerpt:string}|null>(null);
 const groupTitle=isGroup?(searchParams.get('name')||state.groupName||'Encrypted group'):'Encrypted chat';
 useEffect(()=>{if(!handle)return;let active=true;const session=handle.conversations(),off=session.subscribe(value=>{if(active)setState((isGroup?value.roomId===groupRoomId:value.peer?.accountId===peerId)?value:{...value,peer:undefined,roomId:undefined,messages:[]});});void Promise.resolve().then(async()=>{if(!active)return;try{if(isGroup)await session.openGroup(groupRoomId,groupTitle);else await session.open(peerId);}catch(reason){if(active)setError(reason instanceof Error?reason.message:'Conversation unavailable.');}});return()=>{active=false;off();};},[handle,peerId,isGroup,groupRoomId,groupTitle]);
 const [copyStatus,setCopyStatus]=useState('');
 useEffect(()=>{
  if(!copyStatus)return;
  const timer=window.setTimeout(()=>setCopyStatus(''),2800);
  return ()=>window.clearTimeout(timer);
 },[copyStatus]);
 async function copyMessage(text:string,chooseChat:boolean){
  try{
   await navigator.clipboard.writeText(text);
   setMsgAction(null);
   if(chooseChat)navigate('/messages');
   else setCopyStatus('Message copied');
  }catch{
   setMsgAction(null);
   setCopyStatus('Clipboard unavailable. Select the message text to copy it.');
  }
 }
 const [searchOpen,setSearchOpen]=useState(false);
 const log=useRef<HTMLDivElement>(null),follow=useRef(true);
 const signal=useChatSignals(handle,state,log,draft.text);
 const [connected,setConnected]=useState(()=>navigator.onLine!==false);
 const [queue,setQueue]=useState<string[]>([]),[saving,setSaving]=useState(false);
 const queued=queue.length>0;
 const running=useRef('');
 const [reload,setReload]=useState(0);
 const lastAttempt=useRef('');

 const attempted=useRef('');
 useEffect(()=>{
  const change=()=>setConnected(navigator.onLine!==false);
  window.addEventListener('online',change);window.addEventListener('offline',change);
  return ()=>{window.removeEventListener('online',change);window.removeEventListener('offline',change);};
 },[]);
 const [direct,setDirect]=useState(false);
 const ready=!direct&&conversationSendAccepted&&connected&&!state.busy&&!!state.roomReady&&!!state.roomId&&['PREPARED','SYNCING'].includes(state.transport);
 const pending=state.pendingSend;
 useEffect(()=>{
  if(!ready||!handle||!pending||pending.peerId!==peerId||pending.roomId!==state.roomId||pending.attempts>=3||Date.now()-pending.createdAt>300000)return;
  const key=pending.transaction+':'+pending.attempts;
  if(attempted.current===key)return;
  const timer=setTimeout(()=>{
   if(document.hidden)return;
   attempted.current=key;
   void handle.conversations().recoverPending().then(()=>{setDraft(current=>current.text===lastAttempt.current?{text:''}:current);setReplyQuote(null);setError('');}).catch(r=>setError(r instanceof Error?r.message:'Retry failed.'));
  },2000*Math.max(1,pending.attempts));
  return ()=>clearTimeout(timer);
 },[ready,handle,pending,peerId,state.roomId]);
 useEffect(()=>{
  const roomId=state.roomId;
  if(!handle||!roomId||isGroup||state.peer?.accountId!==peerId||!handle.conversations().queueIds)return;
  let active=true;
  void handle.conversations().scheduled?.(roomId,peerId).then(rows=>{if(active)list(rows);}).catch(()=>{});
  void handle.conversations().queueIds(roomId,peerId).then(ids=>{if(active)setQueue(ids);}).catch(()=>{if(active)setError('Could not read offline messages.');});
  return ()=>{active=false;};
 },[handle,state.roomId,peerId,state.peer?.accountId,isGroup,reload,pending,nowMs]);
 useEffect(()=>{
  const id=queue[0],roomId=state.roomId;
  if(!id||!roomId||!ready||!handle||pending||state.peer?.accountId!==peerId||running.current===id)return;
  const timer=setTimeout(()=>{
   running.current=id;
   void handle.conversations().send('',undefined,{id,peerId,roomId}).then(()=>{setError('');setReload(v=>v+1);}).catch(r=>{setError(r instanceof Error?r.message:'Queued message paused.');setReload(v=>v+1);});
  },350);
  return ()=>clearTimeout(timer);
 },[ready,queue,handle,pending,state.roomId,state.peer?.accountId,peerId,reload]);
 const [filesOnly,setFilesOnly]=useState(false);
 const lastMessage=state.messages.at(-1);
 useEffect(()=>{
  const node=log.current;
  if(node&&!search.trim()&&(follow.current||lastMessage?.mine))node.scrollTop=node.scrollHeight;
 },[lastMessage?.id,lastMessage?.mine,search]);
 useEffect(()=>{
  const room=state.roomId;
  if(!schedule||!room||isGroup||!handle||handle.closed)return;
  let active=true;
  void handle.conversations().serverQueue(room).then(rows=>{if(active){setRemote(rows);notice('');}}).catch(()=>{if(active){setRemote([]);notice('Server scheduling unavailable. Check the host and device session.');}});
  return ()=>{active=false;};
 },[schedule,state.roomId,isGroup,handle]);
 if(owner?.restoring)return <p role="status" className="p-4">Reopening messages…</p>;
 if(!handle||handle.closed)return <div className="space-y-4 p-6"><Button onClick={()=>navigate('/messages')}>Back to contacts</Button><StateView kind="locked" title="Start messaging in Settings" body="Bind and verify this browser, then choose Keep messaging active. Reopening retains its stored crypto keys."/><Button onClick={()=>navigate('/settings')}>Messaging device setup</Button></div>;
 const disabled=cannot('This option is not integrated with encrypted conversations.');
 const canQueue=!direct&&!isGroup&&(!ready||queued)&&!state.busy&&!!state.roomId&&!state.pendingSend&&!saving;
 async function send(){if((!ready&&!canQueue)||!handle||saving)return;setError('');const body=replyQuote?`> ${replyQuote.authorName}: ${replyQuote.excerpt.slice(0,120)}\n\n${draft.text}`:draft.text;if(views){
 if(!ready||isGroup||!user||!peerId){setError('Private text requires an online direct chat.');return;}
 setSaving(true);
 try{const envelope=await cover(body,views,user.id,peerId);
 const session=handle.conversations();let matches=false;
 const unsubscribe=session.subscribe(snapshot=>{matches=snapshot.peer?.accountId===peerId&&snapshot.roomId===state.roomId;});unsubscribe();
 if(!matches)throw Error('Chat changed. Private message was not sent.');
 await session.send(envelope);setDraft({text:''});setReplyQuote(null);limitViews(0);}
 catch(e){setError(e instanceof Error?e.message:'Send failed');}finally{setSaving(false);}return;
 }lastAttempt.current=draft.text;if(canQueue){setSaving(true);try{await handle.conversations().enqueue(body,peerId,state.roomId!);setDraft({text:''});setReplyQuote(null);setReload(v=>v+1);}catch{setError('Queue unavailable or full (maximum 32). Draft retained.');}finally{setSaving(false);}return;}try{if(isGroup)await handle.conversations().sendGroupText(groupRoomId,body);else await handle.conversations().send(body);setDraft({text:''});setReplyQuote(null);}catch(reason){setError(reason instanceof Error?reason.message:'Send not confirmed.');}}
 function exportDecrypted(){const payload={exportedAt:new Date().toISOString(),roomId:state.roomId??null,peer:state.peer?.matrixUserId??null,messages:exportMessages(state.messages,disappearMs)};
  saveLocal(JSON.stringify(payload,null,2),`locat-chat-${peerId.slice(0,8)}.json`,'application/json');
 }
 const activeMessages=disappearMs>0?state.messages.filter(m=>nowMs-m.createdAt<disappearMs):state.messages;
 const unexpired=activeMessages.filter(m=>!m.attachment?.expires||m.attachment.expires>nowMs);
 const baseMessages=filesOnly?unexpired.filter(m=>m.attachment):unexpired;
 const visibleMessages=search.trim()?baseMessages.filter(m=>!m.failed&&(m.text??'').toLowerCase().includes(search.trim().toLowerCase())):baseMessages;
 function startCall(kind:'audio'|'video'){if(!user||isGroup)return;onCall?.({calleeId:peerId,kind});}
 async function contactAction(path:string,payload:object){if(!user)return;try{await accountRequest(path,user.id,payload);setMenuOpen(false);navigate('/messages');}catch(reason){setError(reason instanceof Error?reason.message:'Action failed.');}}
 const chatTitle=isGroup?groupTitle:(peerProfile?.displayName||'Contact');
 const themeBg=chatTheme==='midnight'?'bg-gradient-to-b from-[#0b1324] via-[#090d16] to-canvas':chatTheme==='forest'?'bg-gradient-to-b from-[#0b1912] via-[#09110d] to-canvas':chatTheme==='violet'?'bg-gradient-to-b from-[#170e24] via-[#0e0a15] to-canvas':'mesh';
 return <section className="flex h-full min-h-0 flex-col bg-canvas" data-testid="live-conversation"><header className="space-y-2 border-b border-line p-3.5">{user&&state.roomId&&<StoragePanel key={state.roomId} account={user.id} room={state.roomId} peer={isGroup?undefined:peerId} group={isGroup} onDirect={setDirect}/>}<div className="flex items-center gap-2"><IconButton icon={ArrowLeft} label="Back to chats" size="sm" onClick={()=>navigate('/messages')}/><button type="button" onClick={()=>setInfoOpen(true)} className="flex min-w-0 flex-1 items-center gap-2.5 text-left"><Avatar name={chatTitle||'L'} size={36} /><div className="min-w-0 flex-1"><h1 className="truncate text-sm font-bold">{chatTitle}</h1><p role="status" className="truncate text-xs text-ink-3">{state.roomReady&&['SYNCING','PREPARED'].includes(state.transport)?signal?.typing?'Typing…':signal?.online?'Online in chat':'Connected':'Sync: '+state.transport}</p></div></button><IconButton icon={Phone} label="Voice call" size="sm" disabledReason={isGroup?'Direct calls require an individual contact.':undefined} onClick={()=>void startCall('audio')} /><IconButton icon={Video} label="Video call" size="sm" disabledReason={isGroup?'Direct calls require an individual contact.':undefined} onClick={()=>void startCall('video')} /><IconButton icon={Search} label="Search conversation" size="sm" onClick={()=>{setSearchOpen(v=>!v);setSearch('');}}/><IconButton icon={MoreVertical} label="Chat options" size="sm" onClick={()=>setMenuOpen(true)} /></div>{searchOpen&&<SearchField value={search} onChange={setSearch} placeholder="Search messages"/>}{filesOnly&&<Button block size="sm" variant="secondary" onClick={()=>setFilesOnly(false)}>Media and documents · {visibleMessages.length} loaded · Show all</Button>}{pinnedText&&<div className="flex items-center justify-between gap-2 rounded-xl bg-ember/10 px-3 py-1.5 text-xs"><span className="min-w-0 truncate text-ember font-semibold">Pinned: {activeMessages.find(m=>m.id===pinnedText)?.text??'Message unavailable'}</span><button type="button" onClick={()=>{setPinnedText('');try{localStorage.removeItem('locat-pinned:'+scope);}catch(err){void err;}}} className="text-[11px] text-ink-3 hover:text-ink">Unpin</button></div>}<Sheet open={infoOpen} onClose={()=>setInfoOpen(false)} title={chatTitle} size="sm"><div className="space-y-3 text-sm"><div className="flex items-center gap-3"><Avatar name={chatTitle||'L'} size={48} /><div><p className="font-bold">{chatTitle}</p>{peerProfile?.username&&<p className="font-mono text-xs text-ink-3">@{peerProfile.username} · {peerProfile.lcCode}</p>}</div></div><p className="text-xs text-ink-3">End-to-end encrypted via Locat Matrix.</p><Button block variant="secondary" onClick={()=>{setInfoOpen(false);navigate('/messages');}}>All chats</Button></div></Sheet><Sheet open={menuOpen} onClose={()=>setMenuOpen(false)} title="Chat options" size="sm"><div className="space-y-2">
 <Button block variant="secondary" onClick={()=>{setFilesOnly(!filesOnly);setMenuOpen(false);}}>{filesOnly?'Show messages':'Media and documents'}</Button><label className="block text-xs font-semibold text-ink-2">Chat theme<select className="premium-select mt-1 w-full" value={chatTheme} onChange={e=>{setChatTheme(e.target.value);try{localStorage.setItem('locat-chat-theme:'+scope,e.target.value);}catch(err){void err;}}}><option value="ember">Obsidian Ember</option><option value="midnight">Midnight Blue</option><option value="forest">Emerald Forest</option><option value="violet">Royal Violet</option></select></label><label className="block text-xs font-semibold text-ink-2">Disappearing messages<select className="premium-select mt-1 w-full" value={disappearMs} onChange={e=>{const v=Number(e.target.value);setDisappearMs(v);setNowMs(Date.now());try{localStorage.setItem(disappearKey,String(v));}catch(err){void err;}}}><option value={0}>Off</option><option value={3600000}>1 hour</option><option value={86400000}>24 hours</option><option value={604800000}>7 days</option></select></label><Button block variant="secondary" disabled={!state.messages.some(m=>!m.failed)} onClick={()=>{setMenuOpen(false);exportDecrypted();}}>Export decrypted chat</Button>{!isGroup&&<><Button block variant="ghost" onClick={()=>void contactAction('/api/contacts/remove',{userId:peerId})}>Remove contact</Button><Button block variant="danger" onClick={()=>void contactAction('/api/contacts/block',{userId:peerId,blocked:true})}>Block contact</Button></>}</div></Sheet></header><div ref={log} style={style.wall?{backgroundImage:'linear-gradient(rgb(var(--canvas)/.55),rgb(var(--canvas)/.55)),url('+JSON.stringify(style.wall)+')',backgroundSize:'cover',backgroundPosition:'center'}:undefined} onScroll={e=>{const node=e.currentTarget;follow.current=node.scrollHeight-node.scrollTop-node.clientHeight<90;}} role="log" aria-label="Messages" className={`min-h-0 flex-1 overflow-y-auto p-4 ${style.motion?'chat-drift':themeBg}`}>{state.historyAvailable&&<div className="mb-4 text-center"><Button size="sm" variant="ghost" disabled={!ready} onClick={()=>{setError('');void handle.conversations().loadOlder().catch(reason=>setError(reason instanceof Error?reason.message:'Older history unavailable.'));}}>Load older messages</Button></div>}{visibleMessages.map((message,index)=><div key={message.id} className="mb-0.5">
 {(!index||new Date(message.createdAt).toDateString()!==new Date(visibleMessages[index-1].createdAt).toDateString())&&
 <div className="my-4 text-center"><time className="rounded-lg bg-s2 px-3 py-1 text-xs text-ink-2">{new Date(message.createdAt).toLocaleDateString(undefined,{day:'numeric',month:'short',year:'numeric'})}</time></div>}
 {message.failed?<p key={message.id} role="status" className="text-sm text-warn">Message could not be decrypted on this device. Check device verification and history keys in Settings.</p>:!message.removed&&covered.test(message.text||'')&&user&&peerId?<Covered key={message.id+message.text} text={message.text!} mine={message.mine} owner={user.id} peer={peerId}/>:<div key={message.id} className="space-y-1"><MessageBubble m={{id:message.id,conversationId:state.roomId!,authorId:message.mine?handle.userId:(state.peer?.matrixUserId??message.senderName??'member'),authorName:message.mine?'You':(isGroup?(message.senderName??'Member'):'Contact'),mine:message.mine,text:message.text,createdAt:message.createdAt,editedAt:message.editedAt,deletedForEveryone:message.removed,reactions:emoji.map(em=>({emoji:em,count:Object.values(message.reactions??{}).filter(e=>e===em).length,mine:message.reactions?.[handle.userId]===em})).filter(r=>r.count>0),delivery:message.mine&&signal?.read.includes(message.id)?'read':message.mine&&signal?.delivered.includes(message.id)?'delivered':'sent'}} onReply={m=>{if(m.text&&!queued&&!message.removed){setReplyQuote({id:m.id,authorName:m.authorName,excerpt:m.text.slice(0,120)});setDraft(old=>({...old,replyToId:m.id}));}}} grouped={index>0&&visibleMessages[index-1].mine===message.mine&&(!isGroup||message.mine)&&message.createdAt-visibleMessages[index-1].createdAt<120000&&new Date(message.createdAt).toDateString()===new Date(visibleMessages[index-1].createdAt).toDateString()} showAuthor={isGroup&&!message.mine} onMenu={()=>{if(message.removed)return;setMsgAction({id:message.id,text:message.text,mine:message.mine});}} onJump={()=>{}} onRetry={()=>{}}/>{message.attachment&&<div className={message.mine?'flex flex-wrap justify-end gap-2':'flex flex-wrap justify-start gap-2'}>{message.attachment.mime==='image/gif'?(voiceUrls[message.id]?<img alt="GIF" className="max-h-60 max-w-full rounded-xl" src={voiceUrls[message.id]}/>:<Button onClick={()=>void handle.conversations().decryptAttachmentUrl(message.attachment!).then(url=>{urls.current.add(url);setVoiceUrls(old=>({...old,[message.id]:url}));}).catch(()=>setError('GIF unavailable'))}>Show GIF</Button>):null}{message.attachment.mime.startsWith('audio/')&&voiceUrls[message.id]?<VoiceClip url={voiceUrls[message.id]}/>:message.attachment.mime.startsWith('audio/')?<Button size="sm" variant="primary" onClick={()=>{void handle.conversations().decryptAttachmentUrl(message.attachment!).then(u=>{urls.current.add(u);setVoiceUrls(old=>({...old,[message.id]:u}));}).catch(r=>setError(r instanceof Error?r.message:'Decrypt failed.'));}}>Play voice note</Button>:null}<Button size="sm" variant="secondary" onClick={()=>{setError('');void handle.conversations().downloadAttachment(message.attachment!).catch(reason=>setError(reason instanceof Error?reason.message:'Decrypt failed.'));}}>Download {message.attachment.name}</Button></div>}</div>}</div>)}{!visibleMessages.length&&<p className="py-8 text-center text-sm text-ink-3">{search.trim()?'No matching messages.':'No messages yet. Say hello!'}</p>}</div>{!state.roomId&&(error||state.error)&&<Button disabled={state.busy} onClick={()=>{setError('');void (isGroup?handle.conversations().openGroup(groupRoomId,groupTitle):handle.conversations().open(peerId)).catch(reason=>setError(reason instanceof Error?reason.message:'Conversation setup unavailable.'));}}>Retry conversation setup</Button>}{(error||state.error)&&<p role="alert" className="px-4 py-2 text-sm text-danger">{error||state.error}</p>}{state.pendingSend&&<div className="space-y-2 border-t border-line p-4"><p className="text-sm text-warn">Retrying eligible sends automatically. An encrypted send has no confirmed acknowledgement. It may already have arrived. Only its ciphertext and retry metadata are stored.</p>{state.pendingSend.peerId===peerId&&state.pendingSend.roomId===state.roomId?<Button disabled={!ready} onClick={()=>{setError('');void handle.conversations().recoverPending().then(()=>setDraft(current=>current.text===lastAttempt.current?{text:''}:current)).catch(reason=>setError(reason instanceof Error?reason.message:'Encrypted retry failed.'));}}>Retry pending encrypted message</Button>:<Button disabled={state.busy} onClick={()=>navigate('/messages/'+state.pendingSend!.peerId)}>Open pending conversation</Button>}<Button variant="ghost" disabled={state.busy} onClick={()=>setForget(true)}>Forget pending retry</Button><p className="text-xs text-ink-3">Retries reuse the original ciphertext and transaction, up to three transmissions within five minutes. Expired or changed-device retries are blocked.</p></div>}<Sheet open={forget} onClose={()=>{if(!state.busy)setForget(false);}} title="Forget pending retry?" size="sm"><p className="mb-4 text-sm text-ink-3">This removes this device’s retry record. It does not recall a message accepted by the server. Inspect conversation history before sending the same content again.</p><Button disabled={state.busy} onClick={()=>{setError('');void handle.conversations().forgetPending().then(()=>{setForget(false);setDraft({text:''});}).catch(reason=>setError(reason instanceof Error?reason.message:'Retry record could not be removed.'));}}>Confirm forget retry</Button></Sheet>{recordingVoice&&<div className="flex items-center justify-between bg-ember/15 px-4 py-2 text-xs font-semibold text-ember"><span>Recording voice note…</span><Button size="sm" variant="ghost" onClick={()=>{cancelRecording();setRecordingVoice(false);}}>Cancel</Button><Button size="sm" variant="primary" onClick={()=>void toggleVoiceNote()}>Stop &amp; Send</Button></div>}<input ref={attachInputRef} type="file" className="hidden" aria-label="Attach encrypted file" onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(!f||!ready||!handle)return;setError('');void handle.conversations().sendAttachment(f,ttl).then(()=>expire(0)).catch(reason=>setError(reason instanceof Error?reason.message:'Attachment failed.'));}}/>{draft.text.trim().length>0&&<p className="px-4 py-1 text-[11px] text-ink-3">Composing encrypted message…</p>}
<Sheet open={!!editing} onClose={()=>setEditing('')} title={editing.startsWith('remove:')?'Remove from chat?':'Edit message'} size="sm">
 {editing.startsWith('remove:')?<><p className="p-2 text-sm">Updated Locat clients will hide this message. Copies and encrypted history can remain.</p><Button block disabled={!ready||!!pending||queued} onClick={()=>void command({kind:'remove',target:editing.slice(7),value:''})}>Remove from chat</Button></>:<><textarea aria-label="Edit message" className="my-3 w-full rounded-xl bg-s2 p-3" value={editText} onChange={e=>setEditText(e.target.value)}/><Button block disabled={!editText.trim()||!ready||!!pending||queued} onClick={()=>void command({kind:'edit',target:editing,value:editText})}>Save changes</Button></>}
</Sheet>
<Sheet open={!!msgAction} onClose={()=>setMsgAction(null)} title="Message options" size="sm">
 {msgAction&&(
  <div className="space-y-2">
   {!isGroup&&<>
    <div className="flex justify-center gap-2 pb-1">
     {emoji.map(em=><Button key={em} disabled={!ready||!!pending||queued} size="sm" variant="secondary" onClick={()=>void command({kind:'reaction',target:msgAction.id,value:state.messages.find(m=>m.id===msgAction.id)?.reactions?.[handle.userId]===em?'':em})}>{em}</Button>)}
    </div>
    {msgAction.mine&&<>
     {!state.messages.find(m=>m.id===msgAction.id)?.attachment&&<Button block variant="ghost" onClick={()=>{setEditing(msgAction.id);setEditText(msgAction.text||'');setMsgAction(null);}}>Edit message</Button>}
     <Button block variant="ghost" onClick={()=>{setEditing('remove:'+msgAction.id);setMsgAction(null);}}>Remove message…</Button>
    </>}
   </>}
   {msgAction.text&&<Button block variant="ghost" onClick={()=>{setReplyQuote({id:msgAction.id,authorName:msgAction.mine?'You':'Contact',excerpt:msgAction.text!.slice(0,120)});setDraft(old=>({...old,replyToId:msgAction.id}));setMsgAction(null);}}>Reply</Button>}
   {msgAction.text&&<Button block variant="ghost" onClick={()=>{setPinnedText(msgAction.id);try{localStorage.setItem('locat-pinned:'+scope,msgAction.id);}catch(err){void err;}setMsgAction(null);}}>Pin to chat</Button>}
   {msgAction.text&&<>
    <Button block variant="ghost" onClick={()=>void copyMessage(msgAction.text!,false)}>Copy</Button>
    <Button block variant="ghost" onClick={()=>void copyMessage(msgAction.text!,true)}>Copy and choose chat</Button>
   </>}
  </div>
 )}
</Sheet>
{copyStatus&&<p role="status" className="px-4 py-2 text-center text-sm text-ink">{copyStatus}</p>}
{queued&&<div role="status" className="flex items-center gap-2 p-3 text-xs">Queued on device · {queue.length}. Resumes in this chat.
 <Button size="sm" disabled={!ready} onClick={()=>{running.current='';setReload(v=>v+1);}}>Retry</Button>
 <Button size="sm" disabled={state.busy} onClick={()=>{void handle.conversations().discardQueued(queue[0]).then(()=>setReload(v=>v+1)).catch(()=>setError('Could not remove queued message.'));}}>Cancel first</Button></div>}
<Sheet open={schedule} onClose={()=>plan(false)} title="Schedule text" size="sm">
 <div className="space-y-3"><p className="text-sm">Choose a local time. On-device drafts send when this chat is open and connected.</p>
 <input type="datetime-local" aria-label="Send at" className="premium-select w-full" value={when} onChange={e=>date(e.target.value)}/>
 <Button block disabled={!ready||saving||!!views||!draft.text.trim()||!!replyQuote||!(Date.parse(when)>nowMs)} onClick={async()=>{
 const due=Date.parse(when);if(!(due>Date.now())||!state.roomId||!peerId)return;
 setSaving(true);try{await handle.conversations().enqueue(draft.text,peerId,state.roomId,due);setDraft({text:''});setReload(x=>x+1);plan(false);date('');}
 catch{setError('Schedule unavailable. Draft kept.');plan(false);}finally{setSaving(false);}
 }}>Keep draft on this device</Button>
 {!isGroup&&state.roomId&&<>
 <p className="text-xs text-ink-3">The built-in server can send while this app is closed. Schedule up to 7 days ahead. In temporary chats the delivery window starts now, including time spent waiting. The host must run. Changes to devices, permissions or storage policy can cancel delivery. No view limits or replies.</p>
 <Button block variant="secondary" disabled={!ready||saving||!!views||!draft.text.trim()||!!replyQuote||!(Date.parse(when)>nowMs+5000)} onClick={async()=>{
  const room=state.roomId;if(!room)return;
  setSaving(true);
  try{
   setRemote(await handle.conversations().serverQueue(room,{text:draft.text,due:Date.parse(when)}));
   setDraft({text:''});date('');notice('Encrypted message scheduled.');
  }catch(e){notice((e instanceof Error?e.message:'No confirmation.')+' Reopen the schedule to check before retrying.');}
  finally{setSaving(false);}
 }}>Schedule on server</Button>
 {queueNotice&&<p role="status" className="text-sm">{queueNotice}</p>}
 {remote.map(row=><Button key={row.id} block disabled={saving} onClick={async()=>{
  if(!state.roomId)return;setSaving(true);
  try{setRemote(await handle.conversations().serverQueue(state.roomId,{cancel:row.id}));notice('Cancelled.');}
  catch{notice('Could not cancel. Check whether it already sent.');}finally{setSaving(false);}
 }}>Cancel server send · {new Date(row.due).toLocaleString()}</Button>)}
 </>}
 {future.map(row=><Button key={row.id} block onClick={()=>void handle.conversations().discardQueued(row.id).then(()=>setReload(x=>x+1)).catch(()=>setError('Could not cancel'))}>Cancel · {new Date(row.due).toLocaleString()}</Button>)}</div></Sheet>
 {!!future.length&&<Button size="sm" onClick={()=>plan(true)}>Scheduled · {future.length}</Button>}
 {!!ttl&&<Button size="sm" onClick={()=>expire(0)}>Next file expires in {ttl/60} min · Cancel</Button>}
 <Sheet open={fun} title="Chat extras" onClose={()=>showFun(false)} size="sm"><div className="space-y-3">
 <div className="flex flex-wrap">{Array.from('😀😂🥹😍😎🥳😴😏😬😭😡👍👏🙏🔥🎉💙🚀').map(e=><Button key={e} variant="ghost" onClick={()=>setDraft(d=>({...d,text:d.text+e}))}>{e}</Button>)}</div>
  {!isGroup&&<><PersonalSettings peer={peerId}/><label className="block text-sm">Next file or GIF<select className="premium-select w-full" value={ttl} onChange={e=>expire(+e.target.value)}><option value={0}>Keep</option><option value={60}>Expire in 1 minute</option><option value={3600}>Expire in 1 hour</option><option value={86400}>Expire in 24 hours</option></select></label>
 <p className="text-xs text-ink-2">Requires updated embedded server. Saved copies can remain.</p><Button disabled={!ready||!!views} onClick={()=>{showFun(false);if(attachInputRef.current){attachInputRef.current.accept='image/gif';attachInputRef.current.click();}}}>Send a GIF from device</Button>
 <label className="block"><input type="checkbox" checked={!!views} onChange={e=>limitViews(e.target.checked?1:0)}/> Private text</label>
 {!!views&&<><label>Views <input className="premium-select" type="number" min={1} max={99} value={views} onChange={e=>limitViews(Math.min(99,Math.max(1,Math.floor(+e.target.value))))}/></label><p className="text-sm text-ink-2">Requires updated Android Locat. Expires in 7 days. Each request uses a view, even if interrupted. Screenshots remain possible.</p></>}
 </>}<Button block onClick={()=>showFun(false)}>Done</Button></div></Sheet>
 {!!views&&<Button size="sm" onClick={()=>limitViews(0)}>🔒 Private text · {views} views · Cancel</Button>}
 {direct?<p className="p-3 text-sm text-ember">Open Privacy &amp; storage for direct text.</p>:<Composer liveVoice replyTo={replyQuote?{id:replyQuote.id,text:replyQuote.excerpt,authorName:replyQuote.authorName,authorId:'',conversationId:state.roomId??'',mine:replyQuote.authorName==='You',createdAt:0,delivery:'sent'}:undefined} draft={draft} onDraft={setDraft} onSend={()=>void send()} onCancelContext={()=>{setReplyQuote(null);setDraft(old=>({...old,replyToId:undefined}));}} capabilities={{text:(ready||canQueue)&&!saving&&!recordingVoice&&!state.pendingSend?{enabled:true}:cannot(queued?'Waiting for connection.':recordingVoice?'Recording…':state.pendingSend?'Review the pending encrypted send first.':state.busy?'Messaging operation in progress.':conversationSendAccepted?'Wait for room synchronization.':'Conversation Send is awaiting built-browser acceptance.'),image:ready&&!isGroup&&!queued&&!recordingVoice&&!state.pendingSend?{enabled:true}:disabled,file:ready&&!isGroup&&!queued&&!recordingVoice&&!state.pendingSend?{enabled:true}:disabled,voice:!views&&ready&&!isGroup&&!queued&&!recordingVoice&&!state.pendingSend?{enabled:true}:disabled,location:disabled,gif:{enabled:true},schedule:ready&&!isGroup&&!views&&!saving?{enabled:true}:disabled,video:disabled}} onAttach={kind=>{if(kind==='gif'){showFun(true);return;}if(views){setError('Turn off private text before attaching a file.');return;}if(attachInputRef.current){attachInputRef.current.accept='';attachInputRef.current.click();}}} onSchedule={()=>plan(true)} onVoice={()=>{void toggleVoiceNote();}}/>}</section>;
}

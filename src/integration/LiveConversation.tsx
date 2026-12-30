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
 const disappearKey='locat-disappear:'+peerId;
 const [disappearMs,setDisappearMs]=useState<number>(()=>{try{return Number(localStorage.getItem(disappearKey)||'0')||0;}catch{return 0;}});
 const [nowMs,setNowMs]=useState<number>(()=>Date.now());
 useEffect(()=>{if(disappearMs<=0)return;const t=window.setInterval(()=>setNowMs(Date.now()),30000);return()=>window.clearInterval(t);},[disappearMs]);
 const [reactions,setReactions]=useState<Record<string,string[]>>(()=>{try{return JSON.parse(localStorage.getItem('locat-reactions:'+peerId)||'{}') as Record<string,string[]>;}catch{return {};}});
 const [pinnedText,setPinnedText]=useState<string>(()=>{try{return localStorage.getItem('locat-pinned:'+peerId)||'';}catch{return '';}});
 const [msgAction,setMsgAction]=useState<{id:string;text?:string;mine:boolean}|null>(null);
 const [peerProfile,setPeerProfile]=useState<{displayName?:string;username?:string;lcCode?:string}|null>(null);
 const [infoOpen,setInfoOpen]=useState(false);
 const [chatTheme,setChatTheme]=useState<string>(()=>{try{return localStorage.getItem('locat-chat-theme:'+peerId)||'ember';}catch{return 'ember';}});
 useEffect(()=>{
  if(isGroup||!user)return;
  let active=true;
  void accountRequest('/api/contacts',user.id).then((d:{contacts?:{user:{id:string;displayName:string;username:string;lcCode:string}}[]})=>{
   const found=d.contacts?.find(c=>c.user.id===peerId)?.user;
   if(active&&found)setPeerProfile(found);
  }).catch(()=>{});
  return()=>{active=false;};
 },[isGroup,user,peerId]);
 function toggleReaction(msgId:string,emoji:string){
  setReactions(old=>{
   const cur=old[msgId]??[];
   const nextList=cur.includes(emoji)?cur.filter(e=>e!==emoji):[...cur,emoji];
   const next={...old,[msgId]:nextList};
   try{localStorage.setItem('locat-reactions:'+peerId,JSON.stringify(next));}catch(err){void err;}
   return next;
  });
 }
 const [menuOpen,setMenuOpen]=useState(false),[recordingVoice,setRecordingVoice]=useState(false),[voiceUrls,setVoiceUrls]=useState<Record<string,string>>({});
 const attachInputRef=useRef<HTMLInputElement|null>(null),recorderRef=useRef<MediaRecorder|null>(null);
 async function toggleVoiceNote(){
  if(!ready||!handle)return;
  if(recordingVoice&&recorderRef.current){recorderRef.current.stop();setRecordingVoice(false);return;}
  try{
   const stream=await navigator.mediaDevices.getUserMedia({audio:true});
   const mime=MediaRecorder.isTypeSupported('audio/webm;codecs=opus')?'audio/webm;codecs=opus':'audio/webm';
   const rec=new MediaRecorder(stream,{mimeType:mime});
   const chunks:BlobPart[]=[];
   rec.ondataavailable=e=>{if(e.data.size>0)chunks.push(e.data);};
   rec.onstop=()=>{
    stream.getTracks().forEach(t=>t.stop());
    const blob=new Blob(chunks,{type:mime});
    if(blob.size>0)void handle.conversations().sendAttachment(new File([blob],`voice-note-${Date.now()}.webm`,{type:mime})).catch(r=>setError(r instanceof Error?r.message:'Voice note failed.'));
   };
   recorderRef.current=rec;rec.start();setRecordingVoice(true);
  }catch(reason){setError(reason instanceof Error?reason.message:'Microphone access denied.');}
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
 const lastMessage=state.messages.at(-1);
 useEffect(()=>{
  const node=log.current;
  if(node&&!search.trim()&&(follow.current||lastMessage?.mine))node.scrollTop=node.scrollHeight;
 },[lastMessage?.id,lastMessage?.mine,search]);
 if(!handle||handle.closed)return <div className="space-y-4 p-6"><Button onClick={()=>navigate('/messages')}>Back to contacts</Button><StateView kind="locked" title="Start messaging in Settings" body="Bind and verify this browser, then choose Keep messaging active. Reopening retains its stored crypto keys."/><Button onClick={()=>navigate('/settings')}>Messaging device setup</Button></div>;
 const disabled=cannot('This option is not integrated with encrypted conversations.');
 const ready=conversationSendAccepted&&!state.busy&&!!state.roomReady&&!!state.roomId&&['PREPARED','SYNCING'].includes(state.transport);
 async function send(){if(!ready||!handle)return;setError('');const body=replyQuote?`> ${replyQuote.authorName}: ${replyQuote.excerpt.slice(0,120)}\n\n${draft.text}`:draft.text;try{if(isGroup)await handle.conversations().sendGroupText(groupRoomId,body);else await handle.conversations().send(body);setDraft({text:''});setReplyQuote(null);}catch(reason){setError(reason instanceof Error?reason.message:'Send not confirmed.');}}
 function exportDecrypted(){const payload={exportedAt:new Date().toISOString(),roomId:state.roomId??null,peer:state.peer?.matrixUserId??null,messages:state.messages.filter(m=>!m.failed).map(m=>({id:m.id,mine:m.mine,text:m.text??'',createdAt:m.createdAt}))};const url=URL.createObjectURL(new Blob([JSON.stringify(payload,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download=`locat-chat-${peerId.slice(0,8)}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);}
 const activeMessages=disappearMs>0?state.messages.filter(m=>nowMs-m.createdAt<disappearMs):state.messages;
 const visibleMessages=search.trim()?activeMessages.filter(m=>!m.failed&&(m.text??'').toLowerCase().includes(search.trim().toLowerCase())):activeMessages;
 function startCall(kind:'audio'|'video'){if(!user||isGroup)return;onCall?.({calleeId:peerId,kind});}
 async function contactAction(path:string,payload:object){if(!user)return;try{await accountRequest(path,user.id,payload);setMenuOpen(false);navigate('/messages');}catch(reason){setError(reason instanceof Error?reason.message:'Action failed.');}}
 const chatTitle=isGroup?groupTitle:(peerProfile?.displayName||'Contact');
 const themeBg=chatTheme==='midnight'?'bg-gradient-to-b from-[#0b1324] via-[#090d16] to-canvas':chatTheme==='forest'?'bg-gradient-to-b from-[#0b1912] via-[#09110d] to-canvas':chatTheme==='violet'?'bg-gradient-to-b from-[#170e24] via-[#0e0a15] to-canvas':'mesh';
 return <section className="flex h-full min-h-0 flex-col bg-canvas [--ember:13_114_92] [--ember-ink:255_255_255]" data-testid="live-conversation"><header className="space-y-2 border-b border-line p-3.5"><div className="flex items-center gap-2"><IconButton icon={ArrowLeft} label="Back to chats" size="sm" onClick={()=>navigate('/messages')}/><button type="button" onClick={()=>setInfoOpen(true)} className="flex min-w-0 flex-1 items-center gap-2.5 text-left"><Avatar name={chatTitle||'L'} size={36} /><div className="min-w-0 flex-1"><h1 className="truncate text-sm font-bold">{chatTitle}</h1><p role="status" className="truncate text-xs text-ink-3">{state.roomReady&&['SYNCING','PREPARED'].includes(state.transport)?'Connected':'Sync: '+state.transport}</p></div></button><IconButton icon={Phone} label="Voice call" size="sm" disabledReason={isGroup?'Direct calls require an individual contact.':undefined} onClick={()=>void startCall('audio')} /><IconButton icon={Video} label="Video call" size="sm" disabledReason={isGroup?'Direct calls require an individual contact.':undefined} onClick={()=>void startCall('video')} /><IconButton icon={Search} label="Search conversation" size="sm" onClick={()=>{setSearchOpen(v=>!v);setSearch('');}}/><IconButton icon={MoreVertical} label="Chat options" size="sm" onClick={()=>setMenuOpen(true)} /></div>{searchOpen&&<SearchField value={search} onChange={setSearch} placeholder="Search messages"/>}{pinnedText&&<div className="flex items-center justify-between gap-2 rounded-xl bg-ember/10 px-3 py-1.5 text-xs"><span className="min-w-0 truncate text-ember font-semibold">Pinned: {pinnedText}</span><button type="button" onClick={()=>{setPinnedText('');try{localStorage.removeItem('locat-pinned:'+peerId);}catch(err){void err;}}} className="text-[11px] text-ink-3 hover:text-ink">Unpin</button></div>}<Sheet open={infoOpen} onClose={()=>setInfoOpen(false)} title={chatTitle} size="sm"><div className="space-y-3 text-sm"><div className="flex items-center gap-3"><Avatar name={chatTitle||'L'} size={48} /><div><p className="font-bold">{chatTitle}</p>{peerProfile?.username&&<p className="font-mono text-xs text-ink-3">@{peerProfile.username} · {peerProfile.lcCode}</p>}</div></div><p className="text-xs text-ink-3">End-to-end encrypted via Locat Matrix.</p><Button block variant="secondary" onClick={()=>{setInfoOpen(false);navigate('/messages');}}>All chats</Button></div></Sheet><Sheet open={menuOpen} onClose={()=>setMenuOpen(false)} title="Chat options" size="sm"><div className="space-y-2"><label className="block text-xs font-semibold text-ink-2">Chat theme<select className="premium-select mt-1 w-full" value={chatTheme} onChange={e=>{setChatTheme(e.target.value);try{localStorage.setItem('locat-chat-theme:'+peerId,e.target.value);}catch(err){void err;}}}><option value="ember">Obsidian Ember</option><option value="midnight">Midnight Blue</option><option value="forest">Emerald Forest</option><option value="violet">Royal Violet</option></select></label><label className="block text-xs font-semibold text-ink-2">Disappearing messages<select className="premium-select mt-1 w-full" value={disappearMs} onChange={e=>{const v=Number(e.target.value);setDisappearMs(v);setNowMs(Date.now());try{localStorage.setItem(disappearKey,String(v));}catch(err){void err;}}}><option value={0}>Off</option><option value={3600000}>1 hour</option><option value={86400000}>24 hours</option><option value={604800000}>7 days</option></select></label><Button block variant="secondary" disabled={!state.messages.some(m=>!m.failed)} onClick={()=>{setMenuOpen(false);exportDecrypted();}}>Export decrypted chat</Button>{!isGroup&&<><Button block variant="ghost" onClick={()=>void contactAction('/api/contacts/remove',{userId:peerId})}>Remove contact</Button><Button block variant="danger" onClick={()=>void contactAction('/api/contacts/block',{userId:peerId,blocked:true})}>Block contact</Button></>}</div></Sheet></header><div ref={log} onScroll={e=>{const node=e.currentTarget;follow.current=node.scrollHeight-node.scrollTop-node.clientHeight<90;}} role="log" aria-label="Messages" className={`min-h-0 flex-1 overflow-y-auto p-4 ${themeBg}`}>{state.historyAvailable&&<div className="mb-4 text-center"><Button size="sm" variant="ghost" disabled={!ready} onClick={()=>{setError('');void handle.conversations().loadOlder().catch(reason=>setError(reason instanceof Error?reason.message:'Older history unavailable.'));}}>Load older messages</Button></div>}{visibleMessages.map((message,index)=><div key={message.id} className="mb-0.5">
 {(!index||new Date(message.createdAt).toDateString()!==new Date(visibleMessages[index-1].createdAt).toDateString())&&
 <div className="my-4 text-center"><time className="rounded-lg bg-s2 px-3 py-1 text-xs text-ink-2">{new Date(message.createdAt).toLocaleDateString(undefined,{day:'numeric',month:'short',year:'numeric'})}</time></div>}
 {message.failed?<p key={message.id} role="status" className="text-sm text-warn">Message could not be decrypted on this device. Check device verification and history keys in Settings.</p>:<div key={message.id} className="space-y-1"><MessageBubble m={{id:message.id,conversationId:state.roomId!,authorId:message.mine?handle.userId:(state.peer?.matrixUserId??message.senderName??'member'),authorName:message.mine?'You':(isGroup?(message.senderName??'Member'):'Contact'),mine:message.mine,text:message.text,createdAt:message.createdAt,delivery:'sent'}} grouped={index>0&&visibleMessages[index-1].mine===message.mine&&(!isGroup||message.mine)&&message.createdAt-visibleMessages[index-1].createdAt<120000&&new Date(message.createdAt).toDateString()===new Date(visibleMessages[index-1].createdAt).toDateString()} showAuthor={isGroup&&!message.mine} onMenu={()=>{setMsgAction({id:message.id,text:message.text,mine:message.mine});}} onJump={()=>{}} onRetry={()=>{}}/>{(reactions[message.id]?.length??0)>0&&<div className={message.mine?'flex flex-wrap justify-end gap-1':'flex flex-wrap justify-start gap-1'}>{reactions[message.id].map(em=><button key={em} type="button" onClick={()=>toggleReaction(message.id,em)} className="rounded-full bg-s2 px-2 py-0.5 text-xs hairline">{em}</button>)}</div>}{message.attachment&&<div className={message.mine?'flex flex-wrap justify-end gap-2':'flex flex-wrap justify-start gap-2'}>{message.attachment.mime.startsWith('audio/')&&voiceUrls[message.id]?<audio controls src={voiceUrls[message.id]} className="h-9 max-w-[240px]"/>:message.attachment.mime.startsWith('audio/')?<Button size="sm" variant="primary" onClick={()=>{void handle.conversations().decryptAttachmentUrl(message.attachment!).then(u=>setVoiceUrls(old=>({...old,[message.id]:u}))).catch(r=>setError(r instanceof Error?r.message:'Decrypt failed.'));}}>Play voice note</Button>:null}<Button size="sm" variant="secondary" onClick={()=>{setError('');void handle.conversations().downloadAttachment(message.attachment!).catch(reason=>setError(reason instanceof Error?reason.message:'Decrypt failed.'));}}>Download {message.attachment.name}</Button></div>}</div>}</div>)}{!visibleMessages.length&&<p className="py-8 text-center text-sm text-ink-3">{search.trim()?'No matching messages.':'No messages yet. Say hello!'}</p>}</div>{!state.roomId&&(error||state.error)&&<Button disabled={state.busy} onClick={()=>{setError('');void (isGroup?handle.conversations().openGroup(groupRoomId,groupTitle):handle.conversations().open(peerId)).catch(reason=>setError(reason instanceof Error?reason.message:'Conversation setup unavailable.'));}}>Retry conversation setup</Button>}{(error||state.error)&&<p role="alert" className="px-4 py-2 text-sm text-danger">{error||state.error}</p>}{state.pendingSend&&<div className="space-y-2 border-t border-line p-4"><p className="text-sm text-warn">An encrypted send has no confirmed acknowledgement. It may already have arrived. Only its ciphertext and retry metadata are stored.</p>{state.pendingSend.peerId===peerId&&state.pendingSend.roomId===state.roomId?<Button disabled={!ready} onClick={()=>{setError('');void handle.conversations().recoverPending().then(()=>setDraft({text:''})).catch(reason=>setError(reason instanceof Error?reason.message:'Encrypted retry failed.'));}}>Retry pending encrypted message</Button>:<Button disabled={state.busy} onClick={()=>navigate('/messages/'+state.pendingSend!.peerId)}>Open pending conversation</Button>}<Button variant="ghost" disabled={state.busy} onClick={()=>setForget(true)}>Forget pending retry</Button><p className="text-xs text-ink-3">Retries reuse the original ciphertext and transaction, up to three transmissions within five minutes. Expired or changed-device retries are blocked.</p></div>}<Sheet open={forget} onClose={()=>{if(!state.busy)setForget(false);}} title="Forget pending retry?" size="sm"><p className="mb-4 text-sm text-ink-3">This removes this device’s retry record. It does not recall a message accepted by the server. Inspect conversation history before sending the same content again.</p><Button disabled={state.busy} onClick={()=>{setError('');void handle.conversations().forgetPending().then(()=>{setForget(false);setDraft({text:''});}).catch(reason=>setError(reason instanceof Error?reason.message:'Retry record could not be removed.'));}}>Confirm forget retry</Button></Sheet>{recordingVoice&&<div className="flex items-center justify-between bg-ember/15 px-4 py-2 text-xs font-semibold text-ember"><span>Recording voice note…</span><Button size="sm" variant="primary" onClick={()=>void toggleVoiceNote()}>Stop &amp; Send</Button></div>}<input ref={attachInputRef} type="file" className="hidden" aria-label="Attach encrypted file" onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(!f||!ready||!handle)return;setError('');void handle.conversations().sendAttachment(f).catch(reason=>setError(reason instanceof Error?reason.message:'Attachment failed.'));}}/>{draft.text.trim().length>0&&<p className="px-4 py-1 text-[11px] text-ink-3">Composing encrypted message…</p>}
<Sheet open={!!msgAction} onClose={()=>setMsgAction(null)} title="Message options" size="sm">
 {msgAction&&(
  <div className="space-y-2">
   <div className="flex justify-center gap-2 pb-1">
    {['👍','❤️','😂','🔥'].map(em=><Button key={em} size="sm" variant="secondary" onClick={()=>{toggleReaction(msgAction.id,em);setMsgAction(null);}}>{em}</Button>)}
   </div>
   {msgAction.text&&<Button block variant="ghost" onClick={()=>{setReplyQuote({id:msgAction.id,authorName:msgAction.mine?'You':'Contact',excerpt:msgAction.text!.slice(0,120)});setDraft(old=>({...old,replyToId:msgAction.id}));setMsgAction(null);}}>Reply</Button>}
   {msgAction.text&&<Button block variant="ghost" onClick={()=>{setPinnedText(msgAction.text!.slice(0,120));try{localStorage.setItem('locat-pinned:'+peerId,msgAction.text!.slice(0,120));}catch(err){void err;}setMsgAction(null);}}>Pin to chat</Button>}
   {msgAction.text&&<>
    <Button block variant="ghost" onClick={()=>void copyMessage(msgAction.text!,false)}>Copy</Button>
    <Button block variant="ghost" onClick={()=>void copyMessage(msgAction.text!,true)}>Copy and choose chat</Button>
   </>}
  </div>
 )}
</Sheet>
{copyStatus&&<p role="status" className="px-4 py-2 text-center text-sm text-ink">{copyStatus}</p>}
<Composer draft={draft} onDraft={setDraft} onSend={()=>void send()} onCancelContext={()=>{setReplyQuote(null);setDraft(old=>({...old,replyToId:undefined}));}} capabilities={{text:ready&&!state.pendingSend?{enabled:true}:cannot(state.pendingSend?'Review the pending encrypted send first.':state.busy?'Messaging operation in progress.':conversationSendAccepted?'Wait for room synchronization.':'Conversation Send is awaiting built-browser acceptance.'),image:ready&&!state.pendingSend?{enabled:true}:disabled,file:ready&&!state.pendingSend?{enabled:true}:disabled,voice:ready&&!state.pendingSend?{enabled:true}:disabled,location:disabled,gif:disabled,schedule:disabled,video:disabled}} onAttach={()=>{attachInputRef.current?.click();}} onSchedule={()=>{}} onVoice={()=>{void toggleVoiceNote();}}/></section>;
}

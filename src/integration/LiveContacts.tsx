import {chatPrefs,prefKey,type ChatPreference} from './chatPreferences';
import {LiveConversation} from './LiveConversation';
import {LiveCallsPanel} from './LiveCallsPanel';
import {useMatrixOwner} from './matrixOwnerContext';
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Screen } from "../layouts/Screen";
import {ChevronRight, MoreVertical, Users} from 'lucide-react';
import {Avatar, Button, Badge, IconButton, InfoTip, SearchField, Sheet, StateView, TextField} from '../ui';
type User = { id: string; username: string; displayName: string; lcCode: string };
type Contact = { user: User; status: "pending" | "accepted"; direction: "incoming" | "outgoing" };
import {useSession} from '../app/session';
import {useNavigate,useLocation} from 'react-router';
import {accountRequest} from './accountRequest';
export function LiveContacts(){const {user}=useSession();return user?<OwnedContacts key={user.id} accountId={user.id}/>:<Screen title="Messages" subtitle="Contacts and friend requests"><StateView kind="offline" title="Sign in to manage contacts" body="Local mode cannot authorize account discovery or friend requests."/></Screen>;}
function OwnedContacts({accountId}:{accountId:string}){
  const navigate=useNavigate(),location=useLocation();const owner=useMatrixOwner();
  const [removing,setRemoving]=useState<User|null>(null),[contacts,setContacts]=useState<Contact[]>([]),[blocked,setBlocked]=useState<User[]>([]),[query,setQuery]=useState(''),[users,setUsers]=useState<User[]>([]),[error,setError]=useState(''),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[searching,setSearching]=useState(false);
  const [groups,setGroups]=useState<{roomId:string;name:string;memberCount:number}[]>([]),[groupSheet,setGroupSheet]=useState(false),[groupName,setGroupName]=useState(''),[groupMembers,setGroupMembers]=useState<string[]>([]),[menuSheet,setMenuSheet]=useState(false);
  type CallHistoryRow = {id:string;callerId:string;calleeId:string;kind:'audio'|'video';status:string;createdAt:number};
  const [callHistory,setCallHistory]=useState<CallHistoryRow[]|null>(null);
  const [pendingCall,startCall]=useState<{calleeId:string;kind:'audio'|'video'}|null>(null);
  const clearPendingCall=useCallback(()=>startCall(null),[]);
  function toggleCallHistory(){
   if(callHistory!==null){setCallHistory(null);return;}
   void fetch('/api/calls',{credentials:'same-origin'}).then(r=>r.ok?r.json() as Promise<{calls?:CallHistoryRow[];history?:CallHistoryRow[]}>:null).then(d=>{const rows=d?.history??d?.calls;setCallHistory(Array.isArray(rows)?rows.slice(0,8):[]);}).catch(()=>{setCallHistory([]);});
  }
  const segment=location.pathname.split('/')[2]??'';
  let peerId=segment;
  try{peerId=decodeURIComponent(segment);}catch{/* malformed links cannot match a contact */}
  const [tab,setTab]=useState<'Archived'|'All'|'Friends'|'Groups'|'Requests'>('All');
  const [filter,setFilter]=useState(''),[status,setStatus]=useState('Connecting…');
  const [activity,setActivity]=useState<Record<string,number>>({});
  const [retry,setRetry]=useState(0),lastRetry=useRef(0);
  const handle=owner?.handle;
  const folderKey='locat:folders:v1:'+accountId;
  const [folder,setFolder]=useState(''),[custom,setCustom]=useState('');
  const [labels,setLabels]=useState<Record<string,string>>(()=>{
    try{return Object.fromEntries(Object.entries(JSON.parse(localStorage.getItem(folderKey)||'{}')).filter(([,v])=>typeof v==='string')) as Record<string,string>;}catch{return {};}
  });
  const folders=[...new Set(['Personal','Family','Work',...Object.values(labels)])];
  const [unread,setUnread]=useState<string[]>([]);
  function assign(id:string,name:string){
    const next={...labels};
    if(name)next[id]=name;else delete next[id];
    try{localStorage.setItem(folderKey,JSON.stringify(next));setLabels(next);setOptions(null);setCustom('');setFolder('');}
    catch{setError('Could not save folder.');}
  }
  const inThread=!!peerId;
  useEffect(()=>{
    let active=true,loadingIndex=false,failed=false;
    let direct:{peerId:string;roomId:string}[]=[];
    function update(){
      if(!active||!handle)return;
      const sync=handle.syncStatus();
      setStatus(failed?'Sync unavailable':sync==='SYNCING'||sync==='PREPARED'?'Connected':sync==='ERROR'?'Reconnecting…':'Connecting…');
      const next=Object.fromEntries(direct.map(row=>[row.peerId,handle.activity(row.roomId)]));
      const unseen=direct.filter(row=>{
        const stamp=handle.activity(row.roomId,true);
        const key=folderKey+':seen:'+row.peerId;
        try{
          if(row.peerId===peerId&&document.visibilityState==='visible'&&stamp)localStorage.setItem(key,String(stamp));
          return stamp>Number(localStorage.getItem(key)||0);
        }catch{return false;}
      }).map(row=>row.peerId);
      setUnread(old=>old.join()===unseen.join()?old:unseen);
      setActivity(old=>JSON.stringify(old)===JSON.stringify(next)?old:next);
    }
    async function refreshIndex(){
      if(!active||!handle||loadingIndex)return;
      loadingIndex=true;
      try{
        const index=await handle.listInbox();
        if(!active)return;
        direct=index.direct;
        setGroups(index.groups);
        failed=false;
      }catch{failed=true;direct=[];if(active)setGroups([]);}
      finally{loadingIndex=false;update();}
    }
    void Promise.resolve().then(()=>{
      if(!active)return;
      if(!handle){setGroups([]);setActivity({});return;}
      const force=retry!==lastRetry.current;
      lastRetry.current=retry;
      if(!inThread||force)void handle.startInbox(force).catch(()=>{if(active)setStatus('Sync unavailable');});
      void refreshIndex();
    });
    const tick=setInterval(update,2000),indexTimer=setInterval(refreshIndex,30000);
    window.addEventListener('focus',refreshIndex);
    return()=>{active=false;clearInterval(tick);clearInterval(indexTimer);window.removeEventListener('focus',refreshIndex);};
  },[handle,inThread,retry,folderKey,peerId]);
  const lifetime=useRef(new AbortController()),listControl=useRef<AbortController|null>(null),searchControl=useRef<AbortController|null>(null),listGeneration=useRef(0),searchGeneration=useRef(0),operationBusy=useRef(false);
  const api=useCallback((path:string,payload?:object,signal?:AbortSignal)=>accountRequest(path,accountId,payload,signal?AbortSignal.any([lifetime.current.signal,signal]):lifetime.current.signal),[accountId]);
  const refresh=useCallback(async()=>{
    listControl.current?.abort();const control=new AbortController(),version=++listGeneration.current;listControl.current=control;setLoading(true);setError('');
    try{const data=await api('/api/contacts',undefined,control.signal);if(version!==listGeneration.current||lifetime.current.signal.aborted)return;setContacts(data.contacts);setBlocked(data.blocked);}
    catch(reason){if(version===listGeneration.current&&!lifetime.current.signal.aborted)setError(reason instanceof Error?reason.message:'Contacts could not be loaded');}
    finally{if(version===listGeneration.current&&!lifetime.current.signal.aborted){setLoading(false);listControl.current=null;}}
  },[api]);
  const invalidate=useCallback(()=>{listControl.current?.abort();searchControl.current?.abort();listGeneration.current++;searchGeneration.current++;},[]);
  useEffect(()=>{const control=new AbortController();lifetime.current=control;let active=true;void Promise.resolve().then(()=>{if(active)void refresh();});return()=>{active=false;control.abort();invalidate();};},[refresh,invalidate]);
  async function operation(path:string,payload?:object){
    if(operationBusy.current||lifetime.current.signal.aborted)return false;operationBusy.current=true;setBusy(true);setError('');searchGeneration.current++;searchControl.current?.abort();setSearching(false);setUsers([]);listGeneration.current++;listControl.current?.abort();setLoading(false);
    try{await api(path,payload);if(lifetime.current.signal.aborted)return false;await refresh();return !lifetime.current.signal.aborted;}catch(reason){if(!lifetime.current.signal.aborted)setError(reason instanceof Error?reason.message:'Request failed');return false;}finally{operationBusy.current=false;if(!lifetime.current.signal.aborted)setBusy(false);}
  }
  function search(event:FormEvent){event.preventDefault();if(operationBusy.current)return;searchControl.current?.abort();const control=new AbortController(),version=++searchGeneration.current;searchControl.current=control;setError('');setUsers([]);const value=query.trim();if(!value){setSearching(false);return;}setSearching(true);
    void api('/api/users/search?q='+encodeURIComponent(value),undefined,control.signal).then(data=>{if(version===searchGeneration.current&&!lifetime.current.signal.aborted)setUsers(data.users);}).catch(reason=>{if(version===searchGeneration.current&&!lifetime.current.signal.aborted)setError(reason instanceof Error?reason.message:'Discovery failed');}).finally(()=>{if(version===searchGeneration.current&&!lifetime.current.signal.aborted){setSearching(false);searchControl.current=null;}});
  }
  const [prefs,setPrefs]=useState(()=>chatPrefs(accountId));
  const [options,setOptions]=useState<User|null>(null);
  function toggle(id:string,key:ChatPreference){
    const next={...prefs,[id]:{...prefs[id],[key]:!prefs[id]?.[key]}};
    try{localStorage.setItem(prefKey(accountId),JSON.stringify(next));setPrefs(next);if(key==='muted'&&handle?.phoneAlerts)void handle.phoneAlerts(true).catch(()=>setError('Phone alert settings could not sync.'));}
    catch{setError('Could not save chat options on this device.');}
    setOptions(null);
  }
  const matches=(value:string)=>value.toLowerCase().includes(filter.trim().toLowerCase());
  const visibleGroups=folder||tab==='Archived'||tab==='Requests'||tab==='Friends'?[]:groups.filter(g=>matches(g.name));
  const shown=contacts.filter(c=>(!folder||(folder==="Unread"?unread.includes(c.user.id):labels[c.user.id]===folder))&&(tab==='Archived')===(c.status==='accepted'&&!!prefs[c.user.id]?.archived)&&tab!=='Groups'&&(tab!=='Friends'||c.status==='accepted')&&(tab!=='Requests'||c.status==='pending')&&matches([c.user.displayName,c.user.username,c.user.lcCode].join(' ')))
    .sort((a,b)=>Number(!!prefs[b.user.id]?.pinned)-Number(!!prefs[a.user.id]?.pinned)||(activity[b.user.id]||0)-(activity[a.user.id]||0));
  const acceptedContacts=contacts.filter(c=>c.status==='accepted');
  return <div className="flex h-full min-h-0 min-w-0 flex-col">
    <LiveCallsPanel accountId={accountId} contacts={contacts.map(c=>({id:c.user.id,displayName:c.user.displayName}))} pendingStart={pendingCall} onClearPendingStart={clearPendingCall} showHistory={false}/>
    <div className="flex min-h-0 min-w-0 flex-1">
    <aside className={`h-full min-w-0 w-full lg:block lg:w-[35%] lg:min-w-[320px] lg:max-w-[430px] lg:border-r lg:border-line ${peerId?'hidden':''}`}>
    <Screen title="Chats" subtitle={handle?status:'Messaging off'} actions={<div className="flex items-center gap-1"><InfoTip title="Private Messages" body="Search by username or LC code, choose a contact, or open the 3-dots menu for groups, calls, and settings." /><IconButton icon={MoreVertical} label="Chat menu" onClick={()=>setMenuSheet(true)} /></div>}>
    <div className="space-y-3">
      {handle&&status!=='Connected'&&<Button size="sm" variant="ghost" onClick={()=>setRetry(v=>v+1)}>Retry sync</Button>}
      <SearchField value={filter} onChange={setFilter} placeholder="Search chats"/>
      <div className="flex flex-wrap gap-1" role="group" aria-label="Filter chats">
        {(['All','Friends','Groups','Requests','Archived'] as const).map(item=><button key={item} type="button" aria-pressed={tab===item}
          className={`rounded-full px-2.5 py-2 text-xs font-semibold ${tab===item?'bg-ember text-black':'bg-s2 text-ink-2'}`}
          onClick={()=>{setTab(item);setFolder("");}}>{item}</button>)}
      </div>
      <details>
        <summary className="cursor-pointer text-sm text-ember">Direct chat folders · {folder||'All'} · {unread.length} unread</summary>
        <div className="flex flex-wrap gap-1 py-2">{['','Unread',...folders].map(name=>
          <Button key={name} size="sm" variant="ghost" onClick={()=>{setFolder(name);setTab('Friends');}}>{name||'All folders'}</Button>)}</div>
      </details>
      <Sheet open={!!options} onClose={()=>setOptions(null)} title={options?.displayName||'Chat options'} size="sm">
        {options&&<div className="space-y-2">
          <details><summary className="cursor-pointer text-ember">Folder · {labels[options.id]||'Unfiled'}</summary>
            <div className="flex flex-wrap gap-1">{['',...folders].map(name=><Button key={name} size="sm" variant="ghost" onClick={()=>assign(options.id,name)}>{name||'Remove from folder'}</Button>)}</div>
            <TextField label="Custom folder" value={custom} maxLength={28} onChange={e=>setCustom(e.target.value)}/>
            <Button disabled={!custom.trim()||custom.trim().toLowerCase()==='unread'} onClick={()=>assign(options.id,custom.trim())}>Move chat</Button>
          </details>
          {(['pinned','muted','archived'] as const).map(key=><Button key={key} block variant="ghost" onClick={()=>toggle(options.id,key)}>{({pinned:['Pin chat','Unpin chat'],muted:['Mute messages','Unmute messages'],archived:['Archive chat','Unarchive chat']})[key][Number(!!prefs[options.id]?.[key])]}</Button>)}
        </div>}
      </Sheet>
      <Sheet open={menuSheet} onClose={()=>setMenuSheet(false)} title="Messages menu" size="sm">
        <div className="space-y-2">
          {owner?.handle&&acceptedContacts.length>=2&&<Button block variant="secondary" icon={Users} onClick={()=>{setMenuSheet(false);setGroupName('');setGroupMembers([]);setGroupSheet(true);}}>New encrypted group</Button>}
          <Button block variant="ghost" onClick={()=>{setMenuSheet(false);toggleCallHistory();}}>Call manager &amp; recent calls</Button>
          <Button block variant="ghost" disabled={busy||loading} onClick={()=>{setMenuSheet(false);void refresh();}}>Refresh contacts</Button>
          <Button block variant="ghost" onClick={()=>{setMenuSheet(false);navigate('/settings');}}>Messaging &amp; security settings</Button>
        </div>
      </Sheet>
      {owner?.restoring&&<p role="status">Reopening messaging…</p>}
      {!owner?.restoring&&!owner?.handle && (
        <div className="flex items-center justify-between gap-3 rounded-2xl px-4 py-3 surface-card"><span className="text-xs font-medium text-ink-2">{owner?.resumeError||'Encrypted messaging is off'}</span><Button size="sm" variant="primary" className="shrink-0" onClick={()=>navigate('/settings')}>Enable</Button></div>
      )}

<details><summary className="cursor-pointer py-2 text-sm font-semibold text-ember">Add a contact</summary>      <form onSubmit={search} className="flex flex-wrap gap-2"><SearchField className="min-w-0 flex-1" value={query} onChange={setQuery} placeholder="Exact username or LC code" /><Button variant="primary" type="submit" aria-label="Find contact" className="shrink-0" disabled={busy}>Find</Button></form></details>
      {error && <p className="rounded-xl bg-danger/10 px-4 py-3 text-sm text-danger hairline" role="alert">{error}</p>}
      {users.map(user => <div key={user.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl p-3.5 surface-card"><span className="text-sm font-semibold">{user.displayName} · <span className="font-mono text-xs text-ink-3">{user.username ? "@" + user.username : user.lcCode}</span></span><Button size="sm" variant="primary" disabled={busy} onClick={() => void operation("/api/contacts/request", { userId: user.id })}>Add</Button></div>)}
      {loading&&<p role="status" className="py-6 text-center text-sm text-ink-3">Loading chats…</p>}{searching&&<p role="status" className="text-sm text-ink-3">Finding accounts…</p>}
      {!loading&&!filter.trim()&&tab==="All"&&!contacts.length&&!groups.length && <StateView kind="empty" title="No chats yet" body="Find someone by username or LC code above." />}
      {callHistory !== null && (
        <div className="space-y-2">
          <h2 className="text-xs font-bold uppercase tracking-[0.14em] text-ink-3">Recent Calls</h2>
          {callHistory.length === 0 ? (
            <p className="rounded-xl bg-s1/80 px-3 py-2 text-xs text-ink-3 hairline">No recent or missed calls.</p>
          ) : (
            <div className="space-y-1.5">
              {callHistory.map(call => {
                const peerId = call.callerId === accountId ? call.calleeId : call.callerId;
                const contactName = contacts.find(c => c.user.id === peerId)?.user.displayName ?? peerId.slice(0, 8);
                const missed = call.calleeId === accountId && (call.status === 'missed' || call.status === 'rejected' || call.status === 'ringing');
                return (
                  <div key={call.id} className="flex items-center justify-between gap-2 rounded-xl bg-s1/80 px-3 py-2 text-xs hairline">
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-ink">{contactName}</p>
                      <p className={missed ? "text-danger" : "text-ink-3"}>
                        {missed ? "Missed" : call.callerId === accountId ? "Outgoing" : "Incoming"} {call.kind} · {new Date(call.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </p>
                    </div>
                    <Button size="sm" variant="secondary" onClick={() => startCall({calleeId:peerId,kind:call.kind})}>Call back</Button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
      {visibleGroups.length > 0 && (
        <div className="space-y-2">
          <h2 className="text-xs font-bold uppercase tracking-[0.14em] text-ink-3">Encrypted Groups</h2>
          {visibleGroups.map(g => (
            <button
              key={g.roomId}
              type="button"
              onClick={() => navigate('/messages/' + encodeURIComponent('group:' + g.roomId) + '?name=' + encodeURIComponent(g.name))}
              className="flex w-full items-center gap-3 rounded-2xl p-3.5 text-left surface-card surface-card-interactive"
            >
              <div className="grid size-11 shrink-0 place-items-center rounded-full bg-ember/15 text-ember"><Users className="size-5" aria-hidden /></div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] font-bold text-ink">{g.name}</p>
                <p className="text-xs text-ink-3">{g.memberCount} members · E2EE</p>
              </div>
              <Badge tone="ember">Group</Badge>
            </button>
          ))}
        </div>
      )}
      {!loading&&(folder||filter.trim()||tab!=='All')&&!shown.length&&!visibleGroups.length&&<p role="status">No matching chats</p>}
      <div className="space-y-2">{shown.map(contact => {
        const accepted = contact.status === "accepted";
        return (
          <div key={contact.user.id} className={`flex items-center gap-2 border-b border-line px-2 py-3 hover:bg-s2 ${peerId===contact.user.id?"bg-s2":""}`}>
            <button
              type="button"
              disabled={!accepted || busy}
              onClick={() => { if (accepted) navigate('/messages/' + contact.user.id); }}
              className="flex min-w-0 flex-1 items-center gap-3 text-left disabled:cursor-default"
            >
              <Avatar name={contact.user.displayName} size={44}  />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] font-bold text-ink">{contact.user.displayName}{prefs[contact.user.id]?.pinned&&' · Pinned'}{prefs[contact.user.id]?.muted&&' · Muted'}</p>
                <p className="truncate font-mono text-xs text-ink-3">{activity[contact.user.id] ? "Encrypted message" : contact.user.username ? "@" + contact.user.username : contact.user.lcCode}</p>
              </div>
            </button>
            {contact.status === "pending" && contact.direction === "incoming" && (
              <div className="flex shrink-0 gap-1.5">
                <Button size="sm" variant="primary" disabled={busy} onClick={() => void operation("/api/contacts/respond", { userId: contact.user.id, accept: true })}>Accept</Button>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => void operation("/api/contacts/respond", { userId: contact.user.id, accept: false })}>Decline</Button>
              </div>
            )}
            {contact.status === "pending" && contact.direction === "outgoing" && (
              <div className="flex shrink-0 items-center gap-2">
                <Badge tone="ember">{`${contact.direction} request`}</Badge>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => void operation("/api/contacts/cancel", { userId: contact.user.id })}>Cancel</Button>
              </div>
            )}
            {accepted&&<IconButton icon={MoreVertical} label={'Options for '+contact.user.displayName} onClick={()=>setOptions(contact.user)}/>}
            {accepted && (
              <button
                type="button"
                aria-label={`Open chat with ${contact.user.displayName}`}
                onClick={() => navigate('/messages/' + contact.user.id)}
                className="grid h-8 shrink-0 place-items-center rounded-full text-ink-3 hover:bg-s3 hover:text-ink"
              >
                {activity[contact.user.id]?<time className="text-xs">{new Date(activity[contact.user.id]).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})}</time>:<ChevronRight className="size-4" aria-hidden />}
              </button>
            )}
          </div>
        );
      })}</div>
      {blocked.length > 0 && <><h2 className="pt-2 text-xs font-bold uppercase tracking-[0.14em] text-ink-3">Blocked accounts</h2>{blocked.map(user => <div key={user.id} className="flex items-center justify-between rounded-2xl p-4 surface-card"><span className="font-mono text-sm">{user.username ? "@" + user.username : user.lcCode}</span><Button size="sm" disabled={busy} variant="ghost" onClick={() => void operation("/api/contacts/block", { userId: user.id, blocked: false })}>Unblock</Button></div>)}</>}
    </div>
    <Sheet open={!!removing} onClose={() => setRemoving(null)} title="Remove contact?" size="sm"><p className="mb-4 text-sm text-ink-3">Remove {removing?.displayName} from your accepted contacts. This changes contact-only profile visibility and does not recall earlier content.</p><Button disabled={busy} onClick={() => { const person=removing; if(person)void operation("/api/contacts/remove",{userId:person.id}).then(ok=>{if(ok)setRemoving(null);}); }}>Confirm contact removal</Button></Sheet>
    <Sheet open={groupSheet} onClose={() => setGroupSheet(false)} title="Create encrypted group" size="sm">
      <form className="space-y-3" onSubmit={e => {
        e.preventDefault();
        if (!owner?.handle || !groupName.trim() || groupMembers.length < 2) return;
        setBusy(true); setError('');
        void owner.handle.createGroup(groupName.trim(), groupMembers)
          .then(created => { setGroups(old => [{ roomId: created.roomId, name: created.name, memberCount: groupMembers.length + 1 }, ...old]); setGroupSheet(false); })
          .catch(reason => setError(reason instanceof Error ? reason.message : 'Group creation failed'))
          .finally(() => setBusy(false));
      }}>
        <TextField label="Group name" value={groupName} onChange={e => setGroupName(e.target.value)} required maxLength={60} />
        <div className="space-y-1.5">
          <p className="text-xs font-semibold text-ink-2">Select 2+ contacts</p>
          {contacts.filter(c => c.status === 'accepted').map(c => (
            <label key={c.user.id} className="flex items-center gap-2 rounded-xl bg-s2/60 px-3 py-2 text-sm">
              <input type="checkbox" checked={groupMembers.includes(c.user.id)} onChange={e => setGroupMembers(old => e.target.checked ? [...old, c.user.id] : old.filter(id => id !== c.user.id))} />
              <span>{c.user.displayName}</span>
            </label>
          ))}
        </div>
        <Button type="submit" variant="primary" block disabled={busy || !groupName.trim() || groupMembers.length < 2}>Create encrypted group</Button>
      </form>
    </Sheet>
  </Screen></aside>
    {peerId?<div className="h-full min-w-0 flex-1"><LiveConversation key={peerId} peerId={peerId} onCall={startCall}/></div>:
      <div className="hidden flex-1 flex-col items-center justify-center gap-3 bg-s1 text-center lg:flex">
        <Users className="size-10 text-ember" aria-hidden/>
        <h2 className="text-xl font-bold">Locat Chats</h2>
        <p className="text-sm text-ink-3">Choose a conversation to start messaging.</p>
      </div>}
    </div>
  </div>;
}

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
  const [groups,setGroups]=useState<{roomId:string;name:string;memberCount:number}[]>([]),[groupSheet,setGroupSheet]=useState(false),[groupName,setGroupName]=useState(''),[groupMembers,setGroupMembers]=useState<string[]>([]),[menuSheet,setMenuSheet]=useState(false),[showCalls,setShowCalls]=useState(()=>new URLSearchParams(window.location.search).get('calls')==='1');
  type CallHistoryRow = {id:string;callerId:string;calleeId:string;kind:'audio'|'video';status:string;createdAt:number};
  const [callHistory,setCallHistory]=useState<CallHistoryRow[]|null>(null);
  const call = location.state?.startCall;
  const pendingCall = call && typeof call.calleeId === 'string' && /^[a-f0-9]{32}$/.test(call.calleeId) &&
    (call.kind === 'audio' || call.kind === 'video') ? call : null;
  const clearPendingCall = useCallback(() => {
    setShowCalls(true);
    navigate(location.pathname + location.search, {replace:true,state:null});
  }, [location.pathname, location.search, navigate]);
  function toggleCallHistory(){
   if(callHistory!==null){setCallHistory(null);return;}
   void fetch('/api/calls',{credentials:'same-origin'}).then(r=>r.ok?r.json() as Promise<{calls?:CallHistoryRow[];history?:CallHistoryRow[]}>:null).then(d=>{const rows=d?.history??d?.calls;setCallHistory(Array.isArray(rows)?rows.slice(0,8):[]);}).catch(()=>{setCallHistory([]);});
  }
  useEffect(()=>{if(!owner?.handle)return;let active=true;void owner.handle.listGroups().then(g=>{if(active)setGroups(g);}).catch(()=>{});return()=>{active=false;};},[owner?.handle]);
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
  const peerId=location.pathname.split('/')[2];if(peerId)return <LiveConversation key={peerId} peerId={peerId}/>;
  const acceptedContacts=contacts.filter(c=>c.status==='accepted');
  return <Screen title="Messages" subtitle={owner?.handle?'Encrypted · Active':'Tap Settings to enable'} actions={<div className="flex items-center gap-1"><InfoTip title="Private Messages" body="Search by username or LC code, tap an active contact above, or open the 3-dots menu for groups, calls, and settings." /><IconButton icon={MoreVertical} label="Chat menu" onClick={()=>setMenuSheet(true)} /></div>}>
    <div className="mx-auto max-w-3xl space-y-4">
      <Sheet open={menuSheet} onClose={()=>setMenuSheet(false)} title="Messages menu" size="sm">
        <div className="space-y-2">
          {owner?.handle&&acceptedContacts.length>=2&&<Button block variant="secondary" icon={Users} onClick={()=>{setMenuSheet(false);setGroupName('');setGroupMembers([]);setGroupSheet(true);}}>New encrypted group</Button>}
          <Button block variant="ghost" onClick={()=>{setMenuSheet(false);setShowCalls(v=>!v);toggleCallHistory();}}>Call manager &amp; recent calls</Button>
          <Button block variant="ghost" disabled={busy||loading} onClick={()=>{setMenuSheet(false);void refresh();}}>Refresh contacts</Button>
          <Button block variant="ghost" onClick={()=>{setMenuSheet(false);navigate('/settings');}}>Messaging &amp; security settings</Button>
        </div>
      </Sheet>
      {!owner?.handle && (
        <div className="flex items-center justify-between gap-3 rounded-2xl px-4 py-3 surface-card"><span className="text-xs font-medium text-ink-2">Encrypted messaging is off</span><Button size="sm" variant="primary" className="shrink-0" onClick={()=>navigate('/settings')}>Enable</Button></div>
      )}
      <LiveCallsPanel accountId={accountId} contacts={contacts.map(c=>({id:c.user.id,displayName:c.user.displayName}))} pendingStart={pendingCall} onClearPendingStart={clearPendingCall} showHistory={showCalls || !!pendingCall}/>
      <form onSubmit={search} className="flex flex-wrap gap-2"><SearchField className="min-w-0 flex-1" value={query} onChange={setQuery} placeholder="Exact username or LC code" /><Button variant="primary" type="submit" aria-label="Find contact" className="shrink-0" disabled={busy}>Find</Button></form>
      {acceptedContacts.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-bold uppercase tracking-[0.14em] text-ink-3">Contacts</p>
          <div className="flex gap-3 overflow-x-auto pb-1">
            {acceptedContacts.map(c => (
              <button
                key={c.user.id}
                type="button"
                onClick={() => navigate('/messages/' + c.user.id)}
                className="flex w-14 shrink-0 flex-col items-center gap-1 text-center"
              >
                <Avatar name={c.user.displayName || 'L'} size={48} />
                <span className="w-full truncate text-[11px] font-medium text-ink-2">{c.user.displayName?.split(' ')[0] || 'Locat'}</span>
              </button>
            ))}
          </div>
        </div>
      )}
      {error && <p className="rounded-xl bg-danger/10 px-4 py-3 text-sm text-danger hairline" role="alert">{error}</p>}
      {users.map(user => <div key={user.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl p-3.5 surface-card"><span className="text-sm font-semibold">{user.displayName} · <span className="font-mono text-xs text-ink-3">{user.username ? "@" + user.username : user.lcCode}</span></span><Button size="sm" variant="primary" disabled={busy} onClick={() => void operation("/api/contacts/request", { userId: user.id })}>Add</Button></div>)}
      {loading&&<p role="status" className="py-6 text-center text-sm text-ink-3">Loading chats…</p>}{searching&&<p role="status" className="text-sm text-ink-3">Finding accounts…</p>}
      {!loading&&!contacts.length&&!groups.length && <StateView kind="empty" title="No chats yet" body="Find someone by username or LC code above." />}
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
                    <Button size="sm" variant="secondary" onClick={() => navigate(location.pathname + location.search, {replace:true,state:{startCall:{calleeId:peerId,kind:call.kind}}})}>Call back</Button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
      {groups.length > 0 && (
        <div className="space-y-2">
          <h2 className="text-xs font-bold uppercase tracking-[0.14em] text-ink-3">Encrypted Groups</h2>
          {groups.map(g => (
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
      <div className="space-y-2">{contacts.map(contact => {
        const accepted = contact.status === "accepted";
        return (
          <div key={contact.user.id} className="flex items-center gap-3 rounded-2xl p-3.5 surface-card surface-card-interactive">
            <button
              type="button"
              disabled={!accepted || busy}
              onClick={() => { if (accepted) navigate('/messages/' + contact.user.id); }}
              className="flex min-w-0 flex-1 items-center gap-3 text-left disabled:cursor-default"
            >
              <Avatar name={contact.user.displayName} size={44} presence={accepted ? "online" : undefined} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] font-bold text-ink">{contact.user.displayName}</p>
                <p className="truncate font-mono text-xs text-ink-3">{contact.user.username ? "@" + contact.user.username : contact.user.lcCode}</p>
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
            {accepted && (
              <button
                type="button"
                aria-label={`Open chat with ${contact.user.displayName}`}
                onClick={() => navigate('/messages/' + contact.user.id)}
                className="grid size-8 shrink-0 place-items-center rounded-full text-ink-3 hover:bg-s3 hover:text-ink"
              >
                <ChevronRight className="size-4" aria-hidden />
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
  </Screen>;
}

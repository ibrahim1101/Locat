import {useEffect,useRef,useState,type ReactNode} from 'react';
import {MatrixOwnerContext as Context,type MatrixHandle} from './matrixOwnerContext';
import {forgetMessaging,hasMessagingPin,rememberMessaging,resumeMessaging} from './matrixResume';

export function MatrixOwnerProvider({accountId,children}:{accountId:string;children:ReactNode}){
 return <AccountMatrixOwner key={accountId} accountId={accountId}>{children}</AccountMatrixOwner>;
}
function AccountMatrixOwner({accountId,children}:{accountId:string;children:ReactNode}){
 const current=useRef<MatrixHandle|null>(null),alive=useRef(true),closing=useRef<Promise<void>|null>(null);
 const [handle,setHandle]=useState<MatrixHandle|null>(null),[stopping,setStopping]=useState(false);
 const [restoring,setRestoring]=useState(()=>hasMessagingPin(accountId));
 const [resumeError,setResumeError]=useState('');
 const pending=useRef<AbortController|null>(null);
 useEffect(()=>{
   alive.current=true;
   function restore(){
     if(!alive.current||pending.current||current.current||closing.current||!hasMessagingPin(accountId))return;
     const controller=new AbortController();
     pending.current=controller;
     setRestoring(true);
     setResumeError('');
     void resumeMessaging(accountId,controller.signal).then(async value=>{
       if(!alive.current||controller.signal.aborted||current.current||value.closed||value.accountId!==accountId){
         await value.close();return;
       }
       current.current=value;
       setHandle(value);
     }).catch(reason=>{
       if(!controller.signal.aborted)setResumeError(reason instanceof Error?reason.message:'Could not resume messaging.');
     }).finally(()=>{
       if(pending.current===controller){pending.current=null;setRestoring(false);}
     });
   }
   const timer=window.setTimeout(restore,0);
   window.addEventListener('online',restore);
   return ()=>{
     alive.current=false;
     clearTimeout(timer);
     window.removeEventListener('online',restore);
     pending.current?.abort();pending.current=null;
     const value=current.current;current.current=null;
     void value?.close().catch(()=>{});
   };
 },[accountId]);
 useEffect(()=>{
   if(handle?.phoneAlerts)void handle.phoneAlerts(true).catch(()=>{});
 },[handle]);
 function stop(){
   forgetMessaging(accountId);
   pending.current?.abort();
   if(closing.current)return closing.current;
   const value=current.current;
   if(alive.current)setStopping(true);
   const task=(async()=>{try{if(value?.phoneAlerts)await value.phoneAlerts(false).catch(()=>{});await value?.close();}finally{
     current.current=null;closing.current=null;
     if(alive.current){setHandle(null);setStopping(false);setResumeError('');}
   }})();
   closing.current=task;return task;
 }
 async function adopt(value:MatrixHandle,managed=false){
   if(!alive.current||value.accountId!==accountId||value.closed){await value.close();throw new Error('Messaging account changed.');}
   if(closing.current)throw new Error('Wait for messaging to finish closing.');
   if(current.current&&current.current!==value)throw new Error('Stop the active messaging session before replacing it.');
   pending.current?.abort();
   current.current=value;setHandle(value);
   if(!managed)forgetMessaging(accountId);
   setResumeError(managed&&!rememberMessaging(value)?'Storage unavailable. Messaging is active for this session only.':'');
 }
 return <Context.Provider value={{handle,stopping,restoring,resumeError,adopt,stop}}>{children}</Context.Provider>;
}

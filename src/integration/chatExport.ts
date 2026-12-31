import type {ConversationMessage} from './matrixConversationSession';

export function exportMessages(rows:ConversationMessage[],ttl:number,now=Date.now()){
 return rows.filter(m=>!m.failed&&!m.removed&&(!ttl||now-m.createdAt<ttl))
  .map(({id,mine,text,createdAt})=>({
   id,mine,createdAt,text:text?.includes('🔒 Locat ·')?'[Private message]':text??''
  }));
}

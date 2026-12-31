import type {MatrixEvent} from 'matrix-js-sdk';
import {applyAction,type ChatAction} from './chatActions';
import type {ConversationMessage} from './matrixConversationSession';

// Search existing decrypted projections only. Never persist terms, snippets or keys.
export function countMatches(events:MatrixEvent[],term:string,since:number){
 const messages:ConversationMessage[]=[];
 if(!term.trim())return 0;
 for(const e of events.slice(-200)){
  const id=e.getId(),sender=e.getSender();
  if(!sender||!id?.startsWith('$')||e.getWireType()!=='m.room.encrypted'||e.getType()!=='m.room.message'||e.isDecryptionFailure())continue;
  const content=e.getContent();
  if(content['app.locat.action']){
   applyAction(messages,content['app.locat.action'] as ChatAction,sender,e.getTs());continue;
  }
  if(e.getTs()<since||content.msgtype!=='m.text'||typeof content.body!=='string')continue;
  messages.push({id,senderName:sender,text:content.body,createdAt:e.getTs(),failed:false,mine:false});
 }
 const needle=term.trim().toLowerCase();
 return messages.filter(m=>!m.removed&&m.text&&!m.text.includes('🔒 Locat ·')&&m.text.toLowerCase().includes(needle)).length;
}

import type {ConversationMessage} from './matrixConversationSession';
export type ChatAction={kind:'edit'|'remove'|'reaction';target:string;value:string};
export const emoji=['👍','❤️','😂','🔥'];
export function applyAction(messages:ConversationMessage[],action:ChatAction,sender:string|undefined,time:number){
 if(!sender||!action||typeof action.value!=='string')return;
 const target=messages.find(m=>m.id===action.target);
 if(!target||target.failed||target.removed)return;
 if(action.kind==='reaction'){
  if(action.value&&!emoji.includes(action.value))return;
  target.reactions={...target.reactions,[sender]:action.value};
  return;
 }
 if(target.senderName!==sender)return;
 if(action.kind==='remove'){
  target.text='Message removed';target.removed=true;target.attachment=undefined;target.reactions=undefined;
 }else if(action.kind==='edit'&&!target.attachment&&action.value.trim()&&new TextEncoder().encode(action.value).length<=16384){
  target.text=action.value;target.editedAt=time;
 }
}

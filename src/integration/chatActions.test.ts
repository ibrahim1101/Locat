import {expect,it} from 'vitest';
import {applyAction} from './chatActions';
import type {ConversationMessage} from './matrixConversationSession';
it('allows peer reactions but reserves edits and removals for the original author',()=>{
 const row:ConversationMessage={senderName:'bob',mine:false,id:'$1',text:'hello',createdAt:1,failed:false};
 const edit={kind:'edit' as const,target:'$1',value:'changed'};
 applyAction([row],edit,'alice',2);
 expect(row.text).toBe('hello');
 applyAction([row],{...edit,kind:'reaction',value:'🔥'},'alice',3);
 expect(row.reactions?.alice).toBe('🔥');
 applyAction([row],edit,'bob',4);expect(row.text).toBe('changed');
 applyAction([row],{...edit,kind:'remove'},'alice',5);expect(row.removed).toBeFalsy();
 applyAction([row],{...edit,kind:'remove'},'bob',6);
 applyAction([row],edit,'bob',7);expect(row.text).toBe('Message removed');
});

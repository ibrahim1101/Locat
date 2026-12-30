import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createChatSignals} from './chatSignals.mjs';
import {createPhoneAlerts} from './phoneAlerts.mjs';
test('receipts and short-lived typing activity are isolated by conversation and sender',()=>{
 let now=1;
 const signal=createChatSignals(()=>now),silent={typing:false,delivered:[],read:[]};
 signal('room','a','b',{typing:true,delivered:['$one'],read:['$two']});
 assert.deepEqual(signal('room','b','a',silent),{online:true,typing:true,delivered:['$one','$two'],read:['$two']});
 assert.equal(signal('other','b','a',silent).online,false);
 now+=6000;
 assert.equal(signal('room','b','a',silent).typing,false);
 now+=10000;
 assert.equal(signal('room','b','a',silent).online,false);
 assert.throws(()=>signal('room','b','a',{...silent,text:'private'}),{status:400});
 assert.throws(()=>signal('room','b','a',{...silent,read:['invalid']}),{status:400});
});
test('phone alerts suppress duplicates, muted contacts, unrelated rooms and expired sessions',()=>{
 let count=0,active=true;
 const alerts=createPhoneAlerts({matrixBindings:{current:()=>({sessionHash:'s',expiresAt:Date.now()+60000})},sessionUser:()=>active?{id:'b'}:null,matrixConversations:{inbox:()=>[{roomId:'r',peerId:'a'}]}},()=>count++);
 const owner={userId:'b',sessionHash:'s',actor:7,enabled:true,muted:['a']};
 alerts.register(owner);alerts.sent('a','r','$1');
 alerts.register({...owner,muted:[]});
 alerts.sent('a','other','$2');alerts.sent('a','r','$3');alerts.sent('a','r','$3');
 active=false;alerts.sent('a','r','$4');
 assert.equal(count,1);
});

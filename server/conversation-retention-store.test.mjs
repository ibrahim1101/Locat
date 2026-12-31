import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createConversationRetentionStore } from './conversation-retention-store.mjs';

function fixture() {
  const sql = new DatabaseSync(':memory:');
  sql.exec("PRAGMA foreign_keys=ON; CREATE TABLE users(id TEXT PRIMARY KEY); INSERT INTO users VALUES('a'),('b'),('c')");
  return { sql, store: createConversationRetentionStore(sql) };
}
test('preferences survive store reinitialization and are independent per participant', () => {
  const {sql,store} = fixture();
  store.set('b','a','server_encrypted');
  store.set('a','b','device_only');
  const reopened = createConversationRetentionStore(sql);
  assert.deepEqual(reopened.get('a','b').map(x=>[x.userId,x.mode]), [['a','device_only'],['b','server_encrypted']]);
  sql.close();
});
test('clear only removes the requesting participant preference', () => {
  const {sql,store} = fixture();
  store.set('a','b','server_encrypted');
  store.set('b','a','ephemeral');
  assert.equal(store.clear('a','b').length,1);
  assert.equal(store.get('a','b')[0].userId,'b');
  sql.close();
});
test('invalid users and modes fail closed', () => {
  const {sql,store} = fixture();
  assert.throws(()=>store.set('a','a','server_encrypted'),TypeError);
  assert.throws(()=>store.set('a','b','invalid'),TypeError);
  assert.throws(()=>store.set('a','missing','server_encrypted'));
  sql.close();
});

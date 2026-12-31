import test from 'node:test';
import assert from 'node:assert/strict';
import { RETENTION_MODES, resolveRetentionPolicy, assertRetentionEnforceable, negotiateConversationRetention, retentionModeAvailability } from './conversation-retention.mjs';

test('conversation override takes precedence', () => {
  const policy = resolveRetentionPolicy({
    instanceDefault: RETENTION_MODES.SERVER_ENCRYPTED,
    conversationOverride: RETENTION_MODES.DEVICE_ONLY,
  });
  assert.equal(policy.mode, RETENTION_MODES.DEVICE_ONLY);
  assert.equal(policy.inherited, false);
  assert.equal(policy.serverNeverStoresMessagesGuaranteed, false);
});

test('unset override inherits server default', () => {
  const policy = resolveRetentionPolicy({ instanceDefault: RETENTION_MODES.EPHEMERAL });
  assert.equal(policy.mode, RETENTION_MODES.EPHEMERAL);
  assert.equal(policy.inherited, true);
});

test('invalid mode rejected', () => {
  assert.throws(() => resolveRetentionPolicy({ instanceDefault: 'unknown' }), TypeError);
});

test('device-only cannot be falsely advertised as enforced on Matrix', () => {
  const policy = resolveRetentionPolicy({ instanceDefault: RETENTION_MODES.DEVICE_ONLY });
  assert.throws(() => assertRetentionEnforceable(policy, {}), /not verified/);
});

test('encrypted server mode is permitted without no-persistence capability', () => {
  const policy = resolveRetentionPolicy({ instanceDefault: RETENTION_MODES.SERVER_ENCRYPTED });
  assert.equal(assertRetentionEnforceable(policy, {}), true);
});

test('participants must explicitly agree on effective retention mode', () => {
  assert.throws(() => negotiateConversationRetention({
    instanceDefault: RETENTION_MODES.SERVER_ENCRYPTED,
    participants: [{}, { conversationOverride: RETENTION_MODES.DEVICE_ONLY }],
  }), /mismatch/);
});

test('agreed encrypted server policy is negotiable', () => {
  const result = negotiateConversationRetention({
    instanceDefault: RETENTION_MODES.SERVER_ENCRYPTED,
    participants: [{}, {}],
  });
  assert.equal(result.participantAgreement, true);
  assert.equal(result.mode, RETENTION_MODES.SERVER_ENCRYPTED);
});

test('unverified no-persistence transport cannot activate ephemeral mode', () => {
  assert.throws(() => negotiateConversationRetention({
    instanceDefault: RETENTION_MODES.EPHEMERAL,
    participants: [{}, {}],
  }), /not verified/);
  assert.equal(retentionModeAvailability().find((x) => x.mode === RETENTION_MODES.EPHEMERAL).available, false);
});

test('missing second participant is rejected', () => {
  assert.throws(() => negotiateConversationRetention({
    instanceDefault: RETENTION_MODES.SERVER_ENCRYPTED,
    participants: [{}],
  }), /Exactly two/);
});

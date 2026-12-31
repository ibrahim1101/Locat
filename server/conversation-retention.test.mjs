import test from 'node:test';
import assert from 'node:assert/strict';
import { RETENTION_MODES, resolveRetentionPolicy, assertRetentionEnforceable } from './conversation-retention.mjs';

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

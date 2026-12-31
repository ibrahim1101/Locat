/**
 * Conversation retention policy contract.
 *
 * IMPORTANT: This module models requested policy only. It does not configure
 * Synapse persistence, redact events, or enforce server-side deletion.
 * Matrix homeservers can retain encrypted event bodies and metadata.
 */
export const RETENTION_MODES = Object.freeze({
  DEVICE_ONLY: 'device_only',
  SERVER_ENCRYPTED: 'server_encrypted',
  EPHEMERAL: 'ephemeral',
});

const MODES = new Set(Object.values(RETENTION_MODES));

export function validateRetentionMode(mode) {
  if (!MODES.has(mode)) throw new TypeError('Unsupported retention mode');
  return mode;
}

/**
 * An explicit conversation choice takes precedence over the instance default.
 * Missing override inherits the default. No implicit downgrade of security.
 */
export function resolveRetentionPolicy({ instanceDefault, conversationOverride = null }) {
  const mode = validateRetentionMode(conversationOverride ?? instanceDefault);
  return Object.freeze({
    mode,
    inherited: conversationOverride == null,
    // Do not claim a guarantee the current Matrix transport cannot meet.
    serverNeverStoresMessagesGuaranteed: false,
    requiresTransportEnforcement: mode !== RETENTION_MODES.SERVER_ENCRYPTED,
  });
}

/**
 * Fail closed if a caller tries to advertise unsupported no-storage semantics.
 */
export function assertRetentionEnforceable(policy, capabilities) {
  if (!policy || !MODES.has(policy.mode)) throw new TypeError('Invalid policy');
  if (policy.mode === RETENTION_MODES.SERVER_ENCRYPTED) return true;
  if (capabilities?.verifiedNoServerPersistence !== true) {
    throw new Error('No-server-persistence mode is not verified for this transport');
  }
  return true;
}

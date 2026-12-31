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


/**
 * Both participants must agree to an explicit effective policy before a room
 * can be used. The server default is not silently substituted for an override.
 * This function only validates agreement; it does not implement transport.
 */
export function negotiateConversationRetention({ instanceDefault, participants, capabilities = {} }) {
  validateRetentionMode(instanceDefault);
  if (!Array.isArray(participants) || participants.length !== 2) {
    throw new TypeError('Exactly two participant policies are required');
  }
  const [first, second] = participants.map((participant) => {
    if (!participant || typeof participant !== 'object') {
      throw new TypeError('Invalid participant policy');
    }
    return resolveRetentionPolicy({
      instanceDefault,
      conversationOverride: participant.conversationOverride ?? null,
    });
  });
  if (first.mode !== second.mode) {
    throw new Error('Conversation retention policy mismatch; explicit agreement required');
  }
  assertRetentionEnforceable(first, capabilities);
  return Object.freeze({
    mode: first.mode,
    participantAgreement: true,
    transportVerified: true,
    // Never confuse agreement with a proof of no server storage.
    serverNeverStoresMessagesGuaranteed: false,
  });
}

/** UI-safe capability disclosure; never promise ephemeral delivery on Matrix. */
export function retentionModeAvailability(capabilities = {}) {
  return Object.freeze(Object.values(RETENTION_MODES).map((mode) => ({
    mode,
    available: mode === RETENTION_MODES.SERVER_ENCRYPTED ||
      capabilities.verifiedNoServerPersistence === true,
    reason: mode !== RETENTION_MODES.SERVER_ENCRYPTED &&
      capabilities.verifiedNoServerPersistence !== true
      ? 'Transport has not been verified to avoid server persistence'
      : null,
  })));
}

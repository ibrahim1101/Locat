# Conversation retention implementation status

This document distinguishes stored preferences from enforced message retention.

## Implemented

- SQLite schema v27 adds `conversationRetentionPreferences` with a foreign key to each participant.
- `createConversationRetentionStore` reads, writes and clears per-user conversation preferences.
- `resolveRetentionPolicy` calculates effective preferences.
- `negotiateConversationRetention` requires matching effective preferences and rejects unverified no-persistence transports.
- Tests are authored but must be run in a Node 24+ checkout.

## Not yet implemented

- Authenticated HTTP endpoints with accepted-contact authorization and CSRF/origin checks.
- Server-wide operator-configurable default and permission-controlled administration.
- UI for changing or accepting chat policies.
- Wiring policy checks into room creation, sending, receiving, history and backups.
- Device-only or ephemeral transport guarantees, including message expiry, offline delivery and backups.
- Verification against live Matrix and Android clients.

## Security warning

The current Matrix transport may store encrypted events and metadata on the homeserver.
The policy preference table is **not** an enforcement mechanism. A selected
`device_only` or `ephemeral` preference MUST NOT be displayed as an active
no-server-storage guarantee. Never use a preference alone to authorize sends.
All modes must be enforced across the entire data lifecycle before release.

## Local verification

Run `npm run test:server`, `npm run check`, `npm run lint` and `npm run build`
in a checkout with Node 24+. Verify schema upgrades from a backed-up v26 database
and a clean database. No APK should be built until release readiness.

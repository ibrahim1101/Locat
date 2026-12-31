# Conversation retention implementation status

This document distinguishes stored preferences from enforced message retention.

## Implemented

- SQLite schema v27 adds `conversationRetentionPreferences` with a foreign key to each participant.
- `createConversationRetentionStore` reads, writes and clears per-user conversation preferences.
- `resolveRetentionPolicy` calculates effective preferences.
- `negotiateConversationRetention` requires matching effective preferences and rejects unverified no-persistence transports.
- Tests are authored but must be run in a Node 24+ checkout.

## API (preferences only)

`GET /api/conversations/retention?userId=<contact-id>` returns the stored preferences.

`POST /api/conversations/retention` accepts JSON `{ "userId": "<contact-id>", "mode": "server_encrypted" }`.

`DELETE /api/conversations/retention` accepts JSON `{ "userId": "<contact-id>" }`.

All routes require an authenticated session and accepted, unblocked contact. Mutations require the trusted Origin. These routes return `enforced: false` because the transport does not yet implement no-persistence modes. Do not expose these controls as effective message retention settings.

## Not yet implemented

- HTTP endpoint integration tests and security review (authenticated endpoints now implemented, with accepted-contact authorization and origin checks).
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

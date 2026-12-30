# Engineering history

## 2026-12-30 — Resumable transfers

Completed upload IDs now require matching recipient, filename and size on a repeated start. Unsupported methods return 405. Chunk requests must supply one decimal offset. Matching metadata does not verify file contents.

Node 24 handler tests with a stub database went from 5 failures to 7 passes. Run `node --test server/privateTransfers.test.mjs`. A full clone failed TLS verification, so the focused checkout used GitHub file reads. npm run check, lint, test:all and build could not start their underlying checks because tsc, ESLint and Vitest were missing in this partial checkout. Full repository and device checks remain pending.

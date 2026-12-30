# Engineering history

## 2026-12-30 — Resumable transfers

Completed upload IDs now require matching recipient, filename and size on a repeated start. Unsupported methods return 405. Chunk requests must supply one decimal offset. Matching metadata does not verify file contents.

Node 24 handler tests with a stub database went from 5 failures to 7 passes. Run `node --test server/privateTransfers.test.mjs`. A full clone failed TLS verification, so the focused checkout used GitHub file reads. npm run check, lint, test:all and build could not start their underlying checks because tsc, ESLint and Vitest were missing in this partial checkout. Full repository and device checks remain pending.

## 2026-12-30 — PC inbox and chat navigation

Start scoped Matrix sync on Chats for a bound, active messaging session. Index only authorized direct rooms for the current device session. Use encrypted event times for ordering, without storing plaintext previews. Decode group routes and retry them as groups. Keep the desktop list open alongside the thread and use separate mobile views.

20 focused Node tests passed across gateway, binding, sync, conversation and transfer suites, including inbox authorization assertions. A local jsdom smoke test with stubbed services and child components passed inbox startup, activity sorting, direct navigation and group decoding. Three changed client modules transpiled with esbuild. Full application build, visual review and real paired-device delivery remain unverified. Check PC binding, device trust and history keys separately. The pre-existing direct-send guard can mark devices verified programmatically and needs independent review.

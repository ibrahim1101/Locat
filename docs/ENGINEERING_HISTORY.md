# Engineering history

## 2026-12-30 — Resumable transfers

Completed upload IDs now require matching recipient, filename and size on a repeated start. Unsupported methods return 405. Chunk requests must supply one decimal offset. Matching metadata does not verify file contents.

Node 24 handler tests with a stub database went from 5 failures to 7 passes. Run `node --test server/privateTransfers.test.mjs`. A full clone failed TLS verification, so the focused checkout used GitHub file reads. npm run check, lint, test:all and build could not start their underlying checks because tsc, ESLint and Vitest were missing in this partial checkout. Full repository and device checks remain pending.

## 2026-12-30 — PC inbox and chat navigation

Start scoped Matrix sync on Chats for a bound, active messaging session. Index only authorized direct rooms for the current device session. Use encrypted event times for ordering, without storing plaintext previews. Decode group routes and retry them as groups. Keep the desktop list open alongside the thread and use separate mobile views.

20 focused Node tests passed across gateway, binding, sync, conversation and transfer suites, including inbox authorization assertions. A local jsdom smoke test with stubbed services and child components passed inbox startup, activity sorting, direct navigation and group decoding. Three changed client modules transpiled with esbuild. Full application build, visual review and real paired-device delivery remain unverified. Check PC binding, device trust and history keys separately. The pre-existing direct-send guard can mark devices verified programmatically and needs independent review.

## 2026-12-30 — Android 1.0.1 preview

Separated the preview package and fixed discovery races, Back and scanner handling, notification navigation, folder access recovery and multi-select uploads. Updated server selection and QR visuals. Friends and clipboard improvements are server-delivered. Initial Gradle plugin resolution failed. The preview subsequently built with Gradle 8.9, API 35 and a temporary local dependency cache. APK v2 signature and package identity verified. SHA-256 8cff253559c4d2aa6e94dd917b82a39b1f8f1c24a663da3fe4a946ec58ce8c6c.

15 address checks, four QR lifecycle tests and simulated chat filters and clipboard outcomes passed. Physical phone, real delivery, full web build, background notifications and UI acceptance remain unverified. No deployment.

## 2026-12-30 — Android 1.0.2 preview

Moved live media outside the hidden chat list, kept the current thread and draft mounted, and added compact call controls and app Back handling. Corrected incoming call polling and added per-account session dismissal for alerts. The full web server now has a self-extracting Termux distribution. The separate Wi-Fi gallery keeps its original function. The main listener uses loopback on 18787 and optional same-subnet HTTPS uses 18443.

The production build passed after removing a duplicate button attribute. 337 frontend and 164 backend tests passed. Simulated call tests checked audio and video stream retention and release. APK signature verified against 1.0.1 preview. A Linux installer smoke test created a fresh admin and verified login, API requests, the messages route and persistence after restart. A physical Android test, LAN TLS pairing, background operation, and two-device WebRTC and encryption acceptance remain pending. No deployment.

## 2026-12-30 — Managed messaging and phone server 1.0.3

After explicit enable, remember public identity keys per account and origin. On authenticated unlock check the managed device, inspect fresh credentials and reopen the existing SDK store. Recheck server authorization after provider inspection. Stop removes the preference. Manual sessions still need their own credentials. Sending no longer grants contact trust. Direct sends require SDK trust and a local record of a completed comparison scoped to both devices. Existing contacts need to compare once.

A two-account regression reproduced a skipped verification request after room traffic. Every new room event, device request, key change and account-data update now advances the same incremental sync cursor. This does not replay missed historical events.

The packaged server passed Chromium on Linux with a persistent profile, fresh admin, initial enable, browser and server restarts, automatic resume-bind and explicit stop across another restart. The optional key backup endpoint returned 403 before binding and 404 afterward. No remote key backup or recovery guarantee. Physical Android, two real-device SAS and PC delivery remain unverified.

Type checking, lint and web build passed. Both parallel frontend runs passed 342/343 with a different private-store UI wait failing under load. All 11 private-store tests passed separately. All 165 backend tests passed before the cursor change. The expanded local-server regression failed on the old cursor and passed after the fix. A concurrent backend rerun stalled at the real-time suite, so the server suite was repeated separately.

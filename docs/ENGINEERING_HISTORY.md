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

## 2026-12-31 — Locat Phone 1.0.4, ARM64 test build

The independent phoneHost APK packages the web app, Node 24 and both SQLite stores behind a foreground service. Local setup uses a short-lived ticket over the child pipe. Private Wi-Fi is explicit with a certificate fingerprint and a URL-only QR. Added host status, recent session counts, optional battery cutoff, content-free background alerts for direct chats and password-protected database export with restore to an empty installation. The optional Termux distribution preserves the existing installation path.

Direct chats gained sealed offline drafts, recovery with the original transaction, short-lived typing and presence, delivery and read receipts, swipe reply, synchronized edits, reactions and removal, an attachment filter and voice capture controls. The first restart test with the filter exposed a React hook-order crash. Moving the state declaration above the disconnected return fixed it. Corrected microphone start, attachment gateway credentials and encrypted wire retry registration.

Two separate Chromium sessions on Linux compared matching device codes and exchanged direct messages. Verified read status, reaction, edit, reply, a byte-identical attachment download and one recipient copy after suppressing the send acknowledgement. Two offline drafts survived closing the page and arrived in order on reopening. The packaged server extracted from the APK returned 201 for fresh host setup and retained its administrator after restart. APK signature v2 verified. All 157 shared files matched the Termux distribution.

Group delivery has not passed this acceptance test. The queue drains in the original chat. Message removal leaves encrypted history. Database backups exclude local decryption keys and shared files. Hardware acceptance remains open for Android process startup, private Wi-Fi pairing, foreground service limits, background alerts, voice recording, video calls and Windows delivery. This debug build uses a separate application ID. No production deployment.

Final checks passed for TypeScript, lint, the production web build, 345 frontend tests and 168 backend tests.

## 2026-12-31 · Locat Fresh 1.0.5 Android test

The prior debug signing key was unavailable. Fresh uses its own package, data directory and phone port 18790. Preserve the previous installation. For this test APK the existing Android debug resources, dependencies and ARM64 runtime were reused. The app classes were rebuilt with D8 from the prior project bytecode plus the compiled StoreKeys listener, matching the Java registration and port changes. The compiled manifest and resources were updated for the new package and version before alignment and signing. No signing material is in the repo.

Cinema uses a viewport-triggered frame fallback. Music adds bounded ID3 artwork, playback speed and persistent fade-out. Home prioritises non-overlapping front icons, long presses and favourites. Hiding removes a shortcut only. Personalisation is local. Vault and Secrets use an optional Keystore copy of the data key for embedded Android 11+ with supported WebView, strong biometric or device credential. The existing passphrase wrapper and recovery stay intact. Contact verification is collapsed, with trust checks unchanged.

Schema 27 adds recipient-bound limited-view ciphertext for direct chat. Matrix carries the random key, the same Locat server releases ciphertext on authenticated account requests. Android unlock is a client check. A modified client, retained ciphertext and key, screenshots or restored backups can defeat view limits. A request consumes a view even if interrupted. Expiry is enforced on access, expired rows are pruned on sends. No retroactive recall or group view limits.

Fixed initial menu test failures and backup verifier manifest mismatch. Typecheck, lint, production build, signature v2/v3 and zip alignment checked. The ZIP matches the APK. Extracted phone core served ready and UI on loopback under desktop Node. Physical installation, biometric prompts, album/codec support, incoming call audio and multi-device Matrix require device acceptance.
Final test:all passed 346 UI and 169 server tests, including a concurrent last-view API request and restart persistence.

## 2026-12-31 · Locat 1.0.6 · Android version code 16

Keep app.locat.android.fresh, the locat-fresh deep link and the signing identity from Fresh 1.0.5. The visible label is Locat. The phone debug build uses LOCAT_KEY_DIR (or the external workspace keys directory) for fresh.jks and pass. Never commit those files. Keep a secure backup of the signing material. Android cannot combine the older Client and Phone sandboxes. The APK uses compiled Java via ECJ and D8, refreshed dist and server code, and existing Android dependencies, manifest template, resources and ARM64 runtime. Verify the v2 and v3 signatures and compare the signer SHA-256 with 6fdced6c5b2d1a4b386e452be14e96172bbc1fa599211bdb08aac92de7143b59.

The mode launcher separates hosting, joining and a bundled offline library. Back from the root returns to modes. The server stays independent of navigation. An installation can interrupt the service. A running flag and an existing Locat database allow a phone-only restart on normal launch. Re-enable Wi-Fi manually. Database controls report SQLite plus WAL sizes, free space, last encrypted export and read-only quick checks. Backup and restore require a stopped host. Restore only into an empty location. Server snapshots exclude local device keys.

Web production build, lint, 346 UI tests and 169 server tests passed. The offline bundle opened Cinema after dismissing onboarding in mobile Chromium. Extracted Node core passed two launches and SQLite quick checks using a temporary database. Android compilation issues with picker scopes were corrected. Hardware update, sharing, service lifecycle, notification routing and media permissions await Android acceptance.

## 2026-12-31 · Locat 1.0.7 · Android version code 17

Same phone package and signer. The embedded server reports recent authenticated sessions by platform, process CPU (100% per core), RSS and uptime to its Android parent only. The dashboard counts sessions, not physical hardware. Active hosting checks an opt-in snapshot plan at startup and approximately once per minute. Android Keystore wraps the recovery password for unattended use. Database snapshots are independent SQLite online copies of the core and messaging files, not an atomic cross-database transaction. The existing encrypted archive format and 64 MiB limit apply. Automatic copies stay inside private no-backup app storage until exported. Retention applies after successful publication and excludes user exports. Cleanup is scoped to obsolete unpacked runtime directories. Do not uninstall before exporting archives and separate history keys.

The Android window sets FLAG_SECURE. Double volume down while the activity has key focus unloads the WebView, persists a lock and requires the system device credential to return. Calls and unsaved drafts may be lost. The host service is independent. The separate device-only PIN notes vault is outside server backups. Choose a long PIN. This is not forensic deniability. Per-peer wallpaper and ringtone settings are device-local. PiP requires a supported Android device and permission. In-app video tiles can also be dragged. Music has an opt-in analyser and seekable LRC lines.

Scheduled messages use the original account/device encrypted outbox and require an open, ready direct conversation. Expiring file uploads use server time at upload on the built-in Matrix service. Server access ends on expiry and a periodic cleanup removes expired blobs. Prior downloads, message metadata and backup copies can survive. External Matrix providers do not receive expiring uploads through the new gateway.

Compile via ECJ / D8 and AAPT2 manifest linked to existing resource IDs, reuse debug resources and ARM64 dependencies. Initial concurrent validation hit UI timeouts, a missing IndexedDB test stub and missing user agent in the mocked video environment. Added the stub and guarded the user agent. Physical Android service, PIN lock, screen capture, scheduled retention and PiP still need device acceptance.

## Android 1.0.8 · local-first storage and inbox

- Preserved the app identity, host database format, manual recovery, trust prompts and Offline boundaries. Client remembers eight recent root addresses, including connection attempts. History grants no trust. Clearing it does not revoke sessions.
- Server → Database → Automatic backups → Choose copy folder requires device authentication and a persistent Android directory grant. Each scheduled local success can produce a second encrypted archive. The provider must support create, read and rename. The app checks length and SHA-256 before renaming. Destination retention is independent. A provider failure can leave a partial file. Check the last verified copy and test restoration separately. A mounted share is optional and readback cannot attest to upstream durability. No direct Pi connection or automatic promotion.
- Direct chat options include account-scoped local folders. Unread compares incoming encrypted timeline timestamps with local thread visits, not read receipts. Search includes media tags and an explicit server root filename lookup. Storage review ranks media and compares duplicate bytes by SHA-256 for local imports up to 32 MiB. No automatic deletion or persistent message index.
- First unconstrained UI run had eight failures including timeouts. Focused folder and duplicate comparison tests passed. Java compiled using SDK 35, ECJ and D8. Physical device update, folder provider, background execution and network recovery remain unverified.

## Android 1.0.9 · mixed room storage test build

The built-in homeserver applies Dynamic by default. A private encrypted event waits for a durable wire copy on one device per joined account or expires (default 72 h). Acknowledgements come from updated clients with the room open. Devices offline longer may miss events. IndexedDB holds encrypted events scoped to account/device/room, with the latest 200 projected. Retain device keys and avoid clearing site data. This has not been validated across physical phone replacement or device key rotation. The relay trusts acknowledgements from authenticated accounts. No claim of protection from modified servers or participants making copies.

Admin Privacy prevents persistence. Persistent expresses a preference, still requiring unanimous room approval. Dynamic suggests choices using local folders. Room membership events reset approvals. Changes affect future sends. Legacy retained events, pre-existing backups, membership and security metadata remain. Independent attachment payloads have a seven-day default TTL on new uploads. Temporary media and view-limited payloads are omitted from new Android archives. No retroactive erasure. External Matrix and raw operator copies are outside these controls.

Direct blocks ordinary encrypted delivery. Experimental two-member WebRTC text uses a short-lived signaling exchange and manual code comparison. No relay fallback, group transport, durable direct transcript, background delivery or automatic recovery. Browser pair test returned no ICE candidates in the isolated runner. A reachable LAN and real phone testing remain necessary. Test with disposable accounts before relying on any mode.

Built with TypeScript, Vite, SDK 35, ECJ, D8 and signed packaging using existing Android dependencies. Signing identity, package metadata, packaged server startup twice, stats, live export/restore and browser offline Cinema navigation passed. Server tests 170/170 including mixed family/friend restore, group consent, ACK removal, fresh sync cursor and denial of direct-room sends. Initial lint flagged ref access in render, replaced with state. Initial UI run had two timing failures and a mock missing getDeviceId. Archive now uses the verified session binding device ID directly.
Focused rerun including every initially failing suite and the ciphertext archive test passed 34/34.

## Development after 1.0.9 · no new APK for this checkpoint

Integrated the eleven diagnostics and privacy commits through bd7cde0. Either participant can leave direct mode for temporary encrypted delivery. Switching does not upload the direct transcript. The older embedded integration test now checks both denial during direct mode and successful delivery after the other participant exits. Checked approval replacement errors before the general mismatched-period guard. Fixed Node ESM resolution of the archive and action imports. WebSocket heartbeats now allow the normal close handshake to finish and give a delayed pong a minimum grace period.

The optional Pi receiver in deploy/replica takes encrypted filtered snapshots on a private IP. Pairing uses a pinned certificate and a receiver token wrapped with Android Keystore. A failed transfer retries the same pending file on service ticks while hosting, starting at five minutes and capped at four hours. New local success supersedes the pending file. Disconnecting clears pending work. A receiver is a recovery destination only. No promotion or failover occurs. The previous workspace had already staged Android version 1.1.0 (20). No new APK was built here.

Cinema and Music options now offer two-person playback for accepted contacts. Each participant opens the matching mode, chooses the other person and enables playback locally. Queue entries share name and byte length. No URLs or media are sent. Matching is by name and length, not a cryptographic identity check. Participants need their own compatible copies. In-memory state expires after five minutes without activity. Play, pause, seek and manual queue advancement are shared. Timing is approximate with 1.5 second polling. No private queue is added to database backups.

Validation on Linux: 351 UI and 174 server tests passed. TypeScript, lint, production web build and SDK 35 Java compilation passed. The pinned Synapse 1.163.0 acceptance passed after fixing extensionless imports. The local-only host connector acceptance passed. Docker ingress and the full browser/platform CI matrix remain unverified. Two Chromium tabs using synthetic contacts and a silent local WAV played, sought and paused at the same position. The Java upload transport sent an actual encrypted test snapshot over loopback, rejected mismatched pin and token, deduplicated retries and restored the received database. Android Keystore, real phone networking and Pi installation still require device testing.

## Encrypted scheduling and local privacy · development only

One-to-one chats can explicitly schedule ciphertext on the built-in server after checking the verified device set. Device drafts still need the chat open. Temporary retention includes the queue wait. Direct mode prohibits server scheduling. Changes to membership or server policy invalidate queued work. The running server rechecks permissions and active devices before sending, discards messages over 24 hours late, and removes pending work in the event transaction. Filtered phone snapshots omit the queue. Server operators can still see timing, routing and device metadata. An external Synapse host cannot run this queue.

Search can check up to 50 server folders or count text matches in 200 loaded events per chat. Covered messages are excluded. Three private file spaces use independent device-local encrypted stores under the current origin, account and slot. Backup restore requires the same slot and account. Concurrent writes use a version check. Android exports use a system document picker and a temporary two-minute page handle. Nearby Drop hands selected files to Android sharing. The receiving device, transport and transfer result depend on the chosen app.

Testing caught a hooks ordering issue, an incorrect argument in a search fixture and Java forward references. Corrected all three. SDK 35 Java and D8 compile passed. Isolated Synapse HTTPS acceptance passed using a capture transport for the pre-encrypted schedule request. SQLite tests separately exercise the built-in queue. Physical picker, sharing, background delivery and cross-device restore still require device tests.

Follow-up testing caught a stale SQL fixture after adding the absolute temporary expiry and a passphrase test that exceeded the default one-second UI wait under load. Updated the fixture, allowed five seconds for that assertion and verified the isolated Vault suite. All 175 server tests passed. Added picker return, lock, encrypted import, slot isolation and chat export tests. Decrypted JSON export now omits expired, removed and failed messages and strips private-view material even inside quotes. Audit JSON and EQ exports also use the Android save dialog. These exports can contain sensitive unencrypted information. The production web bundle still reports a large chunk warning.

## Contact removal and scheduled delivery

TypeScript, lint and the production web build passed. The full retest passed 354 UI tests and 175 server tests. The later export regression passed separately with the three privacy suites. An additional review found a remove-and-reconnect gap. Removal and blocking now first cancel both directions of pending delivery and clear storage votes and temporary signaling for that specific room. Historical messages retain their original classification. A contact change that fails after cancellation can still leave future sends canceled. Reconnecting cannot restore the deleted queue. Corrected a duplicate route identifier in a new test. Nine targeted server tests passed including gateway origin, device and conversation checks, account database lookups and pair-specific consent reset.

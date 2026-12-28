# Phase 6 validation — 2026-10-19

Branch: integration/locat-core. Base stabilization: 846a94b. No push, release, deployment, schema migration or media/account data modification.

## Results

- TypeScript check, ESLint, frontend suite and production build pass. Frontend: 309 tests / 71 files.
- Backend suite: 139 passed, zero failed, one existing Windows-only shell-test skip (140 total). New portable lifecycle tests run on Windows. Real FFmpeg/FFprobe tests include selected audio, 4K HEVC conversion, decoded exact seek scene, authorization/ownership and TLS coverage.
- Tool overrides used only in process environment: installed COUGAR FFmpeg 6.0, Krita FFprobe 8.0.1; Git OpenSSL on PATH. No machine-specific runtime defaults added.
- Firefox Playwright 157 installed into ignored workspace test-results/playwright-browsers. This is not the user's Firefox 158. Restricted sandbox caused Target crashed at newPage; authorized execution outside the restricted sandbox resolved launch. Initial missing OpenSSL and absent Firefox executable were resolved before playback testing.
- Firefox first Cinema scenario passed: real generated HEVC conversion decoded at 1920x1080, repeated selection, and simulated 503 error presentation. The 503 in that browser scenario is deliberately fulfilled by routing, not a real server failure.
- Firefox second scenario initially failed because readyState stayed 3 rather than 4. Updated the test to require playable future data, retaining decoded scene checks. It then passed decoded red/blue seek scenes, paused playback, IndexedDB checkpoint/reload restoration and resumed time progression, but failed the rapid-seek routing gate: no observed final start=2 request. That regression remains open. The test does not yet establish whether caching, input events or actual request suppression is responsible.

## Confirmed scope and remaining uncertainty

Portable tests reproduce startup and lifetime timeouts and conversion capacity 503s with exact reason codes. They reproduce the former cancellation misclassification, now fixed, and demonstrate an overlapping replacement survives old-worker cancellation. These are process doubles. Existing FFmpeg tests decode generated media; none verifies Onimusha_all_boss.mkv or the reported 90-second scenario. No actual movie path or bytes were available in this task context. Real long-duration Firefox 158 acceptance, sequential Windows late-seek performance, sustained network disconnection and high-load recovery remain unverified.

The current two-worker limit remains enforced; rapid seeks can truthfully return capacity 503 while earlier workers stop. Probe processes still have their independent two-worker limit and may run until completion/timeout after a disconnected preflight request. This is instrumented, not silently declared fixed. Raw FFmpeg stderr is deliberately not logged to avoid source-path/metadata disclosure; exit reason details may still require an operator's private controlled reproduction.

See live-transcoding-debug.md for every 503 path and capture instructions; seek-recovery-regression.md for simulated versus real-media coverage. Full all-49/ecosystem requirement scope is preserved. Existing large build-chunk warning remains.

Chromium comparison: both Cinema scenarios passed (9.9 seconds), including rapid source replacement and reload restoration.

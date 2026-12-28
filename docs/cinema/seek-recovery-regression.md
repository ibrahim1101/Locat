# Seek recovery regression coverage

Phase 6 adds portable process-double tests in server/mediaProcessor.test.mjs:

- Cancellation during startup completes normally with client_cancelled telemetry and releases its slot; a subsequent request gets an independent worker.
- Startup deadline and total stream deadline reproduce HTTP 503 with STARTUP_TIMEOUT and STREAM_TIMEOUT respectively.
- Two overlapping requests reproduce CONVERSION_CAPACITY on a third request. Canceling the old worker leaves the replacement alive and able to complete. Synthetic output in this test is not playable media.

Existing real FFmpeg tests exercise authorized file handles, missing executable, early exit without bytes, selected audio, remux, 4K HEVC/AAC to bounded H.264/AAC, and accurate decoded seek scene. The older shell-based stall test remains skipped on Windows; portable tests cover both timeout and cancellation there.

Existing frontend unit and browser scenarios cover initial conversion, pause/resume, forward seeks, repeated rapid seeks with held/aborted obsolete requests, stale element isolation, progress checkpoint and reload restoration. Browser readiness assertion now accepts HAVE_FUTURE_DATA (3) in addition to HAVE_ENOUGH_DATA (4): Firefox actually reached 3 for the short converted fixture, which is sufficient for the subsequent decoded-frame assertions. It does not guarantee uninterrupted playback.

Remaining acceptance: actual Onimusha movie at offsets 78/91, long playback, backward seeks in an actual browser, real network disconnect during sustained conversion, repeated high-load replacement/capacity recovery. Portable process doubles establish lifecycle behavior, not codec or browser compatibility. Existing browser requests aborted by routing do not establish real worker behavior during every disconnect timing window.

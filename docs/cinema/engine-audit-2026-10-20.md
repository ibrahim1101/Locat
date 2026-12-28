# Cinema engine audit and local acceptance

## Verified checkout

Starting branch `integration/locat-core`, HEAD `a0e615e`; `846a94b` and
`a0e615e` are ancestors. One worktree, configured GitHub origin, only the owner's
untracked master handoff at start. No remote fetch was performed; remote tracking
refs do not establish the current remote HEAD. Current owner instructions keep
development on integration and prohibit push/merge/deployment. The handoff's
suggested feature branch does not override that instruction.

## Actual implementation

- `server/media.mjs`: authenticated, owner/contact-scoped library, authorized open
  file handles, revocation watcher, MP4 byte-range Direct Play. Direct delivery
  remains a separate path from FFmpeg processing.
- `server/mediaProcessor.mjs`: FFprobe compatibility recommendations; stream-copy
  MP4 remux; H264/AAC conversion up to 1080p. Two conversion slots, startup/lifetime
  deadlines, cancellation and forced termination. Linux inherits a seekable
  authorized descriptor; Windows retains sequential pipe input.
- `src/integration/LiveVideoPlayer.tsx`: native video playback, explicit delivery
  selection, restart-based converted seeking, audio selection, local WebVTT,
  account-scoped resume and URL-based selection restoration.
- `server/mediaDiagnostics.mjs`: opt-in correlated lifecycle/backpressure events
  and `X-Locat-Stream-Id`; no raw stderr, credentials or original source paths.

There is no HLS/adaptive session engine or browser codec negotiation. Probe
recommendations do not prove decoder support. Existing durable same-server owner
sharing is implemented, but reciprocal cross-server media libraries, hosted
subtitles, artwork/metadata and native source setup remain incomplete. The
all-49 register and ecosystem roadmap remain unchanged; historical original-Locat
acceptance does not certify these paths.

## Reproductions and changes

1. **Confirmed startup buffering:** a generated 20-second long-GOP MP4 read at
   real-time speed produced no complete media fragment within 6.5 seconds before
   the fix. Empty initialization MP4 bytes alone cannot start playback. Disable
   x264 lookahead with `zerolatency` and force keyframes every two seconds.
   The regression parses a complete moof/mdat, actually decodes a frame from the
   received prefix while the process is still running, and verifies cancellation
   releases its slot. On this Windows host it now completes in about 1.9 seconds.
   Shorter GOP/no lookahead trades compression efficiency for startup latency.
2. **Confirmed Firefox repeat-URL failure:** the old seek test repeatedly failed
   after restoring `start=2` and seeking 0 -> 1 -> 2. The source was `start=2`, but
   no new final request reached routing and the timeline advanced unexpectedly.
   Unique bounded `request` values per converted-source revision resolve the
   regression. The server validates these as inert cache identifiers; they grant
   no access, carry no identity, and do not change authorization. Direct URLs are
   unchanged. The exact Firefox internal caching mechanism is an inference.
3. **Confirmed direct control race:** Chromium's sustained control test exposed a
   forward seek calculated from the pre-seek displayed position before native
   `timeupdate`. Update the displayed direct target synchronously. A regression
   exercises seek-to-zero, forward and backward without emitting timeupdate.
   Server Direct Play, range parsing and file delivery are unchanged.

These findings do not prove the complete cause of the reported Pi H264 failure
or original movie failure. They justify repairing progressive MP4 first; they do
not establish adaptive streaming or Plex-class completion.

## Reproduce local browser acceptance

Use a matching FFmpeg/FFprobe on PATH (or `LOCAT_FFMPEG_PATH` and
`LOCAT_FFPROBE_PATH`), OpenSSL, and installed Playwright Chromium/Firefox:

```powershell
npm.cmd run check
npm.cmd run lint
npm.cmd run test:all
npm.cmd run build
$env:LOCAT_BROWSER_ENGINE='firefox'
npm.cmd run test:browser -- browser-tests/cinema.spec.mjs
$env:LOCAT_BROWSER_ENGINE='chromium'
npm.cmd run test:browser -- browser-tests/cinema.spec.mjs
```

The same generated H264/AAC MP4 runs 60 seconds at normal speed in each mode,
checks decoded nonzero audio through Web Audio, pause/resume, +/-10 seconds and
a middle jump, plus successful HTTP MIME/status/correlation. Other scenarios
decode HEVC at 1080p, test repeated conversion selection/error presentation,
verify exact red/blue seek frames, pause, checkpoint/reload and rapid replacement.
The error-presentation 503 is deliberately mocked; backend tests separately
exercise actual timeout/capacity/spawn failures.

## Compact Pi host smoke (operator run only)

Final local results: check, lint, test:all and build pass; 310 frontend tests,
140 backend passed and one existing Windows shell skip. Both real Firefox and
Chromium suites pass all three scenarios in about 2.3 minutes each, including
nonzero decoded audio in both modes. Restricted-sandbox Firefox tabs crashed
before testing; authorized execution outside the sandbox resolved that tool
failure without disabling browser security features. The existing large build
chunk warning remains. No physical Pi, native app or original movie acceptance
is implied.

No deployment or service restart was performed. After separately approving and
making this commit available on the Pi, run from its application directory:

```sh
set -eu
command -v node ffmpeg ffprobe
node --version
ffmpeg -version | head -n 1
ffprobe -version | head -n 1
node --test server/mediaProcessor.test.mjs
```

This uses generated temporary files, loopback test servers and authorized test
handles; it does not use the production database, HDD media or systemd service.
Expected: all processor tests pass (including first-fragment decoding and worker
cleanup). This checks the Linux descriptor path, not hardware browser playback.

Physical gate still needed after an approved deployment: in Firefox play the same
known-working H264 MP4 using Converted Stream for 60 seconds, pause/resume,
+/-10 seconds and middle seek, then repeat Direct Play. If conversion fails,
capture only response status, Content-Type, `X-Locat-Stream-Id` and matching
sanitized lifecycle events. Hardware audio/output, original 4K movie throughput,
HDR/tone mapping, long sessions and sustained network disruption remain pending.

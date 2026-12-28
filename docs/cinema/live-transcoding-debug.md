# Live transcoding investigation — Phase 6

The reported Onimusha_all_boss.mkv start=78 HTTP 503 has not been reproduced. Its response body/server trace was not supplied. A successful base URL does not identify which of the following paths failed. No claim is made that the approximately 90-second failure is fixed.

## Complete 503 inventory

Line references are for this Phase 6 tree in server/mediaProcessor.mjs. Every converted GET first probes in server/media.mjs:99, so probe errors also reach the stream endpoint. server/index.mjs:356 serializes status/message as JSON before headers, otherwise destroys the response.

| Code | Line | Trigger / process state / lifecycle |
| --- | --- | --- |
| PROBE_CAPACITY | 34 | Two probes active; no new child allocated |
| PROBE_TIMEOUT | 43 | Probe exceeds 8 seconds; input destroyed and child killed |
| PROBE_INPUT | 45 | Authorized handle read fails; probe killed |
| PROBE_METADATA_LIMIT | 47 | Probe stdout exceeds 256000 characters; killed |
| PROBE_STDERR_LIMIT | 48 | Probe stderr exceeds 16000 bytes; killed |
| PROBE_SPAWN | 49 | FFprobe spawn error; no usable process |
| PROBE_EXIT | 52 | Nonzero probe close; child already stopped |
| PROBE_METADATA | 59 | Invalid probe JSON/metadata; child already stopped |
| CONVERSION_CAPACITY | 71 | Two conversion workers active, including workers still shutting down; no new worker, Retry-After: 10 |
| FFMPEG_SPAWN | 87 | FFmpeg spawn error; slot released |
| STARTUP_TIMEOUT | 93 | No stdout within 30 seconds; terminate then force kill after one second; slot released after close |
| FFMPEG_EARLY_EXIT | 97 | Worker closes before stdout; no HTTP success committed |
| STREAM_TIMEOUT / INPUT_READ | 97 | Lifetime deadline (4 hours) or sequential input read error before readiness; killed worker closes, classified by stop reason |
| stop reason at readiness | 100 | Output races termination; prevents committing success for stopped worker |

All probe/converter paths can occur on initial load, seek or reconnect because each is an independent request. Pause does not itself request or cancel conversion; browser buffering/disconnection behavior may. No shared transcoding session cache, reuse, or cross-request process replacement exists: each request owns a child and authorized handle. A canceled request cannot directly kill another request's child. Capacity contention remains possible during rapid overlapping requests. Tests reproduce that precise 503 as CONVERSION_CAPACITY; it is not evidence that it caused the reported movie failure.

## Confirmed defect and fix

Previously a response close during startup killed FFmpeg, then its close rejected with generic 503 “could not produce an MP4 stream.” A normal disconnect was therefore indistinguishable from genuine early exit. Cancellation is now idempotent, records CLIENT_CANCELLED, resolves normally, and waits for worker close before releasing capacity. Finished responses no longer initiate unnecessary termination. Timeout, input failure, spawn and early exit have separate codes. A disconnected response is checked before allocation and again after spawn. Per-request ownership is retained; no authentication or root authorization was relaxed.

## Protocol and frontend inspection

server/index.mjs:163-175 validates mode, unique query keys, integer start 0..86400 and audio index. server/media.mjs:98 accepts only absent Range or bytes=0- for conversion; other ranges return 416, not 503. Starts outside the probed duration return 416. Direct delivery uses byte ranges; converted delivery sends 200 video/mp4 without Content-Length or Accept-Ranges, with private/no-store, nosniff, same-origin and inline headers. Initial stdout is only MP4-byte readiness, not proof of decodable frames. Nonzero exits after headers destroy the stream rather than send JSON.

LiveVideoPlayer uses keyed video replacement for seeks, absolute offsets, preserved play/pause intent, delayed old-element unload and stale-element guards. Reload restores the saved mode/audio/position. No source evidence establishes that an old request terminates a new worker. Windows uses sequential authorized pipe input and output-side -ss, so late seeks can take substantially longer than Linux inherited-handle seeking and reach the startup deadline. This remains a hypothesis for the movie, not a confirmed cause. No pathname reopening or HLS rewrite was introduced.

## Capturing the real failure

Set LOCAT_MEDIA_DIAGNOSTICS=1 in the server environment and restart. Default logging is off. Match the failed response X-Locat-Stream-Id header to JSON request, response_finish/close, request_error, session_created/cleanup, worker_spawn/ready/exit/stop, stream_failed, client_cancelled and backpressure/drain events. Logs include a fresh UUID, rehashed media identifier, mode, integer start, status/reason and exit code/signal. They exclude executable arguments, raw stderr, paths, filenames, authentication headers and cookies. Retain the response error text and events around starts 78 and 91, including earlier requests. Disable diagnostics after capture. No session reuse event is emitted because no reuse occurs.

Probe failures have distinct request_error codes and probe_spawn/probe_exit telemetry. Backpressure events are emitted once per blocked/drained transition and may be frequent when opt-in logging is enabled. A worker readiness event does not imply successful browser decoding.



## Numeric worker progress

With LOCAT_MEDIA_DIAGNOSTICS=1, worker_progress events contain only parsed numeric frames, fps, outputSeconds, outputBytes, speed, and a complete flag. FFmpeg reports approximately once per second. speed is encoded media time divided by elapsed processing time; a sustained value below 1 can indicate conversion slower than real time, but short startup samples are not a hardware benchmark. No raw stderr or source/relay URL is logged. These are host diagnostics, not a browser buffer or decoded-playback measurement.

H264 with incompatible audio may use Direct stream: video packets are copied and the selected audio is converted to AAC. This avoids video encoding but still depends on browser MP4/H264/AAC support. It starts at the beginning; seeking continues to require full conversion. HLS/ABR delivery and physical Pi acceptance remain pending.

Post-startup OUTPUT_STALL: a worker producing no stdout for 60 seconds while the consumer is actively draining is terminated and its slot released after close. Paused stdout or writable backpressure resets the no-output clock; the independent four-hour lifetime cap remains. Initialization bytes alone still do not establish decoded playback. No HLS session/cache/ABR implementation is implied.

Manual conversion resolution: Playback options offers1080p(default),720p and480p maximum height. Choose Convert to apply the draft; seeks/reopen retain the applied browser-local setting. Only exact allowed heights are accepted for transcode URLs; direct/remux reject the query. Scaled output stays within1920x1080,1280x720 or854x480 and preserves aspect ratio/even dimensions without upscaling. These are fixed profiles, not adaptive bitrate/HLS or Pi real-time acceptance.

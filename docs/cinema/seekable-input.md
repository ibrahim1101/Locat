# Seekable authorized media input

The source transport is shared by FFprobe and FFmpeg. Linux opens the inherited
authorized descriptor through `/proc/self/fd/3`. Other hosts use an ephemeral
HTTP byte-range relay bound only to `127.0.0.1` on an OS-selected port. The relay
serves the existing file handle through positional reads; it never reopens the
source pathname. No source copies, database changes or original media writes
are needed.

Each worker gets a separate 256-bit random capability path. Exact Host/path and
GET/HEAD checks apply; requests with Origin are denied. The URL contains no
account credential and must never enter diagnostics. FileHandle ownership stays
with the media authorization layer. File replacement does not redirect the open
handle. Each relay limits headers, connections and active readers, uses 64 KiB
read buffers, and closes connections and pending handlers before handle release.
It has no public bind, path selector, CORS grant or directory listing.

The capability is a short-lived local process input, not an authenticated public
stream route. A local OS user with authority to inspect worker arguments could
see it while active; this does not establish native storage protection. Caller
session/root/contact authorization remains mandatory at the public media route,
and revocation destroys that response, stops the child and closes its relay.

Input format probing is restricted to the supported MP4/MOV, Matroska/WebM and
AVI demuxers, excluding playlists/concat/network instruction formats disguised as
movie files. Linux does not incur the relay's HTTP overhead. Internal pipe mode
is retained for deterministic worker doubles and compatibility tests, with
accurate output seeking; it is no longer the default on Windows/macOS.

Preflight requests now pass a disconnect signal to FFprobe. Cancellation kills
the worker, escalates after one second if necessary, waits for actual process
close and closes the source before releasing the global probe slot. A
pre-aborted inspection spawns nothing. Diagnostics distinguish normal cancelled
inspection from probe failure. Limits remain two probes and two conversions.

Regression coverage includes pathname replacement, suffix/bounded/invalid
ranges, HEAD, wrong capability/Host/Origin/method, closed URL denial, aborted
reader recovery and independent relays. A generated 120-second H264/AAC MP4 has
its moov moved beyond a 64 MiB gap. Real FFprobe reads its duration and real
FFmpeg seeks to 90 seconds, decodes the blue scene, reads less than half the gap
across both operations and leaves the original handle open. This exercises the
portable relay even on Linux; the inherited descriptor path still needs Linux
acceptance. It does not measure the original movie or Pi throughput.

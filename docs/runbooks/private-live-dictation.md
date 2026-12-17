# Private live dictation

The server can stream one microphone track to the resident NeMo service.
A native Rust caller can share a new capture or replay one selected recording
for qualification. Normal dictation remains local. No desktop control enables
remote microphone streaming.

## Enable on an authenticated node

1. Configure [organization authentication](yap-server-node-setup.md#phase-7-application-authentication-mode).
   Start the [resident NeMo service](../../infra/yap-server-node/nemotron-nemo-server.sh)
   from the same revision using its locked checkpoint and private storage.
2. In the private application environment, set `YAP_SERVER_LIVE_ASR=nemotron-nemo`.
   Set `YAP_NEMOTRON_NEMO_ENDPOINT` to the numeric loopback HTTP origin of the
   service, typically `http://127.0.0.1:18001`. Supply its existing
   `YAP_NEMOTRON_NEMO_API_KEY` through the private environment. Keep this key
   out of the WebSocket client and logs.
3. Start the application. It opens a decoder without audio to check the live
   endpoint against the [serving lock](../../server/nemotron-nemo-serving.lock.json).
   Invalid configuration or a failed probe stops startup. Remove
   `YAP_SERVER_LIVE_ASR` to restore admission-only operation.
4. Check `capabilities.liveStreaming` on `GET /v1/health`. It records startup
   capability. Each decoder also checks model and runtime identity before
   sending PCM. Capacity may change between these checks.

The WebSocket listener defaults to `127.0.0.1:18766` on the application host.
Use the approved live origin, `/v1/live`, the `yap.live.v1` subprotocol and
the organization bearer header. The REST port does not provide WebSocket
discovery. External access requires a separately approved secure edge.

## Share one new microphone capture

Call [`live::actions::start_private_dictation`](../../desktop/src-tauri/src/live/actions/start.rs)
with the app handle, approved origin, fixed language, cancellation receiver
and a short callback for replaceable previews. This requires the usual local
setup. The caller binds the approved account and origin before starting.
Only a newly installed local capture can trigger a credential request.
An existing recording cannot be attached to a new request.

The coordinator queues each prepared frame for local recording first.
A separate queue holds up to 64 shared frames for the private connection.
If it fills, the remote attempt ends. Audio gaps, disconnects and remote
cancellation also leave the local recorder and local speech engine running.
Use the ordinary stop action to end capture. Never treat a preview as final.

After stop the client allows ten seconds for local commit and verification.
It compares the session metadata and SHA-256 of all transmitted PCM with
the verified local WAV before sending `session.finish`. A missing commit,
mismatch or capture beyond 2,293,760 samples prevents a remote result.
Only the native caller receives that result. There is no automatic retry
or replacement of the local transcript.

## Replay a saved desktop dictation

The [native operation](../../desktop/src-tauri/src/server_connector/dictation.rs)
is `ServerConnector::transcribe_selected_dictation`. A native caller supplies
the approved origin, one selected `CommittedCapture`, a fixed language, a
cancellation receiver and a callback for replaceable preview text. The origin
must match the current approved account configuration. The operation never
discovers a second port. There is no webview command for this operation.

The [recording reader](../../desktop/src-tauri/src/audio/recording/dictation.rs)
checks the selected commit, its sidecar and a bounded WAV snapshot before
requesting credentials. It accepts a continuous microphone dictation with
1 to 2,293,760 samples. The largest snapshot contains 4,587,520 PCM bytes and
a 44-byte WAV header. The client sends only the PCM, strips locale and country
hints, omits the device identifier and assigns a fresh session ID per attempt.
It binds the result to the SHA-256 of the local commit file.

Sending or dropping the cancellation sender stops the attempt. The client
completes a declaration and its binary message together before sending a cancel.
A disconnect, rejected result or account change leaves the local recording
and any local transcript untouched. A retry requires a new explicit operation.
The caller receives a verified result in memory only after both terminal events.

## Check HTTPS and WSS on one origin

The [signed connector test](../../verification/authenticated-connector-server.py)
uses temporary recordings, synthetic identity and the real private loopback
servers with [simulated NeMo steps](../../server/tests/live/nemo_fixture.py).
On Linux with the locked server environment and desktop build prerequisites,
run the following command from the repository root.

```sh
server/.venv/bin/python verification/authenticated-connector-server.py
```

On Windows use [the PowerShell launcher](../../verification/test-authenticated-server-connector.ps1).
The runner builds the Rust test binary before issuing the short-lived bearer.
It requires a passing result for direct HTTP, direct WebSocket and a combined
HTTPS/WSS session.

The [TLS fixture](../../verification/connector_tls.py) listens on a temporary
loopback port. The Rust test resolves `connector.test` to that socket and
trusts a temporary certificate authority only in its test clients. The test
checks health and protected access, then sends synthetic microphone samples
through the coordinator and requires a preview before stop. It verifies the
final result against the recording commit. Unknown issuers, incorrect hostnames,
invalid credentials and attempts to change the approved origin must fail.

The fixture is only for verification. It does not configure system trust, an
external endpoint or discovery. Physical microphones, real inference and the
IT-managed edge still require separate qualification.

## Send an explicitly selected recording

Follow the [event schema](../../server/openapi/live-events.schema.json).
For a short qualification run, use licensed, non-sensitive audio.

- In `session.start`, select `server_live`, dictation, one captured microphone,
  and a top-level fixed `languageBcp47` from the serving lock. Omitting the
  language selects transport validation only. Metadata hints never enable ASR.
- Wait for `session.accepted`. Send mono PCM16 little-endian at 16 kHz.
  Each `audio.chunk` declares a SHA-256 and length, followed immediately by
  binary data. Use contiguous zero-based sample indices with inclusive ends.
  For example, 1,600 samples occupy 3,200 bytes and span 0 through 1,599.
- Replace the display with each newer `transcript.partial`. A revision may
  change all text. The server claims zero stable milliseconds until finish.
- Send `session.finish` with `lastAudioEventSequence` and the SHA-256 of the
  completed client capture manifest in `captureManifestSha256`. The server
  checks each chunk and binds the supplied manifest identifier to the final
  result. It cannot verify a manifest it never receives. Verify this reference
  against local capture state before saving a result.
- Accept `transcript.final` followed by `session.finished` with status
  `complete`. The final carries model provenance and reports unavailable word
  alignment. A gap, failed provider, or cancellation cannot produce a complete
  transcript. Preserve the local recording on failure.

## Bounds and recovery

One decoder advances in 17,920-sample frames with a short padded final frame
when needed. For any nonempty input of N samples, exactly ⌈N / 17,920⌉ frames
are required. The framer holds the last full frame until another sample or
finish establishes whether it is terminal. Only valid samples count.

The [desktop packetizer](../../desktop/src-tauri/src/server_connector/dictation/packets.rs)
sends each live packet when enough samples arrive and flushes the tail on
stop. Replay sends the first packet immediately and waits 1,120 ms between
packets. For
F = 17,920 and N > 0, the first packet ends at the exclusive offset
min(N, F + 1). Every subsequent packet starts at the previous end and advances
by at most F. Induction gives the exclusive end min(N, kF + 1) after packet k.
The ranges are disjoint, cover all N samples and require at most 128 packets
for N ≤ 128F. The wire format uses the exclusive end minus one.

The service shares eight slots between batch jobs and live decoders.
A live session accepts up to 128 ranges, 512 events and 128 model frames
(143.36 seconds). A range may contain at most 256 KiB. The pending PCM buffer
holds at most 512 KiB per recognition worker. The maximum output is 8 KiB of
UTF-8 text. Small packets can exhaust the range limit well before the time
limit. Each wait for a dispatchable frame or finish times out after 35 seconds.

Reconnect within 30 seconds with the same owner and identical start event.
Replay complete declarations and their binary frames. Exact duplicates do
not advance inference. The server keeps up to 64 terminal records in memory,
including successful transcript events, for 30 seconds. Deduplicate by
`finalEventId`. A new provider connection cannot resume a decoder. After
provider loss start a new session with explicitly selected audio.

[Loopback tests](../../server/tests/live/test_inference.py) exercise the full
server path with a simulated decoder. GPU quality, latency, resource usage,
and mixed-owner fairness still need measurement on the approved ARM64 node.

# Private live dictation

The server can stream one microphone track to the resident NeMo service.
This opt-in path is for qualification on a private node. The desktop still
requires a separate integration and explicit permission to send audio.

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

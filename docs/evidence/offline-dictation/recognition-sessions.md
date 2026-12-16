# Live recognition sessions

A warm recognizer can be idle. Previously the worker used zero for the idle
session ID and compared it directly with the requested ID. Stopping session
zero could therefore return `Completed` without receiving any audio.

## Ownership

- [SessionStream](../../../desktop/src-tauri/src/live/runtime/stream_session.rs) owns the bounded channel, cancellation, worker lifetime and stop deadlines.
- The [recognition worker](../../../desktop/src-tauri/src/live/runtime/stream_session/recognition.rs) keeps the engine and language router warm. A dictation owns its samples, counters and source intervals. Only an accepted frame can create one. The worker checks capture and stream ownership before each frame, including midway through a batch.
- [DecodeBuffer](../../../desktop/src-tauri/src/live/runtime/stream_session/recognition/chunks.rs) owns the incomplete chunk. Only this module needs to know which samples it can borrow directly.

The worker holds at most one dictation. A matching stop takes that value
before finalizing it. An idle, stale or repeated stop leaves the value
unchanged and returns `NoStream`. A failed start has no engine audio to
flush. A routing failure still drains previously routed audio. Both
failures return `Disconnected`. Replay requires both an idle worker and
an idle capture owner.

## Sample accounting

Consider one language interval between flushes. For a positive chunk size
`C` and `N` samples submitted in order, write `N = qC + r`, where
`0 ≤ r < C`. After each push, the decoder has received exactly the first
`qC` samples and the buffer holds the last `r`.

Initially both parts are empty. Given another slice, if it cannot complete
the pending chunk, appending it preserves the invariant. Otherwise the
buffer emits that chunk using exactly the missing prefix, if needed.
Splitting the remaining slice into whole chunks and a remainder preserves
order and consumes disjoint ranges. The remainder is shorter than `C`.
This proves the invariant by induction. A flush emits the remainder once
and clears it. Across intervals of lengths `Nᵢ`, the decoder receives
`Σ Nᵢ` source samples in `Σ ceil(Nᵢ / C)` calls. Engine-added end padding
is outside that count.

At 17,920 samples per chunk, the buffer requests 70 KiB of sample storage
per dictation. The old worker initially requested 140 KiB and could grow
before compacting. The new buffer never needs to grow, and whole chunks
after the initial partial chunk are borrowed. This bound covers the
buffer alone. It excludes incoming frames, routing, model memory and
transcript history.

## Reproduction

From the repository root in the native development environment, run

```sh
cargo test --locked --manifest-path desktop/src-tauri/Cargo.toml --lib live::runtime::stream_session
python3 verification/test-desktop-dictation.py --installed-models "$YAP_MODELS_DIR"
```

The Rust tests enumerate all partitions of lengths 0 through 12 for
chunk sizes 1 through 8, or 32,768 cases. They compare each emitted
prefix and pending suffix with the original input. Production-size tests
cover empty pushes, frame and chunk boundaries, storage growth and a
language change. The installed-model check uses the locked speech fixture,
silence and a second speech pass. It also checks idle, mismatched and
duplicate stops around live dictation and saved replay.

On Linux with the local Nemotron model, both speech passes matched the
reference and 118,960 silence samples produced no text. These checks cover
one fixture and selected session sequences. They do not establish general
recognition accuracy, scheduling correctness under all interleavings or
a change in end-to-end latency.

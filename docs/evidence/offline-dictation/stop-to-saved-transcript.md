# From push-to-talk release to saved text on Linux

One 7.435-second LibriSpeech reading produced a complete, readable original and revision **1.15 seconds after releasing the shortcut on the first capture, then 1.45 and 1.78 seconds on two warm captures**. The first capture loaded the recognizer while the shortcut was held. All three captured the 23 reference words, kept focus in Mousepad, and offered Copy for the new recording in Home. The table separates native stages from actions observed through WebKitGTK accessibility. [Fixture, reference and CC BY 4.0 attribution](../../../server/model-pools.lock.json) · [Installed editor workflow](../design-refresh/2026-12-02/product-flows.md#finishing-dictation-in-another-app)

| Seconds since sending the key release | First capture | Second | Third |
| --- | ---: | ---: | ---: |
| Capture shutdown reported | 0.062 | 0.049 | 0.051 |
| Native recognizer reported final decode | 1.129 | 1.438 | 1.775 |
| Complete text and original revision present | 1.147 | 1.448 | 1.784 |
| Saved-text notice observed in the overlay | 1.499 | 1.882 | 2.246 |
| After opening Home, the new recording’s Copy control observed | 1.695 | 2.000 | 2.931 |

The process used the stock Debian development package at `d5c30a71` in a private extraction. Its running ELF matched the previously installed executable (SHA-256 `f579d5b771e20988f9d4b0bb8d0d6cf101cdeaa1baac9bce1ece22e89493e51d`). In a fresh offline X11 desktop, select American English, open Library, focus Mousepad and hold Ctrl+Shift+Space. After the native recording receives its first PCM frames, play the fixture through a PulseAudio monitor, then release the shortcut as playback ends. Observe the native ASR log, the new committed original and matching revision, the saved notice, then open Home and activate the recording’s Copy control. The timer starts before sending the key-up events, which took 43–63 ms. The artifact watcher polled at 8 ms intervals. The last two rows include accessibility polling and explicit navigation. They bound observed availability and cannot isolate renderer paint time. [Keyboard and persistence contract](../../specs/live-dictation-client-ux.md)

Nemotron 3.5 0.6B 1120 ms INT8 attached 6,096 ms after the first capture request and 7/11 ms after the subsequent requests in the same process. The first capture retained all 160 pre-roll packets. Its model load overlapped part of the speech. The three complete 16 kHz WAVs contained 123,437 / 123,692 / 121,140 frames, including the silence around playback. Each had continuous capture and language coverage, zero reported packet drops, and the same 122-byte LF-terminated transcript (SHA-256 `d8f79d20b29a9c8d707ba18b1ba6f43ab2d704f9a3c77d5c29a043840d542ee1`). The collection used a shared AMD EPYC 9V74 host with a four-CPU quota and WebKitGTK 2.54.3. These three trials do not establish a cold-versus-warm speed ranking, physical microphone latency, release-build latency, or general recognition quality. [Locked model and native accuracy scope](three-reader-native-holdout.md)

## Measure the final source chunk and model flush

The existing `nemotron_profile` example reports three additional fields. `partial_chunk_samples` counts the real input frames left after complete 1,120 ms chunks. `partial_chunk_us` times feeding that last partial chunk and collecting its result; both fields are zero at an exact chunk boundary. `finish_us` times the normal model finish, including feeding 1.5 seconds of synthetic silence, signaling end of input, decoding available frames, and reading final text. The existing `decode_ms` includes both phases. All three fields are available in single-clip output and in each JSON row from `--batch`. [Profiler](../../../desktop/src-tauri/examples/nemotron_profile.rs) · [Normal finish behavior](../../../desktop/src-tauri/src/live/stream.rs)

On a separate batch replay of the three saved WAVs, feeding the residual PCM took **236–242 ms** and model finish took **459–485 ms**. These are file-to-recognizer timings. Live input can leave work queued at release, and the two trials experienced different host load. Subtracting these numbers from the live measurements would misattribute that time to the renderer. In the live trial the complete original and revision appeared 9–17 ms after the native finish report. Waiting to observe the accessible notice added 352–463 ms, including the driver's own polling. The previous and updated profilers returned byte-identical hypotheses for all six inputs below. The three file replays matched all 23 reference words under the project scorer. Their raw spacing, and one comma, differed from the saved application transcripts.

| Profiler input | Frames | Residual frames | Residual feed ms | Model finish ms |
| --- | ---: | ---: | ---: | ---: |
| First saved capture | 123,437 | 15,917 | 242 | 459 |
| Second saved capture | 123,692 | 16,172 | 236 | 459 |
| Third saved capture | 121,140 | 13,620 | 238 | 485 |
| Original LibriSpeech fixture | 118,960 | 11,440 | 251 | 240 |
| OHF-Voice Mike `time_0009` (“midnight”) | 11,520 | 11,520 | 1 | 242 |
| Digital silence, one exact model chunk | 17,920 | 0 | 0 | 796 |

To repeat the file comparison, use the verified model and environment from the [native holdout](three-reader-native-holdout.md#runtime-and-limits). From `desktop/src-tauri`, run `cargo run --locked --example nemotron_profile -- --batch /path/to/saved.wav ../../server/tests/fixtures/asr/2086-149220-0033.wav`. Use complete saved WAVs from the normal capture route for the first three cases. Their lengths vary with input framing. The exact short clip is identified in the [holdout manifest](three-reader-native-holdout.csv). Generate the silence control with exactly 17,920 mono signed PCM16 zero samples at 16 kHz. It returned an empty transcript. The profiler is optional and runs entirely on-device. Any proposed change to finalization should retain the complete recorded audio and be qualified against phrase endings across additional readers and physical microphones.

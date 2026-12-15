# From push-to-talk release to saved text on Linux

One 7.435-second LibriSpeech reading produced a complete, readable original and revision **1.15 seconds after releasing the shortcut on the first capture, then 1.45 and 1.78 seconds on two warm captures**. The first capture loaded the recognizer while the shortcut was held. All three captured the 23 reference words, kept focus in Mousepad, and offered Copy for the new recording in Home. The table separates native stages from actions observed through WebKitGTK accessibility. [Fixture, reference and CC BY 4.0 attribution](../../../server/model-pools.lock.json) · [Installed editor workflow](../design-refresh/2026-12-02/product-flows.md#finishing-dictation-in-another-app)

| Seconds since sending the key release | First capture | Second | Third |
| --- | ---: | ---: | ---: |
| Capture shutdown reported | 0.062 | 0.049 | 0.051 |
| Native worker reported stream completion | 1.129 | 1.438 | 1.775 |
| Complete text and original revision present | 1.147 | 1.448 | 1.784 |
| Saved-text notice observed in the overlay | 1.499 | 1.882 | 2.246 |
| After opening Home, the new recording’s Copy control observed | 1.695 | 2.000 | 2.931 |

The process used the stock Debian development package at `d5c30a71` in a private extraction. Its running ELF matched the previously installed executable (SHA-256 `f579d5b771e20988f9d4b0bb8d0d6cf101cdeaa1baac9bce1ece22e89493e51d`). In a fresh offline X11 desktop, select American English, open Library, focus Mousepad and hold Ctrl+Shift+Space. After the native recording receives its first PCM frames, play the fixture through a PulseAudio monitor, then release the shortcut as playback ends. Observe the native ASR log, the new committed original and matching revision, the saved notice, then open Home and activate the recording’s Copy control. The timer starts before sending the key-up events, which took 43–63 ms. The artifact watcher polled at 8 ms intervals. The last two rows include accessibility polling and explicit navigation. They bound observed availability and cannot isolate renderer paint time. [Keyboard and persistence contract](../../specs/live-dictation-client-ux.md)

One additional capture on the same stock Debian build (`d5c30a71`, 122,559 frames, WAV SHA-256 `576c929a95463d4f298ea75274899fd2e32022568464911bdd556978f47cc0ac`) compared two observers on the same release. Before releasing the shortcut, locate the **Yap Live** AT-SPI status node. Read it at 5 ms intervals after release while the original observer waits for publication and searches both application trees. The complete revision appeared at 1,116.6 ms, the scoped observer read **Transcript saved. Copy it from Home.** at 1,127.2 ms, and it found **Open Home** showing inside the overlay at 1,145.5 ms. The whole-tree observer found the same notice at 1,389.1 ms, 261.9 ms later. These are accessibility observations. First paint and spoken announcement timing remain unmeasured. [Native completion](../../../desktop/src-tauri/src/live/actions/stop.rs) · [Overlay subscription](../../../desktop/src/components/live/live-overlay-host.tsx)

Nemotron 3.5 0.6B 1120 ms INT8 attached 6,096 ms after the first capture request and 7/11 ms after the subsequent requests in the same process. The first capture retained all 160 pre-roll packets. Its model load overlapped part of the speech. The three complete 16 kHz WAVs contained 123,437 / 123,692 / 121,140 frames, including the silence around playback. Each had continuous capture and language coverage, zero reported packet drops, and the same 122-byte LF-terminated transcript (SHA-256 `d8f79d20b29a9c8d707ba18b1ba6f43ab2d704f9a3c77d5c29a043840d542ee1`). The collection used a shared AMD EPYC 9V74 host with a four-CPU quota and WebKitGTK 2.54.3. These three trials do not establish a cold-versus-warm speed ranking, physical microphone latency, release-build latency, or general recognition quality. [Locked model and native accuracy scope](three-reader-native-holdout.md)

## Measure the final source chunk and model flush

The existing `nemotron_profile` example reports three additional fields. `partial_chunk_samples` counts the real input frames left after complete 1,120 ms chunks. `partial_chunk_us` times feeding that last partial chunk and collecting its result; both fields are zero at an exact chunk boundary. `finish_us` times the normal model finish, including feeding 1.5 seconds of synthetic silence, signaling end of input, decoding available frames, and reading final text. The existing `decode_ms` includes both phases. All three fields are available in single-clip output and in each JSON row from `--batch`. [Profiler](../../../desktop/src-tauri/examples/nemotron_profile.rs) · [Normal finish behavior](../../../desktop/src-tauri/src/live/stream.rs)

On a separate batch replay of the three saved WAVs, feeding the residual PCM took **236–242 ms** and model finish took **459–485 ms**. These are file-to-recognizer timings. Live input can leave work queued at release, and the two trials experienced different host load. Subtracting these numbers from the live measurements would misattribute that time to the renderer. In the live trial the complete original and revision appeared 9–17 ms after the native worker reported stream completion. Waiting to observe the accessible notice added 352–463 ms, including the driver's own polling. The previous and updated profilers returned byte-identical hypotheses for all six inputs below. The three file replays matched all 23 reference words under the project scorer. Their raw spacing, and one comma, differed from the saved application transcripts.

| Profiler input | Frames | Residual frames | Residual feed ms | Model finish ms |
| --- | ---: | ---: | ---: | ---: |
| First saved capture | 123,437 | 15,917 | 242 | 459 |
| Second saved capture | 123,692 | 16,172 | 236 | 459 |
| Third saved capture | 121,140 | 13,620 | 238 | 485 |
| Original LibriSpeech fixture | 118,960 | 11,440 | 251 | 240 |
| OHF-Voice Mike `time_0009` (“midnight”) | 11,520 | 11,520 | 1 | 242 |
| Digital silence, one exact model chunk | 17,920 | 0 | 0 | 796 |

To repeat the file comparison, use the verified model and environment from the [native holdout](three-reader-native-holdout.md#runtime-and-limits). From `desktop/src-tauri`, run `cargo run --locked --example nemotron_profile -- --batch /path/to/saved.wav ../../server/tests/fixtures/asr/2086-149220-0033.wav`. Use complete saved WAVs from the normal capture route for the first three cases. Their lengths vary with input framing. The exact short clip is identified in the [holdout manifest](three-reader-native-holdout.csv). Generate the silence control with exactly 17,920 mono signed PCM16 zero samples at 16 kHz. It returned an empty transcript. The profiler is optional and runs entirely on-device. Any proposed change to finalization should retain the complete recorded audio and be qualified against phrase endings across additional readers and physical microphones.

## Saving immediately after final text

On a later installed Debian development build, the stream worker still slept after publishing final text and before acknowledging stop. With the same LibriSpeech reading and catalog-verified model, a sleep-only system-call trace measured **180.163 ms** in that wait. Reusing the existing final-segment publication removed the wait. The capture drain, final decode, session check, timestamped text and durable commit order stayed the same. The historical worker timings in the first table include the wait. The separate file profiler measures model finish alone. [Stream worker](../../../desktop/src-tauri/src/live/runtime/stream_session.rs) · [Stop and save](../../../desktop/src-tauri/src/live/actions/stop.rs)

The comparison used installed builds from `9973524f` and `78a9ecdb` (ELF SHA-256 `964e935a9456e103ec31c82dd18608de805716edf5329fc54670e848c67e7273` and `469f5dc4e5927f6101b42689d2c41591793ef5be6605efecbd2c800f8d925cb7`). Wait for both the first PCM frames and the local adapter before playing the reading. Across four baseline and three updated captures, the original, revision and clipboard matched the same 122 bytes. Every completed capture had zero sink drops, and the WAV and sidecar matched their commit hashes. In separate traced runs, key release to readable original and revision took 1,054 ms and 598 ms respectively. The updated process requested zero 180 ms sleeps. Untraced times overlapped (746–2,412 ms baseline, 882–1,084 ms updated). A third untraced candidate playback timed out on the shared host before completing the input. These trials establish the removed wait. Physical microphone and end-to-end timing distributions remain unmeasured.

One separate baseline capture finished before its 9.704-second cold model load. It saved all 121,784 audio frames and a sidecar without producing a transcript revision. That capture never entered the final-text path.

## First shortcut after Repair

On December 15, 2026, two offline Linux trials used the background loading change in [PR #416](https://github.com/ZoOtMcNoOt/yap/pull/416). **Releasing the shortcut before the model finished loading saved audio alone in both trials.** The next shortcut in the same process attached the recognizer quickly, but only one of those recordings produced a complete revision. These observations came from a shared host under variable load. They cannot establish a release latency target.

| Playback and model state at key release | Saved 16 kHz frames | Observed audio commit after release | First saved text after release | Separate replay of saved WAV |
| --- | ---: | ---: | --- | --- |
| Streamed, loading | 197,687 | 0.41 s | None | 4 word edits |
| Streamed, warm | 137,592 | 8.63 s | 8.65 s, complete | 0 edits |
| Preloaded, loading | 127,082 | 0.23 s | None | 0 edits |
| Preloaded, warm | 131,105 | 20.10 s | 20.30 s, partial | 0 edits |

All four WAVs and capture sidecars matched their commit hashes. No capture reported a gap, sequence overflow or degraded recording sink. For both warm recordings the saved bytes matched the first revision and all 23 reference words matched after normalization. The preloaded warm session timed out during finalization. It lacked complete language evidence, and the [installed dictation check](../../../verification/check-installed-dictation.py) rejected it. Its correct words do not qualify it as complete.

The first trial streamed playback with a 60 ms buffer. Three waveform probes found inconsistent offsets, so that trial cannot isolate recognition errors from playback interruptions. For the repeat, PulseAudio cached the entire fixture before starting Yap. On the saved audio from both repeat sessions, the [waveform check](../../../verification/test-macos-live-dictation.py) found a constant offset across all three probes and whole-clip cosine similarity of 0.999234. Running the offline profiler on those files decoded them in 4.83 and 4.36 seconds. The first file demonstrates that speech can remain recoverable when live recognition never attaches. The replay used a separate process and did not publish text to the recording.

### Repeat the comparison

1. Use the Linux x86-64 WebDriver development build with the [verified local model](three-reader-native-holdout.md#runtime-and-limits), a disposable US English profile, Xvfb and a loopback-only network namespace. Set an ALSA PulseAudio default input to a private 16 kHz mono PCM16 null sink monitor. Use the WAV and reference from the [fixture lock](../../../server/model-pools.lock.json). For the repeat, use `pactl upload-sample` before launch and `pactl play-sample` during capture.
2. With authentic model files and a stale verification marker, choose **Settings → System → Repair**. When Reinstall appears, close Settings and hold Ctrl+Shift+Space. Start playback after the first PCM writes. Release at the end of playback, allowing 220 ms after cached playback drains. Time from sending the release to observing the commit, then both the text and revision. Polling and scheduling delays are included.
3. Wait for the new bundle load in `logs/yap.log`, then repeat in the same process. Loading took 41.51 and 23.91 seconds. On the second shortcuts the adapter attached 116 and 76 ms after the capture requests. Check the saved files, compare the waveform, then replay both WAVs with `nemotron_profile --batch`. Keep limitations on virtual capture, timing, automatic insertion and physical hardware explicit.

### Independent hosted checks

On the [stock Debian installer](https://github.com/ZoOtMcNoOt/yap/actions/runs/49515136401/job/152439829058) at `44d286fb`, an interruption after 32,768 verified token bytes preserved the previous artifacts. Repair then loaded the recognizer before capture, as did offline relaunch and Enable. The four model hashes matched, the saved text copied and the final profile check preserved recordings, corrections, speaker timing, the primary language and explicit sign-out.

The separate file benchmark at `88b788c1` took [2.395 seconds on Linux](https://github.com/ZoOtMcNoOt/yap/actions/runs/49511835083/job/152428424334) and [6.791 seconds on Windows Server 2025](https://github.com/ZoOtMcNoOt/yap/actions/runs/49511835610/job/152428325564) to load the recognizer. Stream resets took 151–165 µs. The repeated readings matched all 23 words and silence produced no text. Hardware and host load differ. Neither file benchmark exercised the shortcut.

## Distinguishing a missing recording from a missing transcript on macOS

In [the December 15 installed Mac run](https://github.com/ZoOtMcNoOt/yap/actions/runs/49631925873/job/152855084256) at `fa25789b`, the first two trials matched the 23 reference words during live capture and saved WAV replay. The third reached the 90-second transcript deadline with the app still running. The recording sink accepted 856 packets and local ASR accepted 855. Both reported zero drops. The check had waited for a transcript before examining the WAV. Those packet counts cannot tell us whether the audio committed or contained the licensed speech.

The [installed check](../../../verification/test-macos-live-dictation.py) now follows the filename seen while each capture is in progress. It checks that session’s commit, WAV and capture metadata, then reports the waveform comparison and input gaps before waiting for the same session’s first revision. Audio and text share one 90-second deadline after Stop. A zero count of nonzero samples identifies digital silence. A positive count alone does not establish that the input contains the right speech. Check the three waveform anchors, the complete replay and the live words.

To exercise the distinction without a Mac, use disposable copies of two committed loopback sessions. Select the first session’s capture path and withhold its revision while leaving the other one available. With a simulated clock on Linux, the previous check selected the other revision immediately. The revised check analyzed the selected WAV and timed out on its missing revision. Removing the commit instead produced a recording timeout. Publishing the commit at 80 seconds left about ten seconds for the revision.

Other local cases covered a committed silent file, damaged WAV bytes and a complete matching session. The silent file reported zero nonzero samples. Altered audio failed the hash check. A valid pair passed the [session receipt check](../../../verification/check-installed-dictation.py). These fixture results exercise the verifier. They do not establish why the third hosted trial lacked a revision.

# Saved previews after live dictation

**Software verified on Debian 13, 15 December 2026.** After a successful local dictation, the live worker owns an idle recognizer. At `3be78e7b`, confirming **Transcribe on this device…** shut that worker down and loaded the same model again. Home can now use the idle worker while the recording is open. A preview without a live worker still uses the normal model loader.

## From the shortcut through Home

| Build | Confirm to Copy, first run | Confirm to Copy, second run | Model loads per run |
| --- | ---: | ---: | ---: |
| Original | 8.390 s | 5.550 s | 2 |
| Reused worker | 2.163 s | 2.441 s | 1 |

All four copied previews and eight live transcripts matched all 23 reference words after normalization. The original files were byte-identical after every preview. No extra files appeared for the saved recording.

Each run started a fresh Linux desktop debug process with the WDIO configuration, a disposable en-US profile and networking disabled. The model directory was read-only. The app used Nemotron 3.5 ASR streaming 0.6B 1120 ms INT8 on a shared CPU. Run order was original, changed, changed, original. Times include UI automation and polling.

1. Prepare the [audio-only recording](saved-audio-preview.md#repeat-the-check) with the [package metadata](../../../verification/fixtures/package-profile/local-dictation/) and the [locked LibriSpeech fixture](../../../server/model-pools.lock.json), 2086-149220-0033. Keep copies of all three files.
2. Wait for the first model load. Hold Ctrl+Shift+Space and play the fixture through a private mono 16 kHz PulseAudio monitor once capture has started. Release after playback drains and verify the new recording and transcript.
3. Use the original recording’s Actions menu. Confirm its name and language. Time from activating **Transcribe** until **Copy transcript** is enabled in the accessibility tree. Copy into a private clipboard and compare with the 23 reference words. Close the preview and compare the original recording, metadata and manifest byte for byte. Check for any extra files with that recording ID.
4. Repeat the shortcut and speech. Check both live transcripts against the same reference and count `live inference bundle loaded` entries across the entire process.

Two more runs exercised interruption with the reused worker.

- At 15% progress, **Cancel** returned keyboard focus to the recording’s Actions menu. An immediate retry recovered all 23 words.
- At 15% progress, pressing the live shortcut started a new dictation. Home reported that the preview had stopped and the recording was unchanged. The new dictation, retry and following dictation all matched the reference.

Both processes logged one model load each. The original three files remained byte-identical after retry.

## Interrupting a longer preview

Repeat the shortcut interruption check with each of the two [114.563-second composites](saved-audio-preview.md#longer-recordings-with-multiple-readers). The recordings join the same 30 readings from CSTR VCTK v0.92 by Junichi Yamagishi, Christophe Veaux and Kirsten MacDonald, University of Edinburgh, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Verify the PCM hashes against the [previous results](vctk-continuous.csv) before starting. Use the short LibriSpeech example for live input.

| Saved audio | Shortcut during preview | Retry to Copy | Word edits on 215 words |
| --- | ---: | ---: | ---: |
| mic1 | 15% | 29.409 s | 14 |
| mic2 | 15% | 30.389 s | 12 |

Each retry matched the earlier normalized transcript, including its errors. The three live dictations in each process matched the short reference. Each process loaded the model once and preserved the saved files. The recordings contain artificial pauses between readers. Different CPU contention and UI measurement methods prevent a speed comparison with the earlier runs.

## Isolating the model load

In four more processes, the native test timed only the saved replay call after a successful live session. Time to the first sample includes resetting the engine. The model was already loaded for the live session in every case.

| Worker | Time to first sample | Total replay time | Model loads per process |
| --- | ---: | ---: | ---: |
| Original, first | 4.769 s | 7.033 s | 2 |
| Reused, first | 200 µs | 2.174 s | 1 |
| Reused, second | 110 µs | 1.888 s | 1 |
| Original, second | 3.929 s | 5.938 s | 2 |

The original build with the measurement harness returned matching text but failed the assertion that the live worker survived. Both changed runs passed. These timings exclude reading and verifying the saved file and displaying the preview.

To repeat the native check, set `YAP_MODELS_DIR` to the directory containing the verified model folder. Use a disposable app data directory. From `desktop/src-tauri` run

```sh
export YAP_APP_DATA_DIR="$(mktemp -d)"
printf '%s\n' '{"schemaVersion":1,"languageBcp47":"en-US"}' > "$YAP_APP_DATA_DIR/primary-language.json"
cargo test --locked --lib saved_replay_reuses_idle_live_worker -- --ignored --nocapture --test-threads=1
```

The test feeds 10 ms frames to the real worker and compares the final text with a direct replay of the same samples. It also rejects a different primary language, queues live capture after two seconds of replay audio and checks that no preview events or discarded words reach the live transcript. The following silent session must produce no words. The ordinary Rust suite covers early cancellation, worker errors and a dropped reply without a model.

The [pinned desktop check](../../../verification/test-desktop-dictation.py) also runs this test with the same model files as its speech and silence checks. It requires exactly one passing worker test. Run it offline from the repository root with `python3 verification/test-desktop-dictation.py --installed-models "$YAP_MODELS_DIR"`.

These runs leave natural long recordings, physical microphone and shortcut behavior, assistive technology, installed clients and target-device latency open. The preview remains temporary and requires explicit confirmation. No change to the [recording checks](saved-audio-preview.md) or server routing was needed.

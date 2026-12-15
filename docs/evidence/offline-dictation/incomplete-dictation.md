# Incomplete dictation after stopping and reopening Home

Grant McNatt · December 15, 2026 · Linux x86-64

Two [warm recordings after Repair](stop-to-saved-transcript.md#first-shortcut-after-repair) produced byte-identical text. One recognizer finished and the other timed out. Before this change Home displayed both as ordinary transcripts after restart. Neither recording had a microphone gap or dropped recognition packets, so those counters alone could not reproduce the warning.

| Saved result | PCM frames | WAV SHA-256 prefix | First revision SHA-256 prefix | Text SHA-256 prefix | Warning after restart |
| --- | ---: | --- | --- | --- | --- |
| Complete | 137,592 | `85b0477000e7` | `595825dcb3a2` | `d8f79d20b29a` | None |
| Timed out, partial | 131,105 | `761909a0d030` | `ccfcd1606a6c` | `d8f79d20b29a` | Shown |

## Reproduce the comparison

1. Use the Linux WebDriver development build in Xvfb with a disposable US English profile and networking isolated to loopback. With Yap closed, copy each test recording's WAV, capture sidecar, commit manifest, original text and first revision to that profile's empty recording directory. Preserve every file name and byte.
2. Start Yap and wait for both rows in Home. Match the newer, timed-out recording by its start time. Check that only its row shows “Live transcript may be incomplete. Audio was saved.” Compare all ten files byte for byte with the sources. The baseline at `44d286fb` failed the warning check.
3. Exercise the Rust library tests in `desktop/src-tauri` with `cargo test --locked --lib`. The catalog tests cover interim words alone, finalized segments followed by a timeout, a new complete revision, a corrupt chain, missing audio, microphone gaps and recognition backpressure. A damaged latest revision leaves the recording available with a verification warning. No earlier revision substitutes for it.

## Delivery

A focused Rust reproduction used a previous complete dictation and an earlier finalized segment from an interrupted session. Previously the completion path passed the segment to the delivery function and replaced Paste Last. The regression test now checks that the segment still goes to the save function, the delivery function is never called, the earlier complete entry remains available and the overlay cannot announce success.

In the Chromium preview, `pnpm test:e2e live-overlay.spec.ts` covers the alert “Partial transcript saved in Home.” Tab focuses **Retry dictation** and Enter starts a new capture. The partial case, complete delivery and screen-reader transition checks passed together. Retry starts a new dictation. Recovery from the original WAV still needs a user-facing local workflow.

The restart check uses real model outputs from a virtual input. Delivery uses a test callback and the overlay uses simulated session events. Physical microphone loss, operating system clipboard behavior, signed installers and sustained load need separate qualification on the target systems.

## When only audio survives

On a fresh launch with the 127,082-frame preloaded recording, Home showed **Saved audio**. The menu offered **Open recording**, **Save WAV copy…**, **Show in folder**, **Hide** and **Delete**. Its WAV, capture sidecar and commit manifest stayed byte-identical. The separate profiler recovered all 23 words. The next test should recover that text directly from Home without opening a microphone or uploading the recording.

[Evernote’s transcription dialog](https://mobbin.com/screens/5a74998f-aeb5-4482-9dc6-46524d3a047f?utm_source=chatgpt&utm_medium=ai-assistant&utm_source_platform=mcp) shows the selected language before regenerating text. [ElevenLabs’ file dialog](https://mobbin.com/screens/8e18221f-2cf9-4d68-ad4b-98a8351ad2c7?utm_source=chatgpt&utm_medium=ai-assistant&utm_source_platform=mcp) identifies the recording and the primary language together. For Yap, compare a direct action in the recording menu with a confirmation that names the saved recording, language and on-device processing. Preserve the original audio and any earlier transcript. Check cancel, keyboard focus, model unavailability and a source changed after selection.

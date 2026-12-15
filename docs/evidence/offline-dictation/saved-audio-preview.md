# Recover words from a saved dictation

## What changed

After [a shortcut released during model loading](stop-to-saved-transcript.md#first-shortcut-after-repair), Home kept 127,082 frames of mono 16 kHz PCM. The [original menu](incomplete-dictation.md#when-only-audio-survives) could open or export the audio. Recovering words took a separate profiler.

Choose **Transcribe on this device…** from the saved recording’s menu. Check the recording name and the current primary language, then choose **Transcribe**. The confirmation adds a step over immediate transcription so the user can check both choices before starting inference. It follows the [recording and language comparisons](incomplete-dictation.md#when-only-audio-survives). Cancel has initial focus.

Read the preview or choose **Copy transcript** before closing it. The preview is temporary. It does not update Paste Last, save an alternate transcript, change an accepted correction or replace any source file. The action is for saved live dictations with audio alone or a warning. Imported media, meetings and uncommitted partial files have separate workflows.

## Progress and keyboard access

During two Linux runs the user waited 17.6 and 27.5 seconds under the same “Transcribing saved audio…” message. Home now distinguishes preparation, processing the recording and finishing the transcript. Cancel and Escape stay available throughout. The percentage measures how much PCM the local recognizer has accepted. It cannot predict how long model loading or the final decode will take.

[VEED](https://mobbin.com/screens/b939067f-f2ee-4d55-a80a-3e92b52c18d4?utm_source=chatgpt&utm_medium=ai-assistant&utm_source_platform=mcp) keeps Cancel visible during transcript processing. [Synthesia](https://mobbin.com/screens/c87e9578-a8d1-4f44-b08d-4f2839f1df3e?utm_source=chatgpt&utm_medium=ai-assistant&utm_source_platform=mcp) shows a progress bar with a time estimate. Yap keeps the recording and language visible beside the measured percentage. The [request channel](../../../desktop/src-tauri/src/commands/replay.rs) sends at most 101 numbers and never sends unverified text. Finishing begins after all input bytes match the recording digest. Only a successful, still-active request can show a preview.

In the [first Mac trial](https://github.com/ZoOtMcNoOt/yap/actions/runs/49538364769/job/152520757427), accessibility activation reported success twice without exposing the transcription action. In Chromium, a click delivered without pointer-down or key-down reproduced the closed menu. History now handles this form of activation. Check it with VoiceOver on an installed Mac before claiming screen reader support.

The Linux native tests checked a two-frame input, a final partial chunk and a recording spanning 125 full chunks. Changed or cancelled input never reached the finishing signal. Six focused Chromium checks passed at 640 × 480, including Escape during finalization, a late progress update, a disabled model and explicit Copy. The browser tests simulated the channel. For an end-to-end check, open a saved recording, observe the percentage advance, then verify the final words and the original three files as below.

## Repeat the check

1. Use a disposable profile with the verified Nemotron 3.5 0.6B 1120 ms INT8 model, en-US and the three files from the preloaded audio-only run. Keep independent copies of the WAV, sidecar and commit manifest. Block external networking. Start the desktop app with Home showing one saved recording.
2. Open that row’s menu, check the name and language, confirm and time to the first visible preview. Compare against the 23 reference words of LibriSpeech 2086-149220-0033 ignoring case, punctuation and repeated spaces. Close and repeat in the same process.
3. On the disposable copy only, flip one byte near the end of the WAV after confirmation opens. Expect a verification error with no preview. Restore that byte and compare the complete directory to the originals.
4. From `desktop`, run `pnpm test:e2e workspace-acceptance.spec.ts -g "offline saved dictation"`. From `desktop/src-tauri`, run `cargo test --locked --lib replay`. These checks use simulated UI responses and real temporary PCM files respectively.

## Results and limits

**Software verified on Linux, December 15, 2026.** With only loopback available, two fresh WebKitGTK development launches recovered all 23 [reference words](../../../server/model-pools.lock.json) in 17.634 and 27.495 seconds. A repeat in the second process took 13.181 seconds and matched the same words. Timings include WebDriver polling on a shared CPU. The sample comes from virtual input. Repeating one clip cannot establish a population error rate or a latency target.

In the second launch the X11 clipboard was empty after recognition. Pressing Enter on **Copy transcript** put exactly the preview text on the clipboard, read independently through GTK. The changed WAV produced a verification error with no text after 22.458 seconds. The reader hashes during inference, so rejection of a changed last byte can take a full decode. Both launches finished with only the three original files, byte-identical after reversing the deliberate test edit.

The locked Rust library run passed 1,496 tests with 12 ignored. It covered final partial chunks, cancellation, corruption and priority for live capture. All five selected browser checks passed, including the three new recovery cases.

The [native reader](../../../desktop/src-tauri/src/commands/replay.rs) resolves a session in the app’s recording directory. It checks the selected manifest, the sidecar and the digest of the bytes actually used, including the final short chunk. A queued live request interrupts the replay between model operations. Cancel discards any late result. An in-progress inference call can still take time to return.

The [640 × 480 Chromium checks](../../../desktop/tests/e2e/workspace-acceptance.spec.ts) passed for keyboard confirmation, explicit copy, focus return, cancellation with a late response and disabled recognition. The browser uses a simulated recognizer and clipboard permissions. Installed desktop checks, physical input under sustained load and clipboard checks on other platforms remain open.

## Windows package check

The stock [NSIS test](../../../desktop/tests/scripts/smoke-nsis.ps1) runs an extra launch after verifying the reinstalled library. Both package paths stage the pinned speech files before blocking outbound traffic for Yap and WebView2. The [preview launch](../../../desktop/tests/scripts/test-installed-saved-dictation.ps1) uses a separate profile with the licensed WAV, capture metadata and commit. The profile has no transcript.

With outbound traffic blocked, Windows UI Automation opens **Settings → System → Repair**. The installed app must verify the staged model and report Ready. The verifier must then find the matching recording and language, request transcription, and read all 23 reference words without a clipboard change. After **Copy transcript**, the clipboard must match the displayed preview including punctuation. After exit the three files must be byte-identical and no new recording file may appear.

Local verification covered PowerShell parsing, simulated WebView2 path checks, command arguments and reference comparison. The fixture verifier refused an occupied profile, a changed byte in each of the three files and an extra text file. The installed result requires a Windows runner. This path does not exercise a microphone, live endpointing or delivery to another application.

## Debian package check

After the repair and offline relaunch steps, the [installer check](../../../verification/test-installed-model-repair.py) starts a separate catalog with the saved en-GB preference, repaired model and just the recording, commit and sidecar from the [package fixture](../../../verification/fixtures/package-profile/local-dictation). It selects the recording through accessibility controls, checks its title and language, copies the preview with the keyboard and reads X11 independently. The reference comes from the licensed recording’s lock file. The directory must contain the same three files and bytes after exit.

The [installed Debian run at 15520154](https://github.com/ZoOtMcNoOt/yap/actions/runs/49535947162/job/152512306755) recovered all 23 words offline. The check put a known marker on the X11 clipboard, activated Copy through AT-SPI, compared the clipboard with the full preview including punctuation, then checked the words against the reference. All three saved files remained byte-identical. Earlier checks had waited for the live message after the clipboard changed. The Chromium test checks the visible confirmation.

## Apple silicon package check

The [Mac installer check](../../../verification/test-macos-live-dictation.py) uses a new temporary profile with only the same three fixture files and an en-US preference. The [Accessibility driver](../../../verification/test-macos-saved-history.swift) selects the recording by its local clock, opens the on-device command, checks the recording and language and verifies that recognition left the pasteboard alone. After explicit Copy, the pasteboard must match the displayed preview byte for byte. Closing and exiting must preserve the exact set and contents of the recording files. This checks recovery independently of the prior live capture. The live run still has to meet its own accuracy requirement.

The Linux harness check substituted the driver and pasteboard. It accepted the reference words and rejected a changed transcript, an extra file and modified audio. A hosted Mac run is required to establish the behavior of the installed client.

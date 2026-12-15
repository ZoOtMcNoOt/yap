# Recover words from a saved dictation

## What changed

After [a shortcut released during model loading](stop-to-saved-transcript.md#first-shortcut-after-repair), Home kept 127,082 frames of mono 16 kHz PCM. The [original menu](incomplete-dictation.md#when-only-audio-survives) could open or export the audio. Recovering words took a separate profiler.

Choose **Transcribe on this device…** from the saved recording’s menu. Check the recording name and the current primary language, then choose **Transcribe**. The confirmation adds a step over immediate transcription so the user can check both choices before starting inference. It follows the [recording and language comparisons](incomplete-dictation.md#when-only-audio-survives). Cancel has initial focus.

Choose **Copy transcript** or **Export text…** before closing the temporary preview. Neither action updates Paste Last, adds a transcript to Home, changes an accepted correction or replaces a source file. The action is for saved live dictations with audio alone or a warning. Imported media, meetings and uncommitted partial files have separate workflows.

## Export a temporary preview

At `85c84db0`, recovering the words and keeping a file took a clipboard transfer to another app. **Export text…** now opens the native Save dialog with `dictation-preview.txt` suggested. Choose a new filename outside Yap’s data folder. Cancellation and errors leave the preview available to copy or retry.

[Descript](https://mobbin.com/screens/cf09f8af-1437-4154-a51b-3d908eb67e52?utm_source=chatgpt&utm_medium=ai-assistant&utm_source_platform=mcp) puts format and metadata settings in a separate panel. [Otter](https://mobbin.com/screens/067f3b17-1919-4bad-9a5c-4cf6421a028e?utm_source=chatgpt&utm_medium=ai-assistant&utm_source_platform=mcp) shows the text and export action in one dialog. Yap already has a read-only preview and one format, UTF-8 plain text. Keeping Export beside Copy lets the user check the words before saving without an extra options screen.

The [native command](../../../desktop/src-tauri/src/commands/replay.rs) accepts a request ID from the main window. It holds one verified preview in memory and discards it on dismissal or the next transcription. It checks the capture manifest and WAV identity before and after file selection. The [existing transcript writer](../../../desktop/src-tauri/src/file_actions/export.rs) applies its size limit, protected destinations and create-only write. Cancelled or superseded requests cannot publish a late result.

### Linux results on December 15, 2026

The [keyboard test](../../../desktop/tests/e2e/workspace-acceptance.spec.ts) failed on the missing action before implementation. At 640 × 480, Chromium kept the preview and all three actions visible after a cancelled dialog, a filename conflict, an invalid save receipt and a successful retry. Escape returned focus to the recording’s Actions button. These tests use a simulated native bridge.

Three isolated launches of the Linux development build used WebKitGTK, Xvfb, only loopback, en-GB and the pinned Nemotron 3.5 streaming INT8 model. The [Debian preview check](../../../verification/test-installed-model-repair.py) ran against the built executable with the model staged read-only. Each launch recovered all 23 reference words, cancelled without writing, then saved the exact clipboard bytes, including punctuation. The chooser belonged to Yap. The WAV, capture metadata and commit were byte-identical after exit.

To check replacement, use a disposable copy of the same fixture. Open **Export text…**, move the WAV outside the recording directory, and create a fresh file with the same path and bytes. Confirm Save. In the Linux run, Yap reported that the recording could not be verified, the destination remained empty and **Copy transcript** remained available.

This local run covered a development binary and one licensed clip. The installer checks below exercise each native dialog. Natural speech, physical devices and assistive technology still need target qualification.

### Installed Save dialogs

At [21c88ea4](https://github.com/ZoOtMcNoOt/yap/pull/440), each development installer recovered the 23 reference words in an isolated offline profile. Each native Save dialog was cancelled once, then used to create `dictation-preview.txt`. The saved bytes matched the displayed preview, including punctuation. The three source files were unchanged.

| Installed client | Evidence |
| --- | --- |
| Windows x64 | [The reinstalled NSIS client](https://github.com/ZoOtMcNoOt/yap/actions/runs/49644542864/job/152900332487) copied and exported the same text. |
| Apple silicon | [All three runs](https://github.com/ZoOtMcNoOt/yap/actions/runs/49644542864/job/152900332633) passed after separate live dictation and replay checks. |
| Debian x64 | [The repaired model](https://github.com/ZoOtMcNoOt/yap/actions/runs/49644542864/job/152900332510) recovered the preview, and the Save dialog belonged to the visible Yap window. |

## Progress and keyboard access

During two Linux runs the user waited 17.6 and 27.5 seconds under the same “Transcribing saved audio…” message. Home now distinguishes preparation, processing the recording and finishing the transcript. Cancel and Escape stay available throughout. The percentage measures how much PCM the local recognizer has accepted. It cannot predict how long model loading or the final decode will take.

[VEED](https://mobbin.com/screens/b939067f-f2ee-4d55-a80a-3e92b52c18d4?utm_source=chatgpt&utm_medium=ai-assistant&utm_source_platform=mcp) keeps Cancel visible during transcript processing. [Synthesia](https://mobbin.com/screens/c87e9578-a8d1-4f44-b08d-4f2839f1df3e?utm_source=chatgpt&utm_medium=ai-assistant&utm_source_platform=mcp) shows a progress bar with a time estimate. Yap keeps the recording and language visible beside the measured percentage. The [request channel](../../../desktop/src-tauri/src/commands/replay.rs) sends at most 101 numbers and never sends unverified text. Finishing begins after all input bytes match the recording digest. Only a successful, still-active request can show a preview.

In the [first Mac trial](https://github.com/ZoOtMcNoOt/yap/actions/runs/49538364769/job/152520757427), accessibility activation reported success twice without exposing the transcription action. In Chromium, a click delivered without pointer-down or key-down reproduced the closed menu. History now handles this form of activation. Check it with VoiceOver on an installed Mac before claiming screen reader support.

The Linux native tests checked a two-frame input, a final partial chunk and a recording spanning 125 full chunks. Changed or cancelled input never reached the finishing signal. Six focused Chromium checks passed at 640 × 480, including Escape during finalization, a late progress update, a disabled model and explicit Copy. The browser tests simulated the channel. On the [combined version at d0423f99](https://github.com/ZoOtMcNoOt/yap/commit/d0423f99), all 12 selected Chromium checks for setup, retry, cancellation, copying and recovery passed together. The frontend build passed. For the native check below, the app used the pinned on-device recognizer.

### Cancelling and retrying in WebKitGTK

On December 15, a [Linux development build at 9ae810cc](https://github.com/ZoOtMcNoOt/yap/pull/427) ran in an isolated network namespace. A temporary WebDriver check opened the 127,082-frame audio-only recording from the [shortcut during model loading](stop-to-saved-transcript.md#first-shortcut-after-repair). A click without a pointer-down event opened Actions. The confirmation identified the selected recording and en-US.

1. Choose **Transcribe**. After preparation, the progress bar showed 14%, 28%, 42%, 56%, 70% and 84%, then the status changed to **Finishing transcript…**. The preview matched all 23 words.
2. In a fresh launch, cancel as soon as the first positive value appears. At 14%, the dialog closed without showing text. Focus returned to the original recording’s Actions button. The WAV, capture metadata and commit remained byte-identical.
3. Immediately reopen the same action and transcribe. The percentage advanced from zero through the same six values. The preview matched all 23 words again. After Close, the folder still contained exactly the three unchanged files.

The first preview took 44.393 seconds from activation to WebDriver detection. The retry in the second process took 15.011 seconds. Shared CPU load and model state differed. These two observations cannot establish a speedup.

In a separate run a second process queried Linux AT-SPI while WebDriver used Home. **Saved audio processed** exposed a progress bar with range 0–100 and samples of 28, 42 and 56. The dialog, heading and entry each had the name **Transcript preview**. The entry exposed all 121 characters, matching the reference including punctuation. The accessibility check did not run a screen reader. Rendering can combine updates, so individual percentages are observations from these runs.

### Longer recordings with multiple readers

The same Linux build also processed two 114.563-second audio-only fixtures. On each run Cancel returned focus to the original recording’s Actions button. The retry showed progress, finished with a readable preview and left the WAV, capture metadata and commit byte-identical. The folder contained only those three files both after Cancel and after Close.

| Channel | Cancel at | Distinct percentages on retry | Retry to preview | Separate clip edits | Continuous edits | Edits between outputs |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| mic1 | 15% | 100 | 209.379 s | 14 | 14 | 6 |
| mic2 | 15% | 100 | 246.420 s | 12 | 12 | 8 |

The two error counts on each row compare each approach with the same 215 reference words. The last column compares the normalized transcripts directly. On mic1, continuous decoding recovered “Obviously, someone” but changed “now” to “no”. Both continuous runs missed the final six-word reference from p341_101. Both standalone clips for that reading also returned no words. The unchanged error totals hide differences elsewhere. Both retries took longer than the audio duration on this host. [Transcripts, PCM digests and progress samples](vctk-continuous.csv)

To reproduce, follow the [paired microphone procedure](vctk-paired.md#reproduction) for CSTR VCTK v0.92 by Junichi Yamagishi, Christophe Veaux and Kirsten MacDonald, University of Edinburgh, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). For each microphone, join its 30 verified PCM buffers in manifest order with 4,800 zero frames between readings. Each result has 1,833,013 mono 16 kHz frames. Use a disposable audio-only profile with the matching WAV and sidecar hashes. No source recordings were edited.

In Home, cancel on the first visible progress value at or above 15%. Retry without restarting. Record distinct progress values with a DOM observer and time from **Transcribe** to WebDriver finding the preview. Score with [Yap’s word error metric](../../../server/src/yap_server/transcript_metrics.py) after joining the references with spaces. Compare with the [separate transcripts](vctk-paired.csv) joined in the same order.

These synthetic joins change pauses and decoder context together. The separate clips ran in the native profiler, and the continuous inputs ran through Home with an already loaded model after cancellation. The timings include WebDriver polling and contention on a shared CPU. They do not establish live capture speed, natural conversation accuracy or a target-device latency bound.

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

With outbound traffic blocked, Windows UI Automation opens **Settings → System → Repair**. The installed app must verify the staged model and report Ready. The verifier must then find the matching recording and language, request transcription, and read all 23 reference words without a clipboard change. After **Copy transcript**, the clipboard must match the displayed preview including punctuation. The Windows check cancels **Export text…** once and then compares the new file with the UTF-8 bytes of the preview. After exit the three files must be byte-identical and no new recording file may appear.

Local verification covered PowerShell parsing, simulated WebView2 path checks, command arguments and reference comparison. The fixture verifier refused an occupied profile, a changed byte in each of the three files and an extra text file. The [installed Windows x64 run at 76db291a](https://github.com/ZoOtMcNoOt/yap/actions/runs/49548448362/job/152562938994) passed after reinstall. Settings verified the staged model offline, the preview matched all 23 reference words and explicit Copy transferred the exact text. The check also confirmed that only the three original, unchanged files remained. This path does not exercise a microphone, live endpointing or delivery to another application.

## Debian package check

After the repair and offline relaunch steps, the [installer check](../../../verification/test-installed-model-repair.py) starts a separate catalog with the saved en-GB preference, repaired model and just the recording, commit and sidecar from the [package fixture](../../../verification/fixtures/package-profile/local-dictation). It selects the recording through accessibility controls, checks its title and language, copies the preview with the keyboard and reads X11 independently. The check cancels a native text export, confirms the directory stayed empty, then saves and compares every byte with the copied preview. The reference comes from the licensed recording’s lock file. The directory must contain the same three files and bytes after exit.

The [installed Debian run at 15520154](https://github.com/ZoOtMcNoOt/yap/actions/runs/49535947162/job/152512306755) recovered all 23 words offline. The check put a known marker on the X11 clipboard, activated Copy through AT-SPI, compared the clipboard with the full preview including punctuation, then checked the words against the reference. All three saved files remained byte-identical. Earlier checks had waited for the live message after the clipboard changed. The Chromium test checks the visible confirmation.

## Apple silicon package check

The [Mac installer check](../../../verification/test-macos-live-dictation.py) uses a new temporary profile with only the same three fixture files and an en-US preference. The [Accessibility driver](../../../verification/test-macos-saved-history.swift) selects the recording by its local clock, opens the on-device command, checks the recording and language and verifies that recognition left the pasteboard alone. After explicit Copy, the pasteboard must match the displayed preview byte for byte. The driver cancels a text export and saves a second time. The file must match the pasteboard bytes. Closing and exiting must preserve the exact set and contents of the recording files. This checks recovery independently of the prior live capture. The live run still has to meet its own accuracy requirement.

The Linux harness check substituted the driver and pasteboard. It accepted the reference words and rejected a changed transcript, an extra file and modified audio.

The [installed Apple silicon run at a4fa2453](https://github.com/ZoOtMcNoOt/yap/actions/runs/49546889467/job/152550517533) passed three times. Each offline preview matched all 23 reference words, left the pasteboard unchanged until Copy and preserved all three files. The separate live captures retained 167,595, 164,523 and 165,547 continuous frames at 16 kHz. Live recognition and replay of each captured WAV matched the reference. The preview used the fixed package fixture each time.

# Find a passage in the original recording

In **Review corrections**, expand **Word timings** for the accepted revision. For an aligned batch WAV, choose **Find in original recording**. Use **Choose original recording** to select the original WAV, even if you moved it. Enter a phrase, use Enter or Shift+Enter to pick an occurrence, then choose **Go to audio**. The player pauses at the beginning of the first matching original word. Press **Play** to listen. Escape from the player returns to the same correction and revision.

An edit from “Friday” to “Saturday” gives the reviewer a reason to check what was said. The original search still finds “Friday”. The correction receives no inferred time for “Saturday”. Exporting word timings still requires a unique match for every corrected word.

## Evidence

The [Descript and Grain comparison](2026-12-02-original-audio-context.md#follow-on-acceptance) suggested keeping the original text beside one player. Opening the player alone leaves the reviewer to locate each repeated word by ear. The existing Find controls let the reviewer select the occurrence before moving the player. The ordinary reader and manual playback remain available.

A Linux WebKit trial exposed a missing step. A completed import had lost its original file access when the job detached from the external input. The transcript opened but the ordinary player could not restore the recording. A job path alone cannot supply permission to play it. The review now asks the user to choose the file. The grant belongs to the open review and the exact result. Closing the review releases it.

* In the [640 × 480 Chromium test](../../../desktop/tests/e2e/accepted-correction-selection.spec.ts), revision 1 lacked a unique alignment. The reviewer cancelled the first choice, chose the file again and selected the second occurrence of “riday” in “Meet Friday. Meet Friday.” The native command fixture received index 3, the original result digest, the admitted URL and the selected recording identity. The WAV paused at 0.800 seconds with the timestamp visible and Play focused. Escape restored the initiating button and revision 1. Changing occurrences during verification left the player at zero. Refusing a subsequent proof removed playback while preserving the transcript.
* The [native catalog test](../../../desktop/src-tauri/src/jobs/commands/tests/catalog_imports.rs) published two original words against 157 real PCM frames. The last word began at frame 64 and ended at 157 despite a rounded 10 ms endpoint. Verification refused another session, a different result digest, a missing word, an altered result or capture manifest, a released grant and a selected WAV with a one-byte change. Cancellation admitted no file. A relocated, byte-identical copy worked. An ordinary playback grant could not substitute for the verified file choice. On Unix the same change also invalidated a previously verified open file.

## Offline Linux desktop trial

In a WebKitGTK debug build with only loopback available, a disposable catalog contained the first two seconds of the [licensed speech fixture](../../../server/model-pools.lock.json) and a seven-word test result. Revision 1 replaced “wish” with “want”. The profile contained no prior playback grant.

1. Open **Review corrections**, expand revision 1’s word timings and choose **Find in original recording**. Search for “wish”. Cancel the native GTK file chooser. The reader had no audio element.
2. Choose the original WAV and activate **Go to audio**. The player loaded the verified media URL, paused at 0.750 seconds and focused **Play recording meeting.wav**. Pressing Play advanced the recording past 0.93 seconds.
3. Change one audio byte without changing the length and request the final word, “it”. The reader removed the audio, offered to choose the WAV again and kept both the text and the match visible.

All 1,493 enabled Linux library tests passed with 12 ignored. Fourteen Chromium checks passed across original words, correction history, timed exports, speaker playback, file choice and cleanup. Two earlier speaker checks failed under compilation load and passed on the repeat. The local browser runs allowed 75 seconds per test. The repository keeps its normal timeout.

## Limits

The [native command](../../../desktop/src-tauri/src/jobs/commands/original_word.rs) requires a completed imported batch result with aligned original words and an admitted, unchanged 16 kHz mono PCM WAV. It rechecks the result, capture and playback proof on activation. The reader uses the verified media URL. The test alignments are fixtures. They establish playback behavior and leave alignment accuracy on naturally produced recordings open.

Repeat with a normally published batch result on the installed Windows, macOS and Debian clients. Check the same passage after switching revisions and replacing the WAV. Committed live segments, speaker-only meetings and independently timed substitutions still need their own source evidence.

# Comparing the offline profiler with saved dictation

The [offline profiler](../../../desktop/src-tauri/examples/nemotron_profile.rs) now converts signed 16-bit PCM exactly as [Home](../../../desktop/src-tauri/src/commands/replay.rs) does when transcribing saved audio. The recognizer, recording files, live capture and production thread count are unchanged.

## What affected the measurement

The profiler divided each 16-bit code by 32,767. Home divides by 32,768. That small difference put the minimum code below −1 in the profiler. The profiler now uses the magnitude of the negative endpoint for signed integer audio. During resampling it also emits the final interpolation interval, matching the [import path](../../../desktop/src-tauri/src/jobs/remote/decode/canonical.rs). A two-frame 8 kHz test previously returned three samples at 16 kHz. It now returns four.

The profiler previously discarded incomplete samples or channel frames. It now rejects empty data, incomplete frames, invalid sample rates or frame sizes, inconsistent byte rates and non-finite float samples. The tests cover all 65,536 PCM16 codes, 24-bit and 32-bit integers, stereo downmixing, float limits and final samples at 8 and 44.1 kHz. Run `cargo test --locked --example nemotron_profile` from `desktop/src-tauri`.

## Same audio as Home

On both [114.563-second recordings](saved-audio-preview.md#longer-recordings-with-multiple-readers), the corrected profiler matched the Home preview character for character after collapsing whitespace. The earlier profiler differed from Home by three word edits on mic1. The corrected runs still missed the final p341_101 reading on both channels. Changing the measurement path does not recover those words.

The 60 short clips produced 15 edits on mic1 and 11 on mic2 across 215 reference words per channel. The [earlier measurements](vctk-paired.md) were 14 and 12. On p330_101 mic1, errors rose from two to three. On p306_101 mic2, they fell from one to zero. A third clip changed formatting only. Both longer files also changed raw text. Across all 62 inputs, 57 raw transcripts and 59 normalized word sequences matched before and after.

[Per-input measurements](profiler-input-and-threads.csv) include hashes of the unmodified UTF-8 output. The t1 and t2 fields use the old conversion at one and two threads respectively. The before and after hashes compare two-thread results across the conversion change. The earlier reference output comes from the published profiler for separate clips and the Home preview for joined recordings. A raw match includes case, punctuation and whitespace. Word comparisons use the project tokenizer.

## Comparing one and two inference threads

Keep two threads as the default. One thread used less CPU on this Linux host and finished both long clips faster. On the 30 short recordings per microphone, one thread won 29 times on the first channel but only 13 on the second. The [earlier desktop test](../../adr/0024-global-language-routing.md) favored two threads for the combined language routing workload. Repeat with paced input on target machines before changing the runtime.

The columns show total elapsed seconds and total process CPU seconds spent decoding, including finalization. Loading, file reads, conversion and stream resets are outside those intervals. A CPU second is one second of work on one logical core, summed across threads.

| Recordings | Elapsed at 1 | Elapsed at 2 | CPU at 1 | CPU at 2 | Faster at 1 |
| --- | ---: | ---: | ---: | ---: | ---: |
| mic1 separate | 82.914 | 140.951 | 82.725 | 371.110 | 29/30 |
| mic1 joined | 68.122 | 92.051 | 68.054 | 244.954 | 1/1 |
| mic2 separate | 85.979 | 87.600 | 85.881 | 234.139 | 13/30 |
| mic2 joined | 69.091 | 108.556 | 69.039 | 289.403 | 1/1 |

The raw transcripts matched across thread counts on all 62 inputs. Each channel has 215 reference words. The 30 individual readings totaled 14 edits on mic1 and 12 on mic2. Joining them produced the same totals but changed some words. This comparison uses the original profiler conversion in both runs to isolate the thread setting.

## Reproduce the comparison

1. Use the [paired VCTK procedure](vctk-paired.md#reproduction) and the [two continuous inputs](saved-audio-preview.md#longer-recordings-with-multiple-readers). CSTR VCTK v0.92 is by Junichi Yamagishi, Christophe Veaux and Kirsten MacDonald, University of Edinburgh, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Verify the PCM digests against the published manifests. Each channel has 105.863 seconds of individual recordings and 114.563 seconds after adding pauses.
2. Start from [a4901713](https://github.com/ZoOtMcNoOt/yap/tree/a4901713). In a disposable profiling build, have `LiveStreamEngine::new` call `new_for_language_with_threads` with en-US and either 1 or 2. Sample `CLOCK_PROCESS_CPUTIME_ID` immediately before and after `decode_clip`. Build the debug example with locked dependencies.
3. Run the pinned Nemotron 3.5 0.6B 1120 ms INT8 model offline with one fresh process and app data directory per batch. Use `--batch` with 30 clips in manifest order followed by the joined WAV. Run mic1 at two threads then one, then mic2 at one thread then two. Keep the production 1,500 ms finish tail throughout. Measure load once per process.
4. Repeat the two-thread batches with the corrected profiler. Compare exact UTF-8 transcript hashes, then count edits with [Yap’s word metric](../../../server/src/yap_server/transcript_metrics.py). For separate clips, sum the per-clip edit counts. For continuous audio, join the reference sentences with spaces and score once.

This December 15, 2026 trial used a shared Linux x86_64 host with a four-CPU quota. The paired clips and their longer joins reuse the same speech. Channel and run order vary together. One pass per input and condition cannot separate host load from scheduling effects. This was file replay without the desktop UI, a physical microphone or competing language detection.

## Speech and silence timing

The [locked check](../../../verification/test-desktop-dictation.py) requires both speech decodes to take less than the 7,435 ms recording. In a first run with the corrected profiler the recognizer loaded in 17,657 ms and took 10,454 ms on the first speech input. The check failed there.

For the follow-up, each fresh process received the locked speech WAV, equal-length digital silence and the speech WAV again. The original build included the CPU timer described above. Both builds used two inference threads. All 12 speech decodes matched the reference words and all six silent sessions returned no text. The table lists all six follow-up runs in order, with times in milliseconds.

| Trial | Conversion | Load | First speech | Repeated speech | Timing |
| --- | --- | ---: | ---: | ---: | --- |
| 1 | Original | 25,388 | 13,228 | 2,109 | Miss |
| 2 | Corrected | 23,510 | 3,758 | 5,978 | Pass |
| 3 | Corrected | 28,397 | 9,825 | 8,557 | Miss |
| 4 | Original | 21,745 | 11,105 | 9,053 | Miss |
| 5 | Original | 49,935 | 7,633 | 8,042 | Miss |
| 6 | Corrected | 18,688 | 6,307 | 10,214 | Miss |

Only one process passed both timing checks. Both conversions missed the threshold on the shared host. These runs do not establish a timing regression or a speedup. Keep the existing speed requirement and repeat with controlled CPU availability.

## US and British English on the same recordings

**Keep the user’s chosen language.** With en-GB the recognizer retained “was a” on one short mic1 recording where en-US omitted both words. The two settings returned the same normalized words on the other 59 short inputs. On mic2, a comma after “Thereafter” was the only difference between the short transcripts. These small differences do not support automatically switching languages.

| Audio | en-US edits and word error rate | en-GB edits and word error rate |
| --- | ---: | ---: |
| mic1, 30 separate clips | 15 (6.98%) | 13 (6.05%) |
| mic2, 30 separate clips | 11 (5.12%) | 11 (5.12%) |
| mic1, continuous | 14 (6.51%) | 13 (6.05%) |
| mic2, continuous | 12 (5.58%) | 10 (4.65%) |

Each row has the same 215 reference words. Each microphone recorded the same 30 readings. The continuous inputs join those clips with 300 ms of silence. The four rows represent repeated measurements on the same sample. All 62 en-US transcripts matched the [previous native outputs](profiler-input-and-threads.csv) byte for byte.

### Reproduce the comparison

1. Follow the [paired microphone procedure](vctk-paired.md#reproduction) for CSTR VCTK 0.92 by Junichi Yamagishi, Christophe Veaux and Kirsten MacDonald, University of Edinburgh, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Check the 60 mono PCM16 inputs at 16 kHz against the [paired hashes](vctk-paired.csv) and both joins against the [continuous hashes](vctk-continuous.csv).
2. Use [the verified offline model](three-reader-native-holdout.md#runtime-and-limits) and the [language-aware profiler](dictated-punctuation.md#match-the-language-in-home). Start a fresh offline process for each batch. Pass the 30 filenames in [measurement order](vctk-locale.csv) followed by the matching continuous WAV. Run mic1 with en-GB then en-US, then mic2 with en-US then en-GB. For example, use `nemotron_profile --language en-GB --batch` followed by the ordered paths.
3. Verify the returned language, session order and frame counts. Hash each raw transcript as UTF-8. Use the [project scorer](../../../server/src/yap_server/transcript_metrics.py) to count edits against each reference, ignoring case and punctuation. Sum edits before dividing by the total reference words. The differing short inputs were `p277_100_mic1.wav` and `p306_101_mic2.wav`.

The December 15, 2026 Linux run used the debug profiler from [7228831e](https://github.com/ZoOtMcNoOt/yap/commit/7228831e179f1b8f53ff3d3e9ad304f69b4f2523), SHA-256 `59cbd499724d2cb5ae7b66e8d9b2fcf9a48d6b24b4d630add2bce362d31c8881`, with the two-thread Nemotron 3.5 streaming INT8 recognizer. The [CSV](vctk-locale.csv) includes single-run decode times on a shared host. It cannot establish a latency advantage or qualify physical microphones or regional accents.

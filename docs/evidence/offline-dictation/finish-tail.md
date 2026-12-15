# How much silence does the recognizer need at stop?

All 60 English recordings returned identical raw text with both settings. Reducing the silence supplied after the recording from 1,500 to 1,120 ms saved one decoder call on 20 recordings. The **median paired saving was 82 ms**. Keep the [current 1,500 ms tail](../../adr/0024-global-language-routing.md) until a separate test checks final words spoken right up to release.

## Results

| Recordings | Files | Median finish at 1,500 ms | Median finish at 1,120 ms | Median paired saving | Finished faster |
| --- | ---: | ---: | ---: | ---: | ---: |
| Two decode calls fell to one | 20 | 1,458 ms | 604 ms | 549 ms | 18 |
| Same number of calls | 40 | 768 ms | 712 ms | −96 ms | 16 |
| All | 60 | 887 ms | 688 ms | 82 ms | 34 |

The two channels agreed on which ten readings saved a call. Total final decode calls fell from 82 to 62. At both settings mic1 had 14 word edits in 215 words and mic2 had 12 in the same 215. Both channels still returned no text for p341_101. The shorter tail did not recover that reading.

The paired saving is the median of each file’s original time minus its candidate time. Subtracting the group medians would give a different answer. Even the unchanged-call group ranged from 324 to 2,482 ms at the current setting. On this shared Linux x86-64 host the count of calls is more reliable than the timing. The trial on December 15, 2026 used a debug build with no microphone, file writes to the recording catalog or UI delivery.

A natural pause before the end of a WAV may give the decoder enough context before any synthetic tail. Repeat with the final phoneme near release at several offsets within a model chunk, then verify the live recorder and the release-to-saved interval. Include short commands, low-energy endings, silence and additional supported languages. Keep the word error comparison paired and inspect every changed ending.

## Method

Compare the current 1,500 ms tail with a single 1,120 ms model chunk. Only the zeros supplied to the streaming decoder at finish change. Keep all recorded frames, including any natural pauses. The [earlier leading silence trial](level-and-offset.md) tested a different change.

Use the [paired VCTK readings and licence](vctk-paired.md#reproduction) in [manifest order](vctk-paired.csv). Verify all 60 PCM digests. These are two channels per reading from 30 English readers, so there are 215 reference words per channel. The readers were already used to assess channel differences. Treat this as a regression check on known speech.

### Repeat in a disposable development build

1. Start at [e784bca7](https://github.com/ZoOtMcNoOt/yap/commit/e784bca7992e919616649a3aa2c1027d26ecd21c) with the verified Nemotron 3.5 0.6B 1120 ms INT8 files. Keep the default two CPU threads, en-US and greedy decoding.
2. For the [finish method](../../../desktop/src-tauri/src/live/stream.rs), pass the test duration to the existing silence sample conversion. After accepting that many zeros and calling `input_finished`, count each call to `recognizer.decode` in the readiness loop. Preserve the final text handling. Include the count and the chosen duration in the [batch profiler](../../../desktop/src-tauri/examples/nemotron_profile.rs) output.
3. Build once with `cargo build --offline --locked --example nemotron_profile`. In an offline process with a fresh app data directory, run `nemotron_profile --batch` with each WAV path twice in succession. Reset the stream between all entries and reuse the loaded recognizer. In groups of four trials use 1,500, 1,120, 1,120 and 1,500 ms. This reverses which setting goes first on the second channel. Keep the ordering when comparing timings by microphone.
4. Check each 1,500 ms transcript against the previous manifest. Compare raw text between settings and score both with [the project scorer](../../../server/src/yap_server/transcript_metrics.py). Count an empty transcript against the full reference. Compute the time difference per WAV before taking its median. The [per-file results](finish-tail.csv) use microseconds for the finish call only.

## A shorter pause before stop

A follow-up moved the end of each reading to four positions in the model chunk. Both silence tails returned identical text in all 16 comparisons. The 1,500 ms tail took two final decode calls and the 1,120 ms tail took one in each case. Both matched all 23 words across the four chosen readings at every position.

| Reading | Final word | Frames removed | Audio retained |
| --- | --- | ---: | ---: |
| p225_103 | success | 5,486 | 39,200 frames |
| p240_100 | Michelle | 0 | 42,856 frames |
| p248_100 | unlawful | 5,949 | 34,400 frames |
| p255_100 | however | 389 | 53,920 frames |

For this check, take the first four readings in the paired manifest with correct transcripts on both channels and a mic1 duration of at least two seconds and under four seconds. Use only mic1. Keep the original files intact. For each test copy, divide the PCM into 160-frame blocks including the final partial block. Keep audio through the last block whose RMS exceeded 1% of the recording’s absolute peak. The cutoff is a level heuristic. It does not locate the last phoneme.

Prepend the minimum number of zero frames needed to end at offsets 0, 640, 14,080 and 16,640 modulo 17,920 frames. This samples both sides of a chunk boundary where an extra decode is plausible. Compare each resulting input against itself under both settings using the same alternating order as above. [Per-input measurements](finish-tail-offsets.csv) include the PCM digest and exact edit lengths. Other processes competed for CPU time, so this check covers text and call counts only.

These 16 inputs repeat four known readings. They cannot estimate how often a shorter tail clips final words across users, languages or physical devices. The installed app still uses 1,500 ms.

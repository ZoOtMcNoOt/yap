# Offline English dictation on paired studio microphones

These results use the original profiler at [a4901713](https://github.com/ZoOtMcNoOt/yap/tree/a4901713). The [repeat with the same PCM scaling as Home](profiler-input-and-threads.md#same-audio-as-home) produced 15 and 11 edits. Use that repeat for comparison with saved dictation.

The same 30 English readings produced **14 word edits on mic1 and 12 on mic2**. Four readings changed normalized wording between channels. Two went from errors to an exact match, one gained an error, and one had different errors at the start. The two channels share each spoken performance and its reference. Each channel has 215 reference words. [References, raw output, source and PCM hashes, and timings](vctk-paired.csv)

| Reader group | Readings | Words per channel | mic1 edits and WER | mic2 edits and WER |
| --- | ---: | ---: | ---: | ---: |
| Earlier VCTK sample | 16 | 108 | 3 (2.78%) | 0 (0%) |
| Additional readers | 14 | 107 | 11 (10.28%) | 12 (11.21%) |
| All paired readings | 30 | 215 | 14 (6.51%) | 12 (5.58%) |

For the original 16 mic1 files, the source, text and PCM digests and frame counts matched the [earlier manifest](vctk-native-holdout.csv). The same normalized errors recurred on p277_100 and p311_100. Both matched on mic2. The only raw change on mic1 since the earlier trial was a comma on p303_100. In the additional sample, mic2 substituted “up” for “on” on p306_101. Both channels missed the first two words of p330_101.

The largest contribution came from p341_101. Both channels returned empty text against the six-word reference “That meant the search was unlawful.” Their PCM peaks were −37.3 and −49.4 dBFS. Every other channel peaked at or above −19.5 dBFS. Both empty results count in full. The level alone cannot establish whether the published words are audible. Check the source audio before using this case to tune recognition. The channel ordering reversed across the two groups, and this sample cannot establish a preferred microphone.

## Reproduction

1. Use [CSTR VCTK v0.92](https://datashare.ed.ac.uk/items/30e7453c-9ea8-48b4-8e18-f96d0dc62928/full) by Junichi Yamagishi, Christophe Veaux and Kirsten MacDonald, University of Edinburgh, under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The references come from the [pinned mirror](https://github.com/milletyann/VCTK-Corpus-0.92/tree/4af5c66fddca9cde5ec24e5359929e5a7e7c953f/VCTK-Corpus-0.92). The CSV adds derived measurements and model transcripts. Audio remains with the publisher.
2. Take the [original 16 readings](three-reader-native-holdout.md#second-corpus-16-edinburgh-vctk-readers) in order. For the additional sample, sort the 109 numeric pNNN IDs from speaker-info.txt. Before recognition, select zero-based positions floor((2i + 1) × 108 / 30) for i from 0 through 14. Use utterance 101 for each. Require nonempty text and both channels longer than zero and at most 20 seconds. Skip unavailable pairs without replacement. The mirror lacked p362_101_mic1.flac, leaving 14 new pairs.
3. Under the mirror’s VCTK-Corpus-0.92 directory, use txt/READER/ID.txt and wav48_silence_trimmed/READER/ID_mic1.flac and ID_mic2.flac. Verify the file hashes. Convert with FFmpeg 7.1.5 using `ffmpeg -i INPUT -map_metadata -1 -ac 1 -ar 16000 -c:a pcm_s16le OUTPUT.wav`. Keep the published endpoints and level. Check the frame count and digest of the PCM payload. Peak dBFS is 20 × log10(maximum absolute PCM sample / 32768).
4. Use the [verified Nemotron model and native batch procedure](three-reader-native-holdout.md#runtime-and-limits). Run a single batch in CSV order, mic1 then mic2 for each reading. The [profiler](../../../desktop/src-tauri/examples/nemotron_profile.rs) resets the stream between inputs. Score each result with [word_error_rate](../../../server/src/yap_server/transcript_metrics.py). Sum the edit counts within a channel before dividing by the reference word count. An independent edit-distance calculation agreed on all 60 rows.

On December 15, 2026 the Linux x86_64 debug profiler ran with the two-thread CPU recognizer on a shared AMD EPYC 9V74 host with a four-CPU quota. The build combined the pending desktop changes locally. The profiler, model implementation, stream decoder, Rust lockfile and scorer matched [58d9f4c0](https://github.com/ZoOtMcNoOt/yap/commit/58d9f4c0d649eac21d8493598067a62601c2734b). Profiler SHA-256 was `e9508434c860278294084e5cf64ab2d01e6ec91170297c843bfa5b2a67bbf4d4`. The batch overlapped compilation, another recognition run and browser testing. Decode timings include finalization and exclude file reads and load. They describe this shared run only.

During the overlap, a separate 7,435 ms speech fixture matched its reference but took 7,617 ms to decode and failed the real-time check. With the paired batch stopped, the same [speech, silence, speech check](../../../verification/test-desktop-dictation.py) passed. Decoding took 4,103 and 4,857 ms with zero word errors. The 118,960 silent samples produced no text. These are prerecorded software checks. Fresh device capture, sustained latency under contention and field accuracy still need qualification.

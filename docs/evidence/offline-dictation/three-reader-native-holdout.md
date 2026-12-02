# Native Linux dictation on 15 English reading clips

Yap’s pinned Nemotron recognizer made 11 word edits across 138 published reference words (7.97% word error rate). Seven clips matched their references after the project’s case and punctuation normalization. The 15 recordings span 53.435 seconds and three readers. Each clip contributes to the accuracy count once. [Per-recording manifest](three-reader-native-holdout.csv)

| Reader | Matched recording IDs in release | Selected | Reference words | Edits | Exact clips |
| --- | ---: | ---: | ---: | ---: | ---: |
| joe | 1,150 | 5 | 53 | 3 | 4 |
| kathleen | 1,620 | 5 | 45 | 5 | 0 |
| mike | 1,429 | 5 | 40 | 3 | 3 |

Mike’s 1.20-second “Do you want to write it down?” yielded “Want to write it down.” Two of Kathleen’s outputs also omitted the initial word in their published references. Joe’s “Ok, I will” against “Okay, I'll” accounted for three of the 11 edits. The scorer preserves apostrophes and gives spelling and contraction differences their normal edit costs. A discrepancy with the publisher’s reference alone cannot determine whether speech, segmentation or recognition caused it. [Project word scorer](../../../server/src/yap_server/transcript_metrics.py)

## Selection and reproduction

Nabu Casa collected the en_US reading voices **joe**, **kathleen** and **mike** for Home Assistant’s Year of Voice. OHF-Voice publishes these crowdsourced audio and text pairs under CC0-1.0. The v1.0.0 ZIP asset IDs were 109503543 (joe), 109793483 (kathleen) and 672717323 (mike). These sources are distinct from the 40-reader LibriSpeech silence experiment and Yap’s 23-word fixture. Model-training overlap is unknown. [Publisher and license](https://github.com/OHF-Voice/voice-datasets/blob/1692a7c509e35eceb5d3bd6a7581a104629ded0f/README.md) · [Release assets](https://github.com/OHF-Voice/voice-datasets/releases/tag/v1.0.0) · [Earlier experiment](https://github.com/ZoOtMcNoOt/yap/pull/257)

1. Within each reader’s archive, match audio to a published transcript and sort by the case-sensitive recording ID (filename stem). Joe’s WebM and Kathleen’s FLAC files have identically named text sidecars. Mike’s WAVs match the first pipe-delimited field in `en-US/mike/metadata.csv`.
2. Before recognition, select zero-based indices `floor((N − 1) × q)` for q = 0, 0.25, 0.5, 0.75 and 1. Exclude selected items above 12 seconds or unavailable, without replacement. All 15 qualified, ranging from 0.720 to 8.394 seconds. HTTP byte ranges were sufficient to read the release ZIP indexes and selected members. The manifest records their SHA-256s.
3. Decode each source member with FFmpeg 7.1.5 using `ffmpeg -i INPUT -map_metadata -1 -ac 1 -ar 16000 -c:a pcm_s16le OUTPUT.wav`. Verify the SHA-256 of the PCM data bytes and frame count. No silence trimming or padding was applied.
4. Stage the existing model using `python3 verification/test-desktop-dictation.py --prepare-installed-model STAGE`. Set `YAP_MODELS_DIR` to `STAGE/models` and `YAP_APP_DATA_DIR` to a fresh temporary directory. Use the native `nemotron_profile --verify-model` followed by `nemotron_profile --batch WAV…` in manifest order, interleaving the three readers at each quantile. Pass each published reference and native transcript to `word_error_rate`. Sum the edit distances, then divide by all 138 reference words. [Model archive verification](../../../verification/test-desktop-dictation.py) · [Native profiler](../../../desktop/src-tauri/examples/nemotron_profile.rs)

## Runtime and limits

The existing x86_64 Linux debug profiler used the app’s two-thread CPU recognizer and Nemotron 3.5 streaming 0.6B 1120 ms INT8 at revision `d2f58fb3c1ae44829133de74c1b5aa6e3e6dda04`. The project’s staging helper verified release archive SHA-256 `adbdd5e9fef87300c37cebfcfc4f1ebe56845c860c8a760af0a1dd65ce9beed3`. Native verification passed for the encoder, decoder, joiner and tokens. The profiler binary SHA-256 was `fe830fcb8705039a24c4c9001007ec28e80f00e474444f20a52771a3103cb400`. [Model revision](https://huggingface.co/csukuangfj2/sherpa-onnx-nemotron-3.5-asr-streaming-0.6b-1120ms-int8-2026-06-11/tree/d2f58fb3c1ae44829133de74c1b5aa6e3e6dda04) · [Native model catalog](../../../desktop/src-tauri/src/stt/nemotron.rs) · [Stream engine](../../../desktop/src-tauri/src/live/stream.rs)

The AMD EPYC 9V74 guest exposed five logical CPUs with a four-CPU cgroup quota. Each batch loaded the recognizer once and reset the stream between recordings. Per-clip decode includes finalization and excludes model loading and WAV file reads. Real-time factor (RTF) divides decode time by input duration. P90 is the 14th of the 15 sorted measurements.

| Local batch | Decode min / median / p90 / max (ms) | RTF min / median / p90 / max | Aggregate RTF |
| --- | --- | --- | ---: |
| Concurrent local Chromium suite | 232 / 937 / 1975 / 2865 | 0.224 / 0.327 / 0.410 / 0.455 | 0.337 |
| After the local Chromium suite | 240 / 975 / 1326 / 2000 | 0.234 / 0.289 / 0.333 / 0.401 | 0.272 |

Both batches returned identical transcripts for all 15 clips. Two runs cannot isolate the effect of competing load. This software trial covers the pinned Linux file-to-recognizer path. Physical microphones, Windows fresh capture, and representative field accuracy remain to be measured.

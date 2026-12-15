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

## Second corpus: 16 Edinburgh VCTK readers

The same pinned Linux recognizer made **3 edits across 108 reference words (2.78% WER)** on 16 short English studio readings from CSTR VCTK v0.92. Fourteen clips matched their normalized references. In p277_100 it omitted “was a” from “I was a spectator.” In p311_100 it substituted “was” for “is.” Each reader contributed one distinct prompt. The 51.583 seconds of speech came from a separate collection from the OHF-Voice clips above. Keep the two denominators separate. [Per-reader references, raw native output, counts and digests](vctk-native-holdout.csv)

| Clip | Reference words | Edits | Clip | Reference words | Edits |
| --- | ---: | ---: | --- | ---: | ---: |
| p225_103 | 7 | 0 | p284_100 | 6 | 0 |
| p232_100 | 3 | 0 | p294_100 | 8 | 0 |
| p240_100 | 6 | 0 | p303_100 | 9 | 0 |
| p248_100 | 4 | 0 | p311_100 | 6 | 1 |
| p255_100 | 6 | 0 | p318_100 | 8 | 0 |
| p263_100 | 11 | 0 | p335_100 | 6 | 0 |
| p270_100 | 6 | 0 | p347_100 | 5 | 0 |
| p277_100 | 11 | 2 | p376_100 | 6 | 0 |

Junichi Yamagishi, Christophe Veaux and Kirsten MacDonald published VCTK through the University of Edinburgh under CC BY 4.0. Its documentation describes people reading selected text in a recording chamber. The mirrored README matched the publisher-listed MD5. The release documents the corpus license; this trial did not inspect individual consent forms. NVIDIA describes a blend of public and proprietary training data, so overlap with these recordings is unknown. The earlier LibriSpeech experiment already covered all 40 test-clean readers. The VCTK observations are a small read-speech regression sample, with no physical microphone or field accuracy claim. [Edinburgh dataset, license and checksums](https://datashare.ed.ac.uk/items/30e7453c-9ea8-48b4-8e18-f96d0dc62928/full) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) · [Prior LibriSpeech experiment](https://github.com/ZoOtMcNoOt/yap/pull/257) · [NVIDIA model card](https://huggingface.co/nvidia/nemotron-3.5-asr-streaming-0.6b#training-datasets)

1. Before inference, sort the 109 numeric `pNNN` IDs in the pinned mirror’s `VCTK-Corpus-0.92/speaker-info.txt`. Take indices `floor(i × 108 / 15)` for i from 0 to 15 inclusive. For each reader, take the lexicographically first paired text and mic1 FLAC with utterance suffix at least 100. Exclude empty references and recordings outside (0, 20] seconds without replacement. All 16 qualified at 1.71–5.36 seconds. [Pinned mirror](https://github.com/milletyann/VCTK-Corpus-0.92/tree/4af5c66fddca9cde5ec24e5359929e5a7e7c953f) · [Speaker metadata](https://github.com/milletyann/VCTK-Corpus-0.92/blob/4af5c66fddca9cde5ec24e5359929e5a7e7c953f/VCTK-Corpus-0.92/speaker-info.txt)
2. Under `VCTK-Corpus-0.92`, use `txt/READER/ID.txt` and `wav48_silence_trimmed/READER/ID_mic1.flac`. Each source member matched the pinned Git blob and its SHA-256 in the manifest. The full 10.94 GB Edinburgh ZIP was not downloaded; TorchAudio publishes its expected SHA-256 as `f96258be9fdc2cbff6559541aae7ea4f59df3fcaf5cf963aae5ca647357e359c`. A reproducible USTAR of these 32 mirrored members plus the root README as `published-README.txt` and speaker-info.txt as `speakers.txt` hashed to `e6d0c52abd31b0093e1f00d4136b047ef66fbba4a9e565023451c66ef53e0367`. Use Python `tarfile.USTAR_FORMAT`, lexical path order, regular files only, mode 0644, zero owner IDs and mtime, empty owner/group names. [TorchAudio archive checksum](https://github.com/pytorch/audio/blob/efaadd2ab0a31d871c9bb6b05262e302d07d4fe8/src/torchaudio/datasets/vctk.py)
3. Use the FFmpeg 7.1.5 command above to convert the publisher’s 48 kHz mic1 FLAC to 16 kHz mono PCM16, retaining the publisher’s endpoints. Verify the PCM frames and digests, the same four model hashes and the same Linux profiler binary. Run its ordinary `--verify-model` and one `--batch` in the manifest’s numeric reader order. The established scorer compares each raw native transcript to its published reference. [Model verifier](../../../verification/test-desktop-dictation.py) · [Native batch](../../../desktop/src-tauri/examples/nemotron_profile.rs) · [Scorer](../../../server/src/yap_server/transcript_metrics.py)

The one two-thread CPU batch took 21.07 seconds end to end on the shared AMD EPYC 9V74 host. Per-clip decode including finalization took 517–1,506 ms, with median 935.5 ms and nearest-rank p90 1,132 ms. Aggregate RTF was 0.287. These figures describe this run with the default native model settings.

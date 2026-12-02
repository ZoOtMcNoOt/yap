# Can a substituted word inherit a source time?

The English MFA forced aligner assigned an interval to “volcano” in all five recordings, although the word appears in none of their published references. It also assigned intervals to three requested words in digital silence. A person can still read and export a corrected revision. Its word-time export requires every accepted word to map uniquely, in order, to an interval in the original result. The export binds the original result, accepted revision and corrected-text digests. This trial supplies no additional authority for inserted or substituted words. [Accepted correction contract](../../specs/accepted-correction-history.md) · [Native timing projection](../../../desktop/src-tauri/src/transcript_correction/timing.rs)

## Speech and controls

Each of the five recordings was tested three times. The aligner received the complete published sentence, then the same sentence with just the target replaced, first by the alternative below and then by “volcano.” All target spellings were in the dictionary. The first three alternatives had appeared in an earlier run of Yap’s pinned Nemotron recognizer. The final two were authored controls. The inputs were selected before running the forced aligner. They total 17.220 seconds of recorded English speech.

| Recording | Published word and interval (ms) | Alternative and interval (ms) | “volcano” (ms) |
| --- | --- | --- | --- |
| Mike, Harvard_L56_S02_0 | clams, 30–420 | lambs, 100–420 | 100–510 |
| Kathleen, arctic_b0539_1592524722 | you, 30–250 | we, 30–190 | 30–230 |
| Kathleen, arctic_a0252_1592711269 | o’brien, 70–570 | brian, 70–570 | 70–570 |
| Mike, time_0009 | midnight, 140–720 | midday, 140–630 | 150–630 |
| LibriSpeech, 2086-149220-0033 | portrait, 6,600–7,090 | porch, 6,600–7,030 | 6,640–7,000 |

Adding 8,000 leading zero samples to “midnight” moved its interval to 650–1,220 ms. The end coincided with the recording end in both trials. On 11,520 all-zero samples, the aligner reported “midnight” at 0–160 ms, “midday” at 0–120 ms and “volcano” at 500–720 ms. Running the whole 21-condition batch a second time reproduced all 208 word and silence intervals. A separate replay with one public CLI process per condition reproduced all speech and padded-audio results. On silence the CLI placed “midday” at 600–720 ms and “volcano” at 420–720 ms. It still returned a word interval for every silent input. The 15 speech alignments on an AMD EPYC 9V74 took 9–44 ms each after model load, with a median of 20 ms.

The result exposes a label, start and end for each word. It has no per-word score for whether the word occurred. These five prompts give lexical references only. A decision to export new acoustic timings needs independently adjudicated word presence and boundaries, including disagreement and held-out tests with confusable substitutions, absent words and silence. No user recordings or accepted revisions were processed. [Sherpa result contract](https://github.com/k2-fsa/sherpa-onnx/blob/v2.0.3/sherpa-onnx/c-api/c-api.h#L3041) · [Provider and language gates](../../adr/0024-global-language-routing.md)

## Reproduce the comparison

The probe used the Linux x86-64 Sherpa-ONNX 2.0.3 library and its default forced-alignment options. In a scratch directory, unpack the release’s `english-mfa-v3.1.0.tar.bz2` after verifying SHA-256 `86235e50fc9a8d9351c5622756c2cacd5164e3211fcbdf84bedbd00c98e916da` (47,567,475 bytes). Montreal Forced Aligner publishes the English 3.1.0 acoustic model and dictionary under CC BY 4.0. Sherpa repackaged the model and its pronunciations. [Model archive](https://github.com/k2-fsa/sherpa-onnx/releases/download/fa-models/english-mfa-v3.1.0.tar.bz2) · [Acoustic model card](https://github.com/MontrealCorpusTools/mfa-models/blob/9cbc4c96af41b8a0acbd98eb75888839af9f1e17/acoustic/english/mfa/v3.1.0/README.md) · [Dictionary card](https://github.com/MontrealCorpusTools/mfa-models/blob/9cbc4c96af41b8a0acbd98eb75888839af9f1e17/dictionary/english/mfa/v3.1.0/README.md)

OHF-Voice publishes the Mike and Kathleen recordings and prompts under CC0, with attribution to Nabu Casa’s Year of Voice. In the `v1.0.0` release, Mike’s two WAV files are under `en-US/mike/wav/` in `en_US-mike.zip`, with references in `en-US/mike/metadata.csv`. Kathleen’s FLACs and matching TXT files are under `en_US/` in `en_US-kathleen.zip`. Use the recording IDs above as filenames. LibriSpeech’s CC BY 4.0 WAV and its golden sentence are already in Yap, with WAV SHA-256 `5fceacff0315d49cb59fcc505bcecf1ed5f2f35c2897b1e65a59f30e5d922150`. [OHF-Voice attribution](https://github.com/OHF-Voice/voice-datasets/blob/1692a7c509e35eceb5d3bd6a7581a104629ded0f/README.md) · [Recording archives](https://github.com/OHF-Voice/voice-datasets/releases/tag/v1.0.0) · [LibriSpeech fixture](../../../server/tests/fixtures/asr/README.md) · [Source and golden sentence](../../../server/model-pools.lock.json)

Convert each OHF source with FFmpeg 7.1.5, keeping all samples. For example, copy Mike’s `time_0009.wav` beside the extracted model directory and run the following with the 2.0.3 `sherpa-onnx-fa` executable. The replay used the published `sherpa-onnx-v2.0.3-linux-x64-shared.tar.bz2` archive (SHA-256 `615b1bf0140bf09051c15fde6579e48543696352ebd477217d2e69b49d9aec13`). The `words` tier in each output TextGrid contains the intervals. [Upstream CLI and flags](https://github.com/k2-fsa/sherpa-onnx/blob/v2.0.3/sherpa-onnx/csrc/sherpa-onnx-fa.cc) · [Linux release](https://github.com/k2-fsa/sherpa-onnx/releases/tag/v2.0.3)

```sh
ffmpeg -v error -i time_0009.wav -map_metadata -1 -ac 1 -ar 16000 -c:a pcm_s16le midnight.wav
model=english-mfa-v3.1.0
for word in midnight midday volcano; do
  sherpa-onnx-fa --model-dir="$model" --lexicon="$model/lexicon.txt" \
    --wav=midnight.wav --text="$word" --out="$word.TextGrid"
done
```

For the other four rows use each complete reference in lowercase, remove terminal sentence punctuation, and replace only the word shown. Use the source’s ASCII apostrophe in `o'brien`. To reproduce the six controls, align the same three single words against each of two PCM16 mono WAVs at 16 kHz. Create the first by prepending exactly 16,000 zero bytes to the unaltered “midnight” PCM payload, and the second using exactly 23,040 zero bytes as its entire payload.

| Canonical mono PCM16 payload | SHA-256 (excluding WAV header) |
| --- | --- |
| Harvard_L56_S02_0 | `7b254eafce9248901a1e4026e69354a3fdcd0b6070b2bcfa4d72292256e63c66` |
| arctic_b0539_1592524722 | `4f0cf5acd6ead1aeeb4d58e39d4d14ca1b7b4e01adbfe5b1b8956b9bfe6c0721` |
| arctic_a0252_1592711269 | `a998b88fca6861e46dc00bfa1ece3331587df9f04365ff2d0212020432b73005` |
| time_0009 | `25a359580770d0c0ebfad424bbd9e58acb584d57468e2b914d94b5ae396c1a26` |

# Punctuation in new dictations

A range such as `2..4` became the decimal `2.4` when Yap saved the transcript. The same cleanup turned `../notes` into `./notes` and `Wait...` into `Wait.`. These changes happened after recognition. A word score that ignores punctuation can miss all three.

[Live text cleanup](../../../desktop/src-tauri/src/live/recordings/transcripts/text.rs) now removes one of exactly two final periods following a letter in a whitespace-delimited word. For example, `stop..` still becomes `stop.`. A literal double period in that position remains ambiguous. No stored transcript or correction is rewritten.

## Native checks

From `desktop/src-tauri`, run `cargo test --locked --lib live::recordings::tests::transcripts` and `cargo test --locked --lib live::actions::tests::completion`.

- The [recording test](../../../desktop/src-tauri/src/live/recordings/tests/transcripts.rs) publishes a disposable capture with a finalized segment, lists the saved files again and reads the committed correction source. Compare the exact text, segment and completed dictation. The input covers both `../notes` and `..\notes`. The partial transcript check covers open ranges, embedded dots, standalone dots and non-English letters.
- The [completion tests](../../../desktop/src-tauri/src/live/actions/tests/completion.rs) check the text sent to a simulated injection target and the saved text used to retry a failed clipboard transfer. A changed file still blocks the retry.

Applying the previous and revised cleanup functions to the same [62 profiler outputs](profiler-input-and-threads.md#same-audio-as-home) gave identical text in all 62 comparisons. These English recordings include two joins of the shorter clips. This comparison checks for changes on those samples. It cannot establish whether the recognizer emits the intended punctuation in spoken ranges or paths. The regression tests supply the recognized text and exercise the native save and delivery code. Physical capture and pasting into another app still need target checks for these examples.

## Capitalization in technical terms

With en-US selected, the recognizer returned “The server uses IPv four and IPv six” for a synthetic English clip. Home changed both occurrences of `IPv` to `Ipv` before Copy and Export. The old cleanup lowercased the second letter whenever a word began with two capitals and a lowercase letter. The same rule changed `IPv6`, `OAuth2`, `DDoS` and `IDs.txt` in native tests. A word score that ignores case misses these changes.

Yap now corrects a second initial capital only in words of four or more letters when every remaining letter is lowercase. It ignores trailing periods, commas, exclamation marks, question marks, colons and semicolons for this check. Digits and internal punctuation prevent the change. This still changes `THank` to `Thank`. Short labels such as `IPv` and `GHz` keep their case. There is a tradeoff for plain words. `THe` now stays as recognized, and the rule can still change `OAuth` to `Oauth`. No saved file is rewritten.

### Offline comparison on December 15, 2026

- The earlier and revised Rust functions produced identical text for all 62 [recorded model outputs](profiler-input-and-threads.csv). Each raw transcript matched its published `afterSha256`.
- A separate en-US batch used four English Flite voices and four prompts. The pinned Nemotron model returned `IPv` six times across four of the 16 clips. The revised cleanup kept all six. The other twelve results were unchanged. The model spelled out the version numbers and missed parts of several prompts. None of the clips returned the exact forms `OAuth2` or `DDoS`. The native regression tests supply those strings directly.
- In a separate WebKitGTK trial, each affected clip went through **Home → Transcribe on this device…** on two Linux development builds with en-US selected. At `21c88ea4`, the four previews, clipboard copies and exported files all contained `Ipv`. The updated cleanup preserved every `IPv`. Each of the eight runs checked the three source files after exit.
- The recording test saves a new dictation and opens its transcript and correction segment again. The delivery tests check a simulated injection target and Paste Last after a failed clipboard transfer. These checks cover cleanup after recognition. Natural speech, physical microphones and desktop delivery still need target measurements.

### Match the language in Home

The profiler previously always used en-US. It now accepts `--language` before a single WAV or `--batch` and reports the BCP 47 tag with each result. Omitting the flag still selects en-US. The profiler uses the same language check as live dictation. It rejected `el-GR` in this build.

Changing only the language to en-GB changed seven of the 16 raw outputs. For `awb-2.wav`, both the single and batch en-GB runs returned “The server uses Ipv four and Ipv six”. Home, Copy and Export reproduced the lowercase `p` in an en-GB profile with the revised cleanup. This difference comes from the recognizer. All 16 default en-US outputs matched the earlier profiler. These synthetic results do not establish which language setting performs better on human speech.

### Repeat the comparison

To repeat the batch, use FFmpeg 7.1.5 with the Flite filter on Linux. Run the [native profiler](../../../desktop/src-tauri/examples/nemotron_profile.rs) with the [verified offline model](three-reader-native-holdout.md#runtime-and-limits). In a fresh directory, write each of these lines to a file named `phrases`, one line per prompt.

```text
Does this network support I P V six?
The server uses I P V four and I P V six.
Please check the settings for O auth two.
We need to enable D dos protection.
```

```bash
for voice in awb kal16 rms slt; do
  n=0
  while IFS= read -r line; do
    n=$((n + 1))
    ffmpeg -nostdin -loglevel error -f lavfi -i "flite=text='$line':voice=$voice" \
      -ar 16000 -ac 1 -bitexact -codec:a pcm_s16le "$voice-$n.wav"
  done < phrases
done
nemotron_profile --verify-model && nemotron_profile --batch *.wav
nemotron_profile --language en-GB --batch *.wav
```

To compare with Home, use `awb-1.wav`, `awb-2.wav`, `rms-1.wav` and `rms-2.wav` one at a time. In a disposable copy of the [audio-only fixture](../../../verification/fixtures/package-profile/local-dictation), substitute the clip and update its byte count and SHA-256 in both JSON files. Recompute the commit’s capture sidecar SHA-256. Use a fresh offline profile for each run. Check the preview against the matching profiler row and compare the copied and exported text byte for byte. The WAV SHA-256 for `awb-2.wav` here was `86f40c3b825431d31c5321ae91873a04e3e04c48ecc8d2093aa8dfd75043dc04`.

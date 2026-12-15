# Sustained English reading through the native recognizer

Yap’s two-thread offline recognizer returned a single final transcript for **152.732 seconds of continuous English**. Compared with the publisher’s synchronized reading text, it made **21 word edits across 388 reference tokens (5.41%)** using the project’s server scorer. The test uses one narrator and one literary passage. It extends the short-clip evidence without qualifying acoustic hardware, a maximum session duration, or accuracy across users. [Earlier 15-clip test](three-reader-native-holdout.md) · [Server scoring rules](../../../server/src/yap_server/transcript_metrics.py)

## Selection and source

The selection rule was fixed before inference. Start at the first timed prose word of chapter one and stop at the first complete paragraph boundary at least two minutes later. For Herman Melville’s *Moby Dick, or the Whale*, this selects the first three prose paragraphs from the same published audio file, from 29.268 seconds inclusive to 182.000 seconds exclusive. The media overlay links words, sentences and paragraphs to Gutenberg’s human-edited edition #2701. This measures agreement with that published text, which can include differences between an author’s wording and a reader’s performance. [Timed source spans](https://github.com/IDPF/epub3-samples/blob/7651e2002b631e6577fadf7e9e0692fa6efb8746/30/moby-dick-mo/OPS/chapter_001_overlay.smil) · [Reading text](https://github.com/IDPF/epub3-samples/blob/7651e2002b631e6577fadf7e9e0692fa6efb8746/30/moby-dick-mo/OPS/chapter_001.xhtml)

LibriVox credits **Stewart Wills** for chapters 001–002 and declares its recordings public domain in the United States. The IDPF EPUB, maintained by W3C’s EPUB 3 Community Group, spells his name “Stuart” in its package metadata. The EPUB samples carry CC BY-SA 3.0 unless otherwise indicated in the publisher’s table, which gives no separate condition for this sample. [LibriVox recording](https://librivox.org/moby-dick-by-herman-melville/) · [Recording rights](https://librivox.org/pages/public-domain/) · [Package metadata](https://github.com/IDPF/epub3-samples/blob/7651e2002b631e6577fadf7e9e0692fa6efb8746/30/moby-dick-mo/OPS/package.opf#L34) · [Sample licensing](https://github.com/IDPF/epub3-samples/blob/7651e2002b631e6577fadf7e9e0692fa6efb8746/README.md#licensing) · [Sample table](https://github.com/IDPF/epub3-samples/blob/0624b513cdd6d2aaaca4ad6e106980b8d6cb2852/30/samples.html#L281)

## Measured on Linux x86-64

| Measurement | Result |
| --- | --- |
| Canonical server score | 14 substitutions, six deletions, one insertion. The final contained 383 tokens. |
| Native profiler score | 74 edits across 379 whitespace-separated reference tokens (19.53%). Its scorer ignores ASCII case and retains punctuation. |
| First nonempty hypothesis | 246 ms from the start of the decode loop |
| Decode including finalization | 33.866 s, real-time factor 0.222 (about 4.51× real time) |
| Recognizer load / complete process | 9.603 s / 44.041 s |
| Final short input / end-of-stream flush | 6,592 samples (412 ms of audio) processed in 217 ms / 454 ms |
| Process peak resident memory | 1,000,560 KiB (977.1 MiB), from Linux wait4 |

The unmodified debug profiler loaded Nemotron 3.5 Streaming 0.6B INT8, pinned revision `d2f58fb3c1ae44829133de74c1b5aa6e3e6dda04`. All four local model files passed their published SHA-256 checks. The AMD EPYC 9V74 host had a four-CPU cgroup quota. A first attempt ended with SIGKILL after 13.73 s while the shared cgroup reported OOM kills. The same frozen input completed after temporary build caches were moved. No OOM counts changed during the successful run. Physical microphones, real-time capture queue pressure, thermal limits and long-session resident-memory ceilings remain open. [Native profiler](../../../desktop/src-tauri/examples/nemotron_profile.rs) · [Pinned model and CPU budget](../../../desktop/src-tauri/src/stt/nemotron.rs) · [Native scoring rules](../../../desktop/src-tauri/src/stt/parity.rs)

## Word order and stream continuity

A separate run of the same executable used GDB to observe the input counts and returned JSON at sherpa-onnx’s existing streaming API. It saw 136 full pushes of 17,920 samples, the final 6,592 samples, and the recognizer’s own 24,000 silent samples at finalization. Applying the engine’s usual nonempty, changed-text condition produced **132 interim transcripts**. Of these, 120 were exact normalized prefixes of the final. Twelve updates revised a single trailing token. For example, a partial word at chunk nine became “particular” at chunk ten. The last partial retained all 383 normalized tokens through finalization. The final text matched the unobserved run byte for byte. These are engine observations from file input fed as soon as each decode finished. The desktop microphone, capture queue, screen updates and physical clock were outside this measurement. [Engine update and finalization](../../../desktop/src-tauri/src/live/stream.rs) · [Live worker scheduling](../../../desktop/src-tauri/src/live/runtime/stream_session.rs) · [Pinned streaming API](https://docs.rs/sherpa-onnx/2.0.3/src/sherpa_onnx/online_asr.rs.html)

For a separate check against published timing, compare two reference tokens on each side of every interior EPUB cue boundary, using all tokens available at the beginning. Six of the 11 overlapping windows matched in order with no edits. Errors included both omitted opening words, several place names and orthographic differences. The frozen reference uses a curly apostrophe in “people’s” and the recognizer used a straight apostrophe, which the server tokenizer treats differently. The EPUB gives only paragraph timing for its second and third paragraphs. This check cannot assign timing to individual words throughout those paragraphs.

After scoring the frozen passage, we tested its missing opening words using three short inputs with an identical 8.96-second speech suffix (143,360 source samples). The unpadded suffix again began “Ishmael.” Adding either 2.24 seconds of digital silence or the actual preceding 2.24 seconds from the MPEG-4 restored “Call me Ishmael.” Each input used a fresh stream in the existing profiler’s batch mode. The original 5.41% score stands. This demonstrates start-context sensitivity on this recording. An appropriate next test is a separate reader speaking immediately after an installed dictation start, with independent onset timing and the original capture and transcript checked separately. A change to recognizer startup would also need to preserve recorded bytes, source time and end-of-stream behavior. [Installed second-reader onset trial](installed-opening-words.md)

## Reproduction

Fetch the chapter-pair MPEG-4 from the pinned [publisher directory](https://github.com/IDPF/epub3-samples/tree/7651e2002b631e6577fadf7e9e0692fa6efb8746/30/moby-dick-mo/OPS/audio). Its SHA-256 is `67cf076d8262708d0055a1211d9f022f734f5db34a43eaf45807fe1145c705f7`. FFmpeg 7.1.5 produced **2,443,712** mono PCM16 samples with raw PCM SHA-256 `baae15cdaeb0dc6c5d5aed2f03d3d340c9f182823ed8ac0acc7c2e33210a1771`.

```sh
ffmpeg -i mobydick_001_002_melville.mp4 \
  -af 'aresample=16000,atrim=start_sample=468288:end_sample=2912000,asetpts=PTS-STARTPTS' \
  -ac 1 -ar 16000 -c:a pcm_s16le -map_metadata -1 original-reading.wav
```

From the source XHTML, join the text of the first three prose paragraphs with a single space between words and append LF. The UTF-8 reference file has SHA-256 `6bc35518879809293e59299640c69ea6b28e7c6bbba6193628ffc2171950c81f`. Use the already verified model directory and a disposable app profile. The x86-64 profiler executable SHA-256 for the reported run was `63d89f5c1cd45c887f464614db01583e1f082ac1a74fbc36fae6cf610d3edfe9`.

```sh
nemotron_profile --verify-model
nemotron_profile original-reading.wav reference.txt
```

To check the exact final text before scoring, take the UTF-8 bytes after `transcript=` up to the line ending. Their SHA-256 was `cf7b53d218c4494b56ab27dec92727a95b95c1f01355cb662a6b86cdae2a02e5` in both runs.

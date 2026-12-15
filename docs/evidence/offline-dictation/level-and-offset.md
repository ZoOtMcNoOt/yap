# Do quieter audio or a different start time explain the errors?

Keep the recorded samples unchanged. Raising the level recovered no words on the quietest reading. A short lead-in recovered the opening of one difficult reading, then introduced five new errors across the other recordings and fixed three.

On December 15, 2026 we replayed the files on Linux with the pinned Nemotron recognizer from the [paired VCTK run](vctk-paired.md). Two microphones recorded each performance. The channels share a reference and are correlated. [All 74 trials](level-and-offset.csv) include the transformed PCM digests, raw output, scores and timing.

## Peak level

For each microphone we swapped the peak levels of the quietest reading and the first reading in the manifest. Each file kept its reference, duration and endpoints.

| Reading | Channel | Peak before → after, PCM16 | Word edits before → after |
| --- | --- | ---: | ---: |
| p341_101 | mic1 | 447 → 20,637 | 6 → 6 |
| p341_101 | mic2 | 111 → 24,307 | 6 → 6 |
| p225_103 | mic1 | 20,637 → 447 | 0 → 0 |
| p225_103 | mic2 | 24,307 → 111 | 0 → 4 |

Both louder p341_101 copies still returned empty text. The quieter p225_103 copies still produced words. Peak level alone did not predict the recognition outcome. Leave both empty results in the score pending independent listening review.

## Time before the first sample

Both channels of p330_101 lost “Obviously, someone” in the original run. Prepending 280 or 840 ms of digital silence recovered all eight words on both channels. At 560 ms the first channel still missed “Obviously”. Each trial preserved every original sample.

We applied the shortest successful offset, 280 ms, to the other 29 readings. We excluded p330_101 from this comparison because it determined the offset.

| Channel | Reference words | Original edits | With lead-in | Newly wrong readings | Newly exact readings |
| --- | ---: | ---: | ---: | --- | --- |
| mic1 | 207 | 12 (5.80%) | 14 (6.76%) | p255_100, p294_100, p347_100 | p252_101 |
| mic2 | 207 | 10 (4.83%) | 10 (4.83%) | p294_100, p347_100 | p252_101, p306_101 |

We then repeated the 58 original files in the same order. Their frame counts and raw transcripts matched the earlier baseline exactly. The mixed results rule out a general improvement on this sample. A live test would also need to account for capture timing and recognition latency. No input processing changed in Yap.

## Repeat the comparison

1. Follow the [source, attribution, conversion and model instructions](vctk-paired.md#reproduction). Match each source PCM digest to the [original manifest](vctk-paired.csv) by ID and microphone. The recordings come from CSTR VCTK v0.92 by Junichi Yamagishi, Christophe Veaux and Kirsten MacDonald, University of Edinburgh, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
2. Use signed little-endian mono PCM16 at 16 kHz. For `matched`, multiply each sample in float64 by the target peak from the other reading on the same channel and divide by its original peak. Round to the nearest integer with ties to even. No sample clipped. For numeric variants, prepend 16 zero samples per millisecond. Hash the resulting PCM payload without the WAV header.
3. Run the first 16 rows as one batch and the remaining 58 as another in the order shown. Use the same native profiler binary and two-thread CPU settings as the paired run. Each file starts a new stream. Score with [the project scorer](../../../server/src/yap_server/transcript_metrics.py). An independent word edit-distance calculation agreed on all 74 trials. Timings reflect a shared host and cannot establish live latency.

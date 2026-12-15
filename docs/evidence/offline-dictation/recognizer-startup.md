# Loading the offline recognizer and reusing it

On December 15, 2026, loading a new recognizer took longer than the entire 7.435-second test clip in each of three Linux processes. Measure the first load separately from decode throughput when investigating a short dictation that ends before a transcript appears.

## Fresh processes

Each invocation of the debug profiler used a fresh app data directory, the same already installed model and the [locked LibriSpeech recording](../../../server/model-pools.lock.json). The OS file cache was left alone. The host was a shared Linux x86-64 machine with a four-CPU quota. All durations below are in milliseconds.

| Run | Load including verified snapshots | Native recognizer creation within load | First text from decode start | Decode including finish |
| --- | ---: | ---: | ---: | ---: |
| 1 | 13,126 | 8,123 | 966 | 5,788 |
| 2 | 8,694 | 7,428 | 1,200 | 5,634 |
| 3 | 12,279 | 9,290 | 820 | 4,737 |

The native column comes from the existing `nemotron.load` diagnostic around recognizer creation. Total load also covers model checks, snapshot preparation, revalidation and stream creation. The difference cannot be attributed to hashing alone.

## Reusing one recognizer

The offline verification command loaded the model in 10,121 ms, decoded the same recording in 4,388 ms and returned the first text 395 ms into decode. Resetting the stream for 118,960 silent samples took 216 µs. Silence produced no text. The next reset took 398 µs. The repeated recording decoded in 3,759 ms with first text at 536 ms. Both readings had zero normalized word errors.

A separate run with the pending integration changes loaded in 16,556 ms and decoded the speech in 7,086 and 5,367 ms. The spread on this shared host makes these observations unsuitable as a speedup estimate. Both runs used the pinned two-thread Nemotron 3.5 Streaming 0.6B INT8 model.

## Reproduce offline

With the [verified model directory](three-reader-native-holdout.md#runtime-and-limits) already staged, run the following from the checkout.

```sh
python3 verification/test-desktop-dictation.py --installed-models "$YAP_MODELS_DIR"
```

In the profiler’s batch JSON, only the first row has `load_ms`. Subsequent rows have `reset_us` for replacing the stream on the same recognizer. The timer for `first_text_ms` starts with decode and includes a first result emitted during finish. Silence should yield a null time and an empty transcript. The real-time check continues to compare decode with audio duration. These file replays exclude microphone capture, keyboard handling and persistence. See [installed release-to-save measurements](stop-to-saved-transcript.md) for those steps.

The standalone profiler with a reference file reports `punctuation_sensitive_wer_percent`. It splits on whitespace and ignores ASCII case. The final period missing from this reading counts as one edit in 23 words (4.35%). The [regression scorer](../../../server/src/yap_server/transcript_metrics.py) normalizes case and punctuation and reports zero edits. Keep the two measures separate when comparing runs.

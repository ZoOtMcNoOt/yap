# Punctuation in new dictations

A range such as `2..4` became the decimal `2.4` when Yap saved the transcript. The same cleanup turned `../notes` into `./notes` and `Wait...` into `Wait.`. These changes happened after recognition. A word score that ignores punctuation can miss all three.

[Live text cleanup](../../../desktop/src-tauri/src/live/recordings/transcripts/text.rs) now removes one of exactly two final periods following a letter in a whitespace-delimited word. For example, `stop..` still becomes `stop.`. A literal double period in that position remains ambiguous. Yap keeps the existing spacing and capitalization rules. No stored transcript or correction is rewritten.

## Native checks

From `desktop/src-tauri`, run `cargo test --locked --lib live::recordings::tests::transcripts` and `cargo test --locked --lib live::actions::tests::completion`.

- The [recording test](../../../desktop/src-tauri/src/live/recordings/tests/transcripts.rs) publishes a disposable capture with a finalized segment, lists the saved files again and reads the committed correction source. Compare the exact text, segment and completed dictation. The input covers both `../notes` and `..\notes`. The partial transcript check covers open ranges, embedded dots, standalone dots and non-English letters.
- The [completion tests](../../../desktop/src-tauri/src/live/actions/tests/completion.rs) check the text sent to a simulated injection target and the saved text used to retry a failed clipboard transfer. A changed file still blocks the retry.

Applying the previous and revised cleanup functions to the same [62 profiler outputs](profiler-input-and-threads.md#same-audio-as-home) gave identical text in all 62 comparisons. These English recordings include two joins of the shorter clips. This comparison checks for changes on those samples. It cannot establish whether the recognizer emits the intended punctuation in spoken ranges or paths. The regression tests supply the recognized text and exercise the native save and delivery code. Physical capture and pasting into another app still need target checks for these examples.

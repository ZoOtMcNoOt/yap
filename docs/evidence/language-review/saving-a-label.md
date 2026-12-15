# Saving a language label against the reviewed transcript

In History, open a recording with automatic language labels. Choose **Show all transcript labels**, change a segment and choose **Save label**. If the recording or its correction history has changed, Yap closes the stale form and explains how to reopen the recording. A new review reads the current result before accepting another choice.

## Reproduction on December 15, 2026

At `3c0ba92f`, a disposable native test opened a result containing “hello bonjour”. It replaced the fixture with “hello ciao”, keeping the same session, result path, correction revision zero and segment index. Saving the earlier French choice wrote correction 1 against “ciao”. The existing check compared two reads during the save. Both reads already saw the replacement.

The [History command](../../../desktop/src-tauri/src/commands/history.rs) now receives the reviewed result’s SHA-256 alongside the expected correction revision. While holding the recording mutation lock, the writer compares both against the loaded review before selecting a segment. It checks the source again before writing and verifies the saved chain against the reviewed result. The correction format and existing user files are unchanged.

## Verification

- The [native regression](../../../desktop/src-tauri/src/jobs/remote/language_label_corrections.rs) checks that the stale save reports a conflict, creates no correction directory and leaves the replacement result and transcript byte-for-byte intact. Reviewing the current source allows an Italian label to persist as revision 1. A separate [concurrency test](../../../desktop/src-tauri/src/jobs/commands/language_label_corrections.rs) still requires one successful edit and one conflict.
- The [browser journey](../../../desktop/tests/e2e/language-label-review.spec.ts) uses the recording dialog at 640 × 480. A first prototype removed the old controls but left keyboard focus on the whole dialog. Following the [revision review focus checks](../design-refresh/2026-12-02/product-flows.md#compare-an-accepted-revision-with-the-original), the alert receives focus when the form disappears. Escape returns to the recording. Reopening sends the new result fingerprint with the same correction revision.
- WebKitGTK 2.52.6 under Xvfb also focused the alert, closed and reopened the recording and saved using the second fingerprint. Both browser runs simulated native commands. The Rust checks used temporary files on Linux.

From `desktop`, run `pnpm test:e2e language-label-review.spec.ts` and `pnpm test tests/unit/language-label-corrections.test.tsx`. From `desktop/src-tauri`, run `cargo test --locked --lib language_label_correction`. Language detection accuracy and independent composition with speaker intervals remain open.

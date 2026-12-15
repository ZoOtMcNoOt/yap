# Where saved speaker turns overlap

In History, choose **Review recording** for a meeting with timed speakers. Each affected turn shows the part of its time range that another turn shares. An unknown speaker stays unknown. The text, copy action and timed exports keep their original content.

[Amie](https://mobbin.com/screens/3dfdd9ec-a81c-437c-8bb3-ddac9c0e7d96?utm_source=chatgpt&utm_medium=ai-assistant&utm_source_platform=mcp) places timestamps beside speaker labels. [Grain](https://mobbin.com/screens/7cb848ca-7570-47e3-ae14-675a636ce386?utm_source=chatgpt&utm_medium=ai-assistant&utm_source_platform=mcp) also has a separate timeline for each speaker. At 640 × 480, placing the range between the speaker and their words kept both ranges in view without a second pane.

## What the times mean

The [native reader](../../../desktop/src-tauri/src/jobs/commands/catalog.rs) verifies the recording and revision before returning ordered turns. A published group can connect three turns even when the first and last never meet. The [reader](../../../desktop/src/lib/speaker-transcript.ts) uses the [end-exclusive intervals](../../adr/0020-meeting-capture-diarization-authority.md) from that group across page boundaries. It merges continuous overlaps and clips each range to its turn. The first two ranges and a count of any others keep each label short. The later turns retain their own times.

| Saved turn in seconds | Overlap shown in seconds |
| --- | --- |
| 0–1 | 0.7–1 |
| 0.7–1.8 | 0.7–1 and 1.5–1.8 |
| 1.5–2.2 | 1.5–1.8 |

## Checks on December 15, 2026

- At `3c0ba92f`, two [Chromium checks](../../../desktop/tests/e2e/timed-speaker-export.spec.ts) found zero labels. In the updated reader, turns 200 and 201 each showed **3:20–3:20.25** on their respective pages. Keyboard navigation kept the first turn below the search bar.
- Chromium and WebKitGTK 2.52.6 at 640 × 480 showed **0:00.8–0:01.9** for both “Café — 日本語” and the unknown speaker. A failed source check removed both labels. Refreshing a different revision showed **0:01.2–0:01.9** on both. These runs used the test renderer and simulated commands. WebKitGTK used a local test page under Xvfb.
- The [projection tests](../../../desktop/tests/unit/speaker-transcript.test.ts) cover repeated labels, duplicate and nested intervals, separate groups, touching endpoints and 500 interruptions. A separate local comparison counted active turns at every millisecond across 1,000 generated timelines. All 31,992 turn labels matched. At the 100,000-turn limit, both simultaneous turns and one long turn with 99,999 interruptions produced 200 labels on page one.
- The [Linux native test](../../../desktop/src-tauri/src/jobs/drain/tests/processing.rs) published a simulated partial result, closed and reopened the job database, then read the serialized History detail. It retained all eight texts, their 0–10 ms intervals and the published overlap group alongside the capacity warning. From `desktop/src-tauri`, run `cargo test --locked --lib partial_server_result_is_published_before_the_ledger_becomes_partial`.
- From `desktop`, `pnpm build` passed, `pnpm test --maxWorkers=2` passed 433 tests with two Windows-only skips, and `pnpm test:e2e timed-speaker-export.spec.ts` passed all 24 tests.

[OQ-30](../../roadmap/ROADMAP.md) remains partial. This verifies how Yap presents published turn times. Multilingual text alone supplies no language boundaries. Independent language spans, correction precedence and real multi-speaker accuracy still need verification. No model, capture device or production route was qualified by these checks.

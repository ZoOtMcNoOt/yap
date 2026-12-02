# Saved speaker jump latency by library size

A repeated speaker jump previously loaded every recording job, even when the selected job sorted first. Filtering by exact published output before decoding reduced the 10,000-job median from 267.790 ms to 1.573 ms. The native reader returned the same verified timeline on every call. The query uses the existing status index and preserves the original earliest-job tie break. [Original ledger lookup](https://github.com/ZoOtMcNoOt/yap/blob/fea606eb9f7694746d51b74a31e50ddd9a8af388/desktop/src-tauri/src/jobs/commands/catalog.rs#L264-L295) · [Ledger selection test](../../../desktop/src-tauri/src/jobs/ledger/tests.rs)

| Total jobs | Completed / waiting | Parent median / p95 (ms) | Candidate median / p95 (ms) |
| ---: | ---: | ---: | ---: |
| 10 | 10 / 0 | 1.710 / 2.661 | 1.167 / 3.088 |
| 500 | 500 / 0 | 12.762 / 43.137 | 1.690 / 2.189 |
| 1,000 | 500 / 500 | 24.556 / 33.459 | 1.397 / 1.892 |
| 10,000 | 500 / 9,500 | 267.790 / 705.671 | 1.573 / 3.544 |

At 10 jobs the candidate p95 increased by 0.427 ms. Variation includes concurrent work on a shared Debian 13 x86-64 host with an AMD EPYC 9V74 and a four-CPU quota. The elapsed interval covers the native reader backend, including saved-result validation. UI dispatch, time waiting for the playback permit, rendering and audible playback fall outside it. [Reader invocation](../../../desktop/src/components/playback/use-speaker-turn-seek.ts) · [Native command](../../../desktop/src-tauri/src/commands/history.rs)

## Reproduction

1. Compare parent `fea606eb9f7694746d51b74a31e50ddd9a8af388` with candidate `ef5408f636a3c1cf1f7fe615a6ea083e79a6694d`. Use the existing `completed_remote_catalog_revalidates_the_immutable_result_before_history_projection` test fixture, after it successfully attaches the renamed original WAV. Keep its real SQLite job, published result, manifest, digest, playback admission and 157-sample WAV throughout. [Native fixture](../../../desktop/src-tauri/src/jobs/commands/tests/catalog_imports.rs)
2. Open a second SQLite connection to the disposable fixture database. In a transaction, clone the target's recording-job metadata up to each table size. Give each filler a unique ID, source and display name and successively later creation time so the selected job sorts first. Give up to 499 fillers status `complete` and distinct output paths. Give the rest status `blocked_server_unavailable` and NULL output. The largest cases therefore exercise accumulated queue work alongside the 500 ordinary terminal jobs allowed by retention. [Retention](../../../desktop/src-tauri/src/jobs/ledger/retention.rs)
3. Visit sizes 10, 500, 1,000, 10,000 and immediately repeat in reverse order. With caches warm, run three warm-ups then 25 sequential calls per visit. Time only `jobs.speaker_playback_timeline(session, output_path, &binding.result_sha256, &chosen.verified_playback_path, &media)` with `Instant`. Check the entire returned timeline against `chosen` after every invocation. Pool 50 retained observations per size and calculate the median and nearest-rank p95.
4. Run the fixture alone from `desktop/src-tauri` using `cargo test --locked --offline --lib completed_remote_catalog_revalidates_the_immutable_result_before_history_projection -- --nocapture --test-threads=1`. Both measurements used Rust 1.100.1, the unoptimized native test profile, disabled debug symbols and incremental compilation. No server or model ran.

The parent called `list_jobs` once per jump and collected all N recording-job records. On the candidate, a counter in `raw_job_from_row` measured one recording-job row decoded per jump and zero calls to `list_jobs`. SQLite may examine additional index entries to select the winner. Both versions passed all 224 timeline comparisons, including warm-ups, and the fixture's existing assertions. [Row decoder](../../../desktop/src-tauri/src/jobs/ledger/row_mapping.rs) · [Database indexes](../../../desktop/src-tauri/migrations/0001_current_job_ledger.sql)

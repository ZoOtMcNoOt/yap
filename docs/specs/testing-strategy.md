# Testing strategy

Use generated audio for deterministic behavior, licensed speech for recognition checks and held-out recordings for accuracy claims. Keep private recordings, transcripts, host details and scan output outside Git and hosted artifacts. The [active queue](../plans/active/2026-10-02-yap-project-hill-climb.md#what-to-work-on-now) tracks which installed desktop workflows have passed.

One licensed LibriSpeech recording with a locked transcript exercises the private Cohere worker. Phase 6 exercised preprocessing, language routing, alignment and provider candidates. Tiron reached History through an authenticated job on ARM64 in Preview. Representative provider comparisons, private meeting scores and production qualification remain open. The [original verification record](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/specs/testing-strategy.md) preserves candidate revisions, image digests and receipt hashes.

## 1. Test layers

| Layer | What | Tooling |
|-------|------|---------|
| **Unit** | Pure logic — error mapping, language code map, manifest serde, path naming | `vitest` (TS), `cargo test` (Rust) |
| **Integration** | Rust ↔ sidecar over real IPC; one fixture in → expected shape out | `cargo test` w/ sidecar launched; tagged `#[ignore]` unless binaries present |
| **E2E (smoke)** | App boots, overlay responds, desktop shell opens | Playwright for browser/Tauri shell surfaces; WebdriverIO for true desktop smoke |
| **Accuracy** | WER spot-check vs golden transcripts | Phase 4 standard-library WER gate now; backend-specific licensed suites later |
| **Diarization** | DER/JER, speaker count, short-turn recall, overlap, and identity false-name gates | License-clear RTTM fixtures + benchmark harness |
| **Reliability/privacy** | Gap recovery, batch reconnect/cancellation/restart/retention, consent, deletion, tenant isolation | Rust integration plus Python service/API/contract tests |
| **Performance** | Capture drops, ASR regression, CPU, RSS, and RTF | Deterministic profiler jobs; hardware results recorded separately from CI pass/fail when hosts differ |

Keep unit/integration fast and offline. Accuracy + E2E run on the per-OS matrix.

### Phase 5 checked-head boundary

Run the Rust and Python suites on the same revision for reconnect, cancellation races, retries, restart, malformed input, worker failure, saturation, storage limits and retention. The native test owns its configured SSH forward and interrupts and restores it around the same durable job. The GB10 check takes a licensed desktop import through the actual worker and History, measures word error rate, and verifies teardown.

### Phase 6 target boundary

The integrated gate admits one run of its ordered checks on one frozen revision. Its validator rejects drift in the revision, definitions, results or order. Hosted CI, CodeQL and the disposable Windows installer supply the PR checks. [Preprocessing and language-routing gate](../runbooks/integrated-preprocessing-language-routing-gate.md)

CodeQL schedules all six language scans together on pull requests, pushes to main, weekly runs and manual runs. The integrated gate uses the resulting `Analyze (rust)` check from the same revision.

Across 15 sampled pull requests on the standard runners, full Rust analysis finished last on 12. The 14 full scans took 10m28s to 19m38s. The measurements separate extraction, queries and GitHub’s acknowledgement. [Job timings and scope](../evidence/ci-performance/2026-12-02-pr-critical-path.md)

### Maintainability checkpoint boundary

The meeting checkpoint uses a licensed public fixture to exercise Tiron, anonymous-speaker History, cancellation and teardown. Its 18 checks bind one revision, manifest and attempt. Model quality, capacity and locale promotion need their own evidence. The runbook and merged repair retain the procedures and outcome. [Meeting checkpoint](../runbooks/meeting-transcription-maintainability-checkpoint.md) · [PR #143](https://github.com/ZoOtMcNoOt/yap/pull/143)

Checkpoint B and Phase 6 each have a separate manifest and receipt. [Checkpoint B](../runbooks/integrated-product-checkpoint-gate.md)

### Local speech and installed capture

Run the prepared-audio and installed-device checks on the same candidate. The native harness uses ten-millisecond frames, counts accepted, dropped and decoded samples, and measures queue depth, scheduling delay and drain time. Its accelerated run measures model load, throughput, memory and ASR interference. The source-paced run measures whether the worker keeps up with capture. It records whether text appeared and keeps transcript content private. [Language-routing qualification](../runbooks/target-client-language-routing-qualification.md)

Use the nine-case `short-boundaries` profile for the bounded duration check. Blank output is allowed on the 250, 500 and 750 ms cases. Speech-bearing cases from one to 30 seconds require text. The 15-case `complete-local-duration-ladders` profile, a physical-device soak and matched battery and thermal measurements are required for default-on or release qualification. The runbook specifies the builder, mono PCM16/16-kHz sources, private cache and hashes. [Duration profiles](../adr/0024-global-language-routing.md)

The Windows device check runs the release client with a fresh profile and a default microphone for 30 seconds. The native receipt identifies the host, model and licensed stimulus. Rendering and capture have their own checks because some hosts isolate the output from the microphone. Recognition accuracy needs natural reference recordings. [Installed-device procedure](../runbooks/target-client-language-routing-qualification.md)

### Resident speech providers and evaluation data

| Evidence | Acceptance boundary |
| --- | --- |
| Provider lifecycle on GB10 | Use the frozen runtime plan and image locks. Run Cohere vLLM and Nemotron NeMo separately on an internal network. Check typed model readiness, exact durations, request and owner isolation, cancellation, recovery and teardown. Compare listener, firewall and service state before and after. [Provider setup](../runbooks/yap-server-node-setup.md) |
| Capacity and resources | Bind the exact revision, model, suite, audio and serving lock before and after each run. Exercise the planned concurrency waves, exact maximum batch and c8/1,600 resource profiles. The observation window is at least 125 seconds. Record provider CPU/RSS separately from end-to-end latency. Whole-host capacity still requires deployment evidence. [Serving contract](../adr/0025-provider-specific-asr-serving.md) · [Runtime matrix](../../server/asr-evaluation-plan.json) |
| Provider-specific behavior | For vLLM, trace separate multipart requests and check that cancellation leaves sibling requests intact. For NeMo, check fixed and automatic locale, word or segment timing, identity and streaming state at c1 and c8. Automatic segmentation can change the transcript. Record text differences for quality review. Retired Triton runs remain historical evidence. [Evaluation matrix](../research/2026-07-17-asr-evaluation-corpus-and-runtime-matrix.md) |
| Independent accuracy | Qualify a model revision only on natural, rights-reviewed audio with independently established exposure and a blind, adjudicated human reference. The private registry pins the candidate set, case identities, reviews, scoring policy and inference result. The scorer rechecks audio and derives duration from decoded samples. Public benchmarks with unknown exposure and generated duration controls remain regression fixtures. Only aggregate results leave the private cache. [Promotion rules](../research/2026-07-17-asr-evaluation-corpus-and-runtime-matrix.md#metrics-and-fail-closed-promotion-rules) |

The [NeMo scheduler tests](../../server/tests/model_pools/test_nemo_stream_scheduler.py)
check a batch before any stream receives text. Each output must have a distinct
integer ID from the dispatched set. Once the counts match, this subset is the
whole set, so each dispatched stream has exactly one result. An independent
test enumerates all 341 sequences of length zero through four over three
expected IDs and one foreign ID. Only the six permutations pass.

A malformed input frame ends its own stream. A malformed shared result stops
the scheduler until restart. The scheduler removes a stream from the active
set before release, so recovery cannot release it again. Tests interrupt both
framing and release. Queue time runs from admission to the first batch dispatch.
These fixture checks cover finalized recording jobs. Live audio delivery and
GPU throughput require separate runs.

The original test strategy retains the exact acceptance cells, failure conditions, scoring locks and historical evidence boundaries. [Qualification details](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/specs/testing-strategy.md#maintainability-checkpoint-boundary)

### Windows installer safety boundary

Yap uses Tauri's stock NSIS template without installer hooks. The application and Tauri agree on the
same canonical data namespace: Tauri `app_data_dir()` for `com.mcnatg1.yap`, which is
`%APPDATA%\com.mcnatg1.yap` on Windows. Local development may build the bundle and run static
release contracts, but must not execute the production installer lifecycle on an everyday profile.

The lifecycle smoke runs only on a fresh GitHub-hosted Windows runner or in an explicitly disposable
Windows VM (`YAP_DISPOSABLE_WINDOWS=1`). It fails if production install, registry, or app-data state
already exists; verifies the installer hash when supplied; uses bounded process handles for install,
app launch, and uninstall; proves the app writes its log under the canonical Tauri directory; and
uses stock silent uninstall. It also hashes the installed notice and provenance resources against
the reviewed repository inputs. Stock silent uninstall preserves app data and the product
install-location registry record; disposal of the Windows environment clears that residual state.
The workflow makes no automated delete-data claim and performs no script-owned recursive cleanup.

The application performs the one-time storage transition before opening any runtime state. A
cross-process file lock serializes starts; a second launch times out after ten seconds and uses the
native startup-error path rather than waiting forever. Yap recursively validates only recognized runtime entries
from the former `%LOCALAPPDATA%\Yap` tree, rejects links/reparse points and dangling destinations,
copies into staging on the canonical volume, flushes and hash-verifies the full trees, publishes and
re-verifies every destination, and only then retires legacy sources. On restart, transaction-owned
staging and retirement residue is reconciled under the lock; a duplicate is removed only after a
byte-identical source or canonical copy is verified, an only copy is preserved, and cleanup failures
are surfaced. Installer files stay in place,
and redirected profiles with Local and Roaming AppData on different volumes are supported. A conflict
or failure stops startup with a native error and a uniquely created temporary diagnostic rather than
overwriting or silently abandoning either copy.

The supported release workflow stages a verified GitHub draft from an immutable commit on `main`.
The live `production-release` environment currently has branch-policy protection but no required-
reviewer rule. The workflow therefore never publishes the draft itself. Final publication is an
explicit GitHub UI action after reviewing the draft assets and `release-metadata.json`.

### Overlay and motion contract

The live overlay has two test owners:

| Owner | Covers | Must catch |
|-------|--------|------------|
| Playwright preview mode | DOM layout, visible island dimensions, hover/recording/processing/success states, reduced-motion behavior | One-frame layout jumps, hit-area shrink, overlap, text overflow |
| WebdriverIO desktop smoke | Real Tauri overlay window properties and tray/app-window behavior | Taskbar/Alt-Tab exposure, focusability, native frame size drift |

For overlay changes, settled screenshots are not enough. Add a short `requestAnimationFrame` sampler around hover/state churn and fail on unexpected rect drift. During native resize, the top hover target must remain reachable through the collapse grace period while window bounds continue to match the visible island.

---

## 2. Fixtures

Current generated fixtures:

| Path | Purpose | Expectation |
|------|---------|-------------|
| `desktop/tests/fixtures/audio-fixture.ts` | Deterministic 16 kHz mono WAV generator for UI/contract tests | Stable bytes; not treated as speech quality evidence |

The active server fixture is
`server/tests/fixtures/asr/2086-149220-0033.wav`; its source, CC BY 4.0 license,
SHA-256, and golden transcript are locked in `server/model-pools.lock.json`.

Tiny hosted-CI desktop and meeting smoke fixtures may be stored under
`desktop/tests/fixtures/` when their license and provenance permit
redistribution:

| File | Purpose | Expectation |
|------|---------|-------------|
| `en-60s.wav` | English batch + live | WER ≤ target vs `en-60s.golden.txt` |
| `multi-fr-30s.wav` | `-l fr` batch | Non-empty French; LID detects `fr` |
| `silence-5s.wav` | VAD/no-speech | No phrases finalized |
| `corrupt.m4a` | decode failure | `AUDIO_DECODE` error |
| `meeting-one-speaker.wav` + RTTM | Baseline attribution | One stable anonymous cluster; no false name |
| `meeting-two-speaker.wav` + RTTM | Turn-taking diarization | DER/JER and speaker-count gates |
| `meeting-short-turns.wav` + RTTM | Sub-1.6 s evidence | Short turns preserved; weak evidence may remain unknown |
| `meeting-overlap.wav` + RTTM | Concurrent speakers | Overlap scored explicitly; challenger promotion gate |
| `meeting-echo-two-track/` | Future mic/system leakage | No duplicate speaker inflation; track drift and gaps represented |

Only tiny redistributable public golden transcripts live beside fixtures. The
comprehensive corpus, Yap-adjudicated references, hypotheses, and raw
per-utterance results live in the private external evaluation cache and are
addressed by hashes in the committed manifest. Comparison is **WER-tolerant**,
never byte-equal (quantized models drift), but sentinel order, job identity,
language tags, and fail-closed result structure remain exact.

Hosted desktop CI runs the pinned recognizer on licensed speech and checks the
transcript against its reference in `verification/test-desktop-dictation.py`.
The same check runs the [idle worker regression](../evidence/offline-dictation/reusing-live-recognizer.md#isolating-the-model-load)
with the staged model. It verifies that a saved preview yields to live capture
and leaves no words behind in the next silent session.

---

## 3. Accuracy scoring and spot-checks

- The GB10 gate's `yap_server.evaluation.word_error_rate.word_error_rate` and desktop Rust
  parity helper remain dependency-free, single-fixture smoke diagnostics. They
  cannot produce multilingual promotion claims.
- Route promotion uses the separately pinned `evaluation` extra and
  `yap_server.evaluation.transcript_scoring`. It reports raw and normalized word
  plus extended-grapheme edit counts, boundary-position punctuation metrics,
  and optional hash-pinned critical-token retention, order, and exact-surface
  metrics without transcript or policy text. It selects grapheme error for the
  admitted whitespace-free/CJK
  profiles, records exact Unicode/package/scorer/profile revisions, and fails
  closed on empty primary references, policy/hash mismatch, silence-policy
  misuse, mixed or partial critical-policy aggregation, or bounded-input/
  alignment limits. Long recordings are scored in immutable
  source-time segments and aggregate edit counts, not one unbounded alignment.
- Normalized critical-token occurrence and ordered-sequence metrics catch
  missing, excess, substituted, and reordered policy phrases. A separate
  case/punctuation-sensitive surface metric catches acronym, number, and unit
  form drift that normalized WER intentionally ignores. Neither establishes
  general clinical number/unit semantic equivalence; that remains a separate
  executable fixture and review gate.
- Early single-fixture gates (not broad quality certification):

| Path | WER gate |
|------|----------|
| Server Cohere batch (en) | ≤ 0.12 |
| Nemotron INT8 live (en, finals) | ≤ 0.18 |

- A regression beyond the threshold fails that backend's applicable gate. The
  private GB10 check is a phase gate, not a portable hosted-CI inference job.
  Any production promotion additionally requires the frozen per-locale,
  per-domain, acoustic, duration, and critical-token slices activated by that
  capability. Phase 8 owns meeting and overlap promotion. The Phase 6 resident
  candidates do not gain production status from their bounded regression and
  lifecycle gate. A better macro WER cannot offset a failed required slice,
  hallucination-on-silence, cross-request leak, or long-form integrity failure.

### Diarization and identity gates

Starting targets from the source-aware design:

| Metric | Gate |
|--------|------|
| No-collar DER with overlap scored | ≤ 0.20 |
| Speaker-count mean absolute error | ≤ 0.5 |
| Named identity precision | ≥ 0.995 |
| Open-set false-name rate | ≤ 0.001 |
| Local anonymous diarization RSS increase | < 150 MB |
| Client p95 CPU increase on reference hardware | < 5 percentage points |
| Local-ASR latency regression while evidence is active | < 10% |
| Supported-load audio callback drops | 0 |

Named-identity gates remain inactive until the purpose-authorized server identity phase exists. Anonymous clustering must never manufacture a name to improve a metric.

The future approved diarization suite is rooted at
`desktop/tests/fixtures/diarization/manifest.json` and binds
license/provenance records, SHA-256 hashes, redistributable smoke audio,
transcripts, and RTTM annotations for the meeting cases above. It does not
exist yet. Comprehensive or private meeting media and references remain in the
external private cache and are addressed only by public-safe hashes. No
baseline can be accepted while any required fixture, private registry, or
license record is missing. The initial client reference profile is Windows 11
x64, CPU-only, 4 physical cores/8 threads in the Intel Core i5-1135G7
performance class, 16 GB RAM, normal process priority, and the OS balanced
power plan. Every benchmark result records exact CPU, RAM, OS build,
runtime/model revisions, and power mode.

The Phase 8 server meeting gate adds a frozen **messy-meeting acceptance
suite**. AMI, ICSI, and open NOTSOFAR-1 subsets are exposure-known public
comparators for Tiron; they cannot independently promote it. A separate sealed,
license-clear, Yap-adjudicated holdout supplies independent evidence. Before
model output is revealed, its manifest freezes sources, hashes, defects,
reviewer/adjudication receipts, transformations, scorer versions, slice
thresholds, and normalization/collar/permutation policies.

Required server metrics include cpWER, time-constrained or speaker-attributed
WER, overlap-region word deletion/recall, DER/JER where compatible,
speaker-count error, timestamp error, and speaker merge/split/fragmentation.
Required runtime metrics include cold/warm latency, RTF, VRAM/RAM,
c1/c2/c4/c8 admission and p50/p95/p99, cancellation and cross-request
isolation, restart/teardown, and duration-dependent memory plus speaker-linking
stability. The suite covers more-than-15-attendee sessions with a small active
subset separately from Tiron's one-to-eight window-local slots and released
eight-identity global cap. It distinguishes attendee count from 9/16/32
distinct talkers across epochs and includes an explicit more-than-eight-talker
window pressure case.

The supported-load callback test runs 48 kHz stereo capture converted to the required prepared format while local ASR, recording, and anonymous speaker evidence are active. It includes deterministic queue saturation and a four-hour accelerated timeline. Hardware-specific performance gates run on the pinned reference host; portable CI still runs deterministic contract, fixture-shape, and loss-accounting tests.

---

## 4. CI matrix (pinned native runtimes)

Use the pinned Nemotron/sherpa recognizer for local dictation. Team correction and agent workflows use the configured authenticated server. The installed desktop checks run on these targets. [Installer results](https://github.com/ZoOtMcNoOt/yap/actions/runs/46258188905)

| Target | Exercised in the installed client | Still needs target evidence |
| --- | --- | --- |
| Windows x64 | Reinstall, reopen offline History, copy and export saved transcripts | Fresh capture with a working audio input, cold stop and restart |
| macOS on Apple silicon | Reinstall, offline History, native export, fresh loopback dictation and restart | Reliable capture and recognition across timings, speakers and physical devices |
| Debian x64 | Reinstall, offline History, native export, fresh loopback dictation and restart | Physical audio devices and qualification on other advertised Linux configurations |

Intel Mac support remains conditional. The Apple silicon run covers its named architecture.

- Nemotron versions are pinned in the executing native/runtime lock owners. A
  future local LLM product would require its own new lock and gate.
- Smoke = run `nemotron_profile` against one fixture, assert non-empty output + real-time factor under gate. Catches breaking changes on upgrade ([ADR 0019](../adr/0019-local-streaming-model-selection.md)).

---

## 5. Per-phase test focus

| Phase | Critical tests |
|-------|----------------|
| 1–2 Desktop/fallback | Nemotron profiler, live state transitions, local fallback disabled, queue blocks larger files without server |
| 3 Contract | OpenAPI/schema validation, loopback health bounds, connector failure/retry, durable client ledger restart |
| 4 Server node | Router fairness/backpressure, immutable runtime/model/fixture locks, isolated non-root container, ARM64/CUDA attestation, WER, atomic evidence, no persistent listener |
| 5 Remote STT | Resumable upload identity, queue drain, job state/cancel/retry, capability truth, result ingestion, tunnel-loss recovery |
| 6 Preprocessing | versioned provider/language/timing catalog; primary/per-job choice; mixed-session rejection; track-aware content IDs; exact gaps; bounded windows; advisory VAD/source preservation; verify-only AmberNet five-region strict-agreement/manual gate including exact long-tail selection; fixed/dynamic routing; durable stage restart/cancel/retry; fail-closed aligned words; model/license locks; AMD64/ARM64 frontend parity plus checked-head GB10 resource/accuracy/teardown evidence |
| 7 Identity/access | Yap API token audience, `(tid, oid)` isolation, consent and withdrawal, profile-version compatibility |
| 8 Meeting evidence | local one/two/overlap/short/noisy anonymous evidence; pinned Tiron historical eight-window/eight-global reproduction; one integrated source-time epoch route; messy-meeting public comparators plus independent holdout; 1–8 and over-capacity window pressure; >15-attendee/small-active-subset and 9/16/32-talker cross-epoch cases; stable result revisions; bounded clusters; no local names or persistent embeddings |
| 9 Knowledge/agents | Google OKF conformance, permission-safe projection, exact cited answers and governed tools, RAG confidence floor |
| 10 Enterprise/release | authenticated multi-owner fairness/no-starvation; bounded overload/backpressure; cancellation and timeout isolation; restart recovery; fixed worker/memory ceilings; source-bound roster-workflow qualification; sustained mixed live/batch p50/p95 latency, throughput, and queue-age evidence on GB10; approved network/policy evidence; deployment rollback; publication governance; repo-boundary checks |

---

## 6. Client state machine tests

- Rust transition-table tests cover runtime invariants: live vs batch exclusion, large-recording block when server is offline, fallback setup races, and finish/error transitions.
- Frontend projection tests cover setup/server labels, blocked jobs, retry rows, and history-to-job conversion.
- Future contract tests cover server health/auth, batch upload/job status, live WSS tokens, and fallback events.
- Event-order tests must use job IDs before server upload work ships.

## 7. Source-aware meeting tests

- `SessionMode`, trigger gesture, physical `CaptureSource`, local speaker slot, session speaker, and durable identity are independently serialized and validated.
- Recording remains correct when ASR, speaker evidence, or transport is absent, backpressured, or crashed.
- Long meeting recording uses bounded memory; an interrupted write is recoverable and cannot appear complete.
- Cross-session and cross-track frames fail closed instead of being relabeled.
- Lost callback intervals produce explicit gaps and a partial/degraded result.
- A saturated callback handoff reports the exact loss through the reserved accumulator.
- A callback update racing an accumulator drain appears in the next loss generation.
- `Unknown` may pass through a hidden candidate state and become `Speaker N` in a new revision; neither state may become a local name.
- Repeated weak evidence may establish an anonymous cluster but cannot update a profile.
- Speaker-turn and aligned-word intervals are end-exclusive, monotonic, bounded by the capture timeline, and preserve overlap.
- Alignment failure leaves timestamped speaker turns intact and omits or marks word timing unavailable.
- The local baseline passes the absolute DER, speaker-count, CPU, RSS, latency, and callback-drop gates before release.
- The server Tiron route consumes the retained canonical source timeline,
  preserves concurrent segments, and cannot publish malformed speaker tokens,
  out-of-bounds timestamps, or a result whose runtime/capture identity differs
  from the admitted job.
- The eight-speaker decode-window cap and released eight-identity historical
  aggregate cap are tested independently from the 32-target/64-ceiling product
  roster. The sole product route invokes exact source-time epochs and qualifies
  its request-scoped speaker reconciler as part of the same frozen candidate.
  Reaching a decode-window or session cap yields an explicit partial/degraded
  region and retained source; it never invokes a second diarization pipeline.
- Public Tiron benchmark corpora remain comparator-only; promotion uses the
  separately frozen independent messy-meeting holdout and fails on any required
  overlap, locale, capacity, isolation, or lifecycle slice.
- Server reconciliation appends a revision and cannot silently overwrite a user correction.
- Contact import and transcript renaming create no biometric enrollment.
- Unenrolled, withdrawn, expired, cross-tenant, and incompatible-model profiles cannot match; enrollment, matching, and adaptation grants are checked separately, and matching-grant withdrawal denies naming without requiring profile deletion.
- Same replay key/same hash is idempotent; same key/different hash conflicts; different keys/same hash remain distinct.
- Fault injection around every recording commit step cannot produce a false-complete session.
- Withdrawal during in-flight matching prevents publication, and backup restore honors deletion tombstones.
- Replayed server results apply an authorized profile adaptation at most once; conflicting evidence fails closed.
- Transient embeddings are absent from logs, sidecars, temporary artifacts, and SQLite after normal and crashed runs.
- Four-hour and 64-speaker synthetic tests prove bounded memory and assignment state.

---

## 8. Non-goals

- No cloud test infra (local-first; fixtures are committed/small).
- No unbounded generic enterprise load laboratory in v1. Phase 10 still requires a bounded, reproducible multi-owner mixed-load test that proves the promoted service limits and SLO evidence above.
- No telemetry — debugging uses Tauri app-data logs (`%APPDATA%/com.mcnatg1.yap/logs/` on Windows).

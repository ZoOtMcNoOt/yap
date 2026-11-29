# Complete Yap: project hill-climbing goal

**Status:** Active. **Owner:** Grant McNatt. **Started:** 2026-10-02.

## Goal

**Build Yap into a complete, maintainable private transcription and governed-knowledge product by repeatedly finishing the highest-impact end-to-end outcome across the entire approved roadmap. Complete and verify every task possible without model hardware, then qualify the remaining behavior on its actual models, Windows clients, and enterprise environment.**

This is the single execution queue for the entire project. The [roadmap](../../roadmap/ROADMAP.md) retains the feature inventory and all 31 entries, OQ-01–OQ-31 (including OQ-31’s closed Tiron baseline disposition); [Product](../../../PRODUCT.md), [Design](../../../DESIGN.md), the [Voice OS architecture](../../VOICE-OS-ARCHITECTURE.md), accepted ADRs, and contracts retain the requirements. Conditional proposals require their stated evidence before implementation. Nothing is retired by archiving a document or completing a milestone.

The [completed UI milestone](../completed/2026-10-02-hardware-free-product-completion.md) is a starting point. Its 30/30 acceptance areas describe supported UI journeys under fixtures, not completion of every feature or production qualification.

## What to work on now

| Outcome | What works | What still needs evidence |
| --- | --- | --- |
| Offline dictation | Installed Debian and Apple silicon clients captured a fresh dictation and reopened it offline. Windows reopened a saved transcript after reinstall. | Run fresh capture, cold stop and restart on installed Windows with an available audio input. Measure accuracy and latency on representative recordings and physical devices. [Desktop checks](https://github.com/ZoOtMcNoOt/yap/pull/249) |
| Find a saved recording | Home lists locally saved recordings and can search transcript text. | Make recordings identifiable when their transcript is empty and keep keyboard focus while clearing a search. Verify in the shared UI and on installed desktops. |
| Governed knowledge | Curators can stage reviewed sources and rebuild approved generations. | Trace a human-reviewed proposal through source admission and publication. Repeat under the deployment's identity provider and permissions. [Source-review work](#connections-remaining-governed-source-review-outcome) |
| Integrate security updates | Reviewed local fixes cover the core locks. The model overlay audit identifies five outstanding NeMo advisories. | Publish the regenerated notices, pass hosted checks on the exact reviewed commit, and resolve and test the remaining model pins on the ARM64 CUDA image. [Core dependencies](https://github.com/ZoOtMcNoOt/yap/pull/244) · [Model dependencies](https://github.com/ZoOtMcNoOt/yap/pull/250) |

The [full workstream queue](#execution-queue) and [31 roadmap decisions](../../roadmap/ROADMAP.md) retain the remaining goals. A successful browser or package check applies only to the workflow and target it exercised.

## Hill-climbing rule

1. Inspect the executable path and a real user or operator journey. Record a concrete gap, its authority boundary, and observable acceptance conditions before changing code.
2. Select the smallest complete increment that removes the highest-impact blocker. Order by data integrity and authority, blocked core workflows, missing capabilities, recovery, usability, then measured maintenance cost. Respect dependencies; avoid a project-wide rewrite.
3. Implement the interface, native/service ownership, persistence and recovery needed for that outcome. Use deterministic providers to exercise orchestration without pretending to qualify inference.
4. Verify behavior at the appropriate layers, inspect relevant UI states, and review the diff. Keep raw transcripts, source identities, accepted revisions, credentials, provenance and user data intact.
5. Record the before/after outcome and evidence in the [execution history](../../archive/implementation-evidence/2026-10-02-project-hill-climb-history.md). Keep remaining limitations and the next increment here. Update current status and the roadmap when capability claims change. Continue with the next available task.

Use pnpm 11.7.0, Rust and locked Python dependencies through the [cloud environment](../../runbooks/cloud-development.md). Reuse existing dependencies and owners. Simplify code and documentation as part of each working increment; do not measure progress by deletions or test counts. Use [Mobbin screens, flows and website sections](../../evidence/ui-completion/2026-10-02-design-references.md) for relevant interaction decisions, inspect the references, and retain canonical links.

## Progress and completion

Track each acceptance outcome as **not implemented**, **partial**, **software verified**, or **target qualified**, with its test/evidence link. A partial backend or fixture-only screen does not verify an end-to-end software outcome. Model accuracy, physical Windows behavior and enterprise operation cannot receive qualification credit from fixtures.

For each increment record:

- **Coverage:** newly verified acceptance outcomes / defined outcomes for that increment. Preserve the denominator; newly found requirements expand it rather than disappear.
- **Open work:** unresolved software gaps and separately named external dependencies. A blocked model test must not hide available software work.
- **Regression gate:** zero known failures introduced in applicable durability, authorization, recovery, accessibility and build checks. Prior results remain dated baselines until rerun.
- **Maintenance:** concrete duplication or obsolete paths removed while preserving behavior; no arbitrary line-count target.

There is no defensible project-wide completion percentage yet. The initial cross-project audit must define the remaining acceptance outcomes before reporting one. [Current status](../../CURRENT-STATUS.md) records the verified development baseline; the [UI acceptance record](../../evidence/ui-completion/2026-10-02-acceptance.md) records the existing 30-area subset.

**Software readiness** requires every approved hardware-independent outcome implemented and verified, no unexplained dead ends or available software blockers, reproducible builds/checks, accurate concise documentation, and executable qualification procedures for each external dependency. It is an intermediate checkpoint.

**Full project completion** additionally requires actual model/provider/locale/speaker evidence, Windows capture/delivery/identity/installation qualification, enterprise policy and deployment inputs, representative capacity and operations evidence, and the repository's reviewed-head release gates. Conditional directions must have an explicit evidence-based disposition. Do not stop the project goal merely because one workspace, milestone, or feature is complete. If every available software task is exhausted, record the exact missing inputs and wait for qualification without declaring the entire project complete.

## Execution queue

### Authorized repository maintenance (2026-10-05; local verification complete)

The whole-repository audit found duplicated connector authority guards and
Analyst/Coordinator request presentation lifecycle, four unused/generated tracked
files, and current documents that overstate the closure of the decision register.
Grant authorized this bounded cleanup while the full project goal remains active.
Acceptance outcomes:

1. Consolidate repeated native connector lease guards within their existing owner,
   preserving typed capabilities, origin/generation binding, feature-specific
   errors and the lock held through atomic commit.
2. Share only the duplicated Analyst/Coordinator request lifecycle, retaining
   feature-specific validation, result types and user guidance; owner changes,
   delayed submission, cancellation, stale polling and offline drafts remain safe.
3. Remove the verified unreferenced field/progress components, elapsed-seconds
   hook and generated TypeScript build metadata; ignore regenerated metadata.
   Preserve packaging assets, user data, licenses, provenance and historical evidence.
4. Reconcile current roadmap/status/architecture claims with executable delivery
   and all 31 decision-register entries; label historical reproduction tools and
   index retained research without treating historical receipts as current gates.
5. Pass applicable build, behavior, documentation and clean-checkout contracts on
   the final committed head, obtain independent review, and integrate only after
   all six required hosted checks pass on that unchanged reviewed head.

Full corrected native (1,409 units + 27 integrations), Clippy, frontend/build,
260 browser cases/one Windows-only exclusion, real PostgreSQL rebuilding and both
clean-checkout contract sets pass at their documented source heads. The recorded
maintenance checkpoint is six-job green at `5438a899`, followed by GitHub HTTP405
merge rejection while the branch had two merge bases. Explicit main merge
`babdc2ff` is tree-identical and resolves ancestry; at that checkpoint final
metadata review and all six renewed exact-head jobs were required. This receipt
does not certify a maintenance merge; [PR #212](https://github.com/ZoOtMcNoOt/yap/pull/212)
is the live integration record.

The [maintenance evidence](../../evidence/repository-maintenance/2026-10-05/verification.md)
retains this increment’s scope and verification. It does not replace remaining
product work or grant target qualification.

The rows below cover the full roadmap. Their order is the initial priority; revise it when an audit exposes a higher-impact blocker. Each row needs bounded acceptance outcomes as its implementation begins.

| Workstream | Baseline and next complete outcome | Qualification boundary |
| --- | --- | --- |
| Transcript review and dedicated export | Original and latest accepted-revision UTF-8 exports are software verified alongside reading/search/copy/open/reveal and offline accepted-correction recovery. Preserve the [original](../../evidence/transcript-export/2026-10-02-verification.md) and [accepted export](../../evidence/accepted-correction-export/2026-10-03/verification.md) contracts. Earlier revision selection is software verified and merged through PR #205. Timed/speaker JSON is software verified and merged through PR #210; subtitle conversion, corrected-text alignment and explicit damaged-history repair remain separate outcomes. | Native dialog/platform filesystem behavior needs target checks; export correctness is model independent. |
| Terminology and personalization | Personal and explicitly configured shared CRUD connect trusted scope/connection authority, the canonical ledger, frozen snapshots and Settings controls; [shared evidence](../../evidence/shared-terminology/2026-10-03-verification.md) covers nine outcomes. ADR 0028’s four deterministic projection contracts are delivered; continue directory administration and supported provider/workflow integration using [ADR 0028](../../adr/0028-model-independent-terminology-authority.md). | Directory/admin policy and provider-specific effectiveness need IT and models. |
| Imported recordings and more formats | WAV/MP3/FLAC/Ogg Vorbis/FLAC and single-track AAC-LC M4A/MP4 normalization, durable jobs, cancellation/retry and native result access exist. Audit full source-to-result recovery; add remaining approved WebM and broader Ogg codecs incrementally with decoder/license, resource and malformed-input checks. | Actual ASR quality, speaker/alignment quality and advertised maximum duration require representative inference. |
| Local dictation, setup and model lifecycle | Supported setup/recovery UI is verified under fixtures. Audit capture/session/restart, explicit install/import, corruption, atomic replacement, rollback and offline behavior; close portable gaps and prepare target checks. | Physical microphones, hotkeys, cross-app delivery, tray hit testing and Windows model guards require Windows. |
| Languages and meeting evidence | Fixed locale and explicit Preview routes exist. Verify unknown/abstention, switching reconciliation, immutable finalized text, source-time alignment, anonymous speaker review and independent language/speaker/overlap composition (OQ-30). Implement authorized naming/enrollment/profile lifecycle without inferred contact identity. | Locale/switch/overlap/roster promotion, recording length, battery/thermal and sustained performance require actual targets. |
| Supervised services and batch ASR | Rust supervision and bounded admission exist. Finish missing supervised ASR integration; verify health/readiness, source/result ownership, fair scheduling, cancellation, crash/restart and model-unavailable failures with deterministic providers. | Full simultaneous model residency, mixed-owner throughput, latency/memory budgets and SLOs need representative nodes. |
| Server live dictation and secure edge | Authenticated private admission exists; end-to-end live ASR and external serving remain incomplete. Connect native client, authenticated transport and supervised provider; test stream ordering/gaps/backpressure, cancellation, teardown and same-origin WSS/TLS. | Real live quality/performance and enterprise TLS/networking require targets. OQ-29 separates developer-owned contracts/rehearsals from IT controls. HTTP/3 requires parity and measured benefit before adoption. |
| Scribe and governed knowledge | All eight bounded role cores and authenticated product surfaces are merged through PR #183; supported UI journeys are fixture verified. Reviewed-source publication/preparation, retained rollback and embedding generation are integrated through PRs #205–#207; desktop rebuilding is software verified and merged through PR #208. Audit remaining real service persistence and permission-safe integration, raw-preserving corrections, citations, proposal acceptance/publication, revocation and multi-principal isolation; close software gaps across every role. | Production corpus, real reasoning models, model-benefit evidence and organizational publication governance require actual inputs. |
| Organization identity | Native token authority and owner isolation exist. Verify explicit sign-in/out, capability denial, session expiry, revocation and offline local independence; prepare actual provider/cache/policy checks. Never add Yap credentials or caller-selected identity. | WAM/Entra, tenant registration, audience and conditional-access policy require Windows and IT. |
| UI, accessibility and documentation | Preserve the 30-area baseline; apply the same usability/recovery checks to every added feature. Keep one queue, readable product/setup guidance and source-linked decisions. Preserve historical goals/features and third-party attribution. | Physical focus/input/hit testing remains target-platform work. |
| Release and operations | Audit bounded diagnostics, correlation, retention/deletion and user controls (OQ-28), observability, redaction, dependency/provenance, SBOM, packaging, backup/deletion, disaster recovery, deployment and rollback paths. Implement missing software and run disposable rehearsals; perform focused correctness/security review. The [complete skip-free PostgreSQL gate](../../evidence/governed-postgres-ci/2026-10-03/verification.md) is software verified and required in hosted Linux CI. | Production retention, monitoring/SLO approval, target installer and deployment/drills need accountable environments. |
| Repository and storage boundaries | Preserve [ADR 0018](../../adr/0018-three-repo-topology.md) and [ADR 0022](../../adr/0022-google-okf-permission-safe-projections.md). Make deployment/access boundaries work before splitting repositories. Add Redis/object storage/Neo4j only for a measured gap. | Organization access and hosting decisions need their owners; diagrams alone do not justify dependencies. |

## Software-verified increments

The linked records retain each increment's acceptance conditions, before/after behavior, checks and limitations. Coverage applies to that increment only; the workstreams above remain open until all their outcomes are verified and qualified.

| Increment | Coverage | Outcome and evidence |
| --- | --- | --- |
| Original transcript export | 6/6 | Explicit new-file UTF-8 export, retained originals, recovery and focus; [evidence](../../evidence/transcript-export/2026-10-02-verification.md). Corrected/timed/speaker exports and Windows picker qualification remain separate. |
| Personal terminology | 9/9 | Authenticated CRUD, native/UI authority, conflict/replay/recovery and immutable snapshots; [evidence](../../evidence/personal-terminology/2026-10-02-verification.md). Broader administration/projections and provider effectiveness remain open. |
| Damaged imported audio | 4/4 | Fatal packet errors, temporary cleanup, source retention and exact-job isolation; [evidence](../../evidence/imported-audio-integrity/2026-10-02-verification.md#acceptance). Detection of every corrupt raw stream is not claimed. |
| FLAC import | 5/5 | Catalog/picker/UI, canonical duration/content/provenance, integrity/recovery and dependency notices; [evidence](../../evidence/flac-import/2026-10-02-verification.md). Remaining formats and actual inference/Windows playback stay open. |
| Model import source | 4/4 | Bounded regular handle, retained admitted source, hash/atomic publication and cancellation; [evidence](../../evidence/model-lifecycle/2026-10-02-verification.md#offline-import-44-software-outcomes). No weights or loading qualification. |
| Installed model readiness | 5/5 | Linked artifacts cannot become Ready; bounded verification and cancellation preserve markers/data; [evidence](../../evidence/model-lifecycle/2026-10-02-verification.md#installed-artifacts-and-readiness-55-software-outcomes). Actual loading remains unqualified. |
| MP3 source duration | 5/5 | Declared trim/ending reconciled, invalid bounds refused, raw-stream limitation corrected; [evidence](../../evidence/imported-audio-integrity/2026-10-02-verification.md#mp3-source-content-duration). No ASR/alignment qualification. |
| Decoded plaintext ownership | 5/5 | Exclusive private reservation, retained preparation handle, scoped cleanup and crash recovery; [evidence](../../evidence/imported-audio-integrity/2026-10-02-verification.md#decoded-plaintext-ownership). Windows sharing/deletion remains target work. |
| Bounded resampling | 5/5 | Early duration checks, bounded cancellable chunks and complete final interpolation interval; [evidence](../../evidence/imported-audio-integrity/2026-10-02-verification.md#bounded-resampling-and-final-content-interval). Expanded from four after discovering the final-interval gap; no whole-decoder memory qualification. |
| Compressed-source admission | 4/4 | Selected handle/fingerprint retained through both native preparation paths, mutation refusal and nonblocking regular admission; [evidence](../../evidence/imported-audio-integrity/2026-10-02-verification.md#compressed-source-admission-ownership). Same-account adversarial and Windows qualifications remain explicit. |
| Ogg Vorbis import | 5/5 | Exact licensed decoder upgrade, native/recording UI, declared duration/content/provenance and safe refusal/recovery; [evidence](../../evidence/ogg-import/2026-10-02-verification.md). Opus, multiple/chained streams and actual ASR/Windows playback remain outside verified support. |
| Shared terminology | 9/9 | Trusted scope policy, bounded CRUD/discovery, native connection revision binding, read-only controls and frozen snapshots; [evidence](../../evidence/shared-terminology/2026-10-03-verification.md). Automatic directory integration, additional projections and model/Windows effectiveness remain open. |
| Shared design and motion | 7/7 | Original vector/icon family, coherent tokens, responsive Knowledge tasks, contrast/preference controls and bounded motion; [screen review/evidence](../../evidence/design-refresh/2026-10-03/review.md). Full UI completion, latest native Wispr comparison and Windows compositor qualification remain open. |
| Knowledge connections | 6/7 | Model-free permission-filtered browsing, source-cited incoming/outgoing links, native lease/cancellation, accessible graph/list and recovery; [evidence](../../evidence/knowledge-connections/2026-10-03/verification.md). Curator connection proposals are separately verified below; The human source-review handoff, uncovered recovery/discovery gaps and target qualification remain open; PRs #205–#208 deliver bounded publication/rebuilding. |
| Connection-owned Knowledge | 5/5 | Shared native authority revision, owner-bound submission/rendering, same-owner offline/task drafts and contained delayed cancellation; [acceptance/evidence](../../evidence/connection-owned-knowledge/2026-10-03-verification.md). |
| Curator connection proposals | 6/6 | Exact identified source pair, binary review, atomic noncanonical persistence, native owned-query binding and responsive recovery; [evidence/screens](../../evidence/curator-connections/2026-10-03/verification.md). Actual reasoning and The human source-review handoff, uncovered recovery/discovery gaps and target qualification remain open; PRs #205–#208 deliver bounded publication/rebuilding. |
| Accepted correction recovery | 6/6 | Trusted bounded source/chain reopening, preserved damaged history, source-bound offline reading/copying and responsive saved-versus-suggested review; [evidence/screens](../../evidence/accepted-correction-recovery/2026-10-03/verification.md). Earlier-revision selection is software verified and merged through PR #205; explicit repair remains open. Accepted UTF-8 export is verified below. |
| Saved connection inspection | 6/6 | Owned persisted references, current-generation endpoint permissions, exact citations and contained native/UI reads; [acceptance/screens/checks](../../evidence/connection-proposal-inspection/2026-10-03/verification.md). The human source-review handoff, uncovered recovery/discovery gaps and target qualification remain open; PRs #205–#208 deliver bounded publication/rebuilding. |
| Accepted correction export | 6/6 | Displayed saved-revision preconditions, native source/history revalidation, exact UTF-8 new-file publication and shared original/accepted export ownership; [evidence/screens](../../evidence/accepted-correction-export/2026-10-03/verification.md). Earlier-revision selection is software verified and merged through PR #205; timed/speaker export and Windows picker checks remain open. |
| AAC in M4A/MP4 | 6/6 | Real single-track AAC-LC container timing/content, retained source/durable preparation, bounded refusal/cancellation and responsive Recording/History; [evidence/screens](../../evidence/aac-import/2026-10-03/verification.md). Distribution patent clearance, inference and Windows playback remain open. |
| Owned connection discard | 6/6 | Explicit confirmation, retained provenance, atomic audit, capacity release and uncertain-delivery recovery; [acceptance/screens/integration](../../evidence/connection-proposal-discard/2026-10-03/verification.md). The human source-review handoff, uncovered recovery/discovery gaps and target qualification remain open; PRs #205–#208 deliver bounded publication/rebuilding. |
| Owned connection discovery | 6/6 | Dated owner-only list, strict native receipts, permission-checked selection and confirmed-only cleanup; [acceptance/screens/integration](../../evidence/saved-connection-proposals/2026-10-03/verification.md). The human source-review handoff, uncovered recovery/discovery gaps and target qualification remain open; PRs #205–#208 deliver bounded publication/rebuilding. |
| Complete PostgreSQL CI gate | 5/5 | All 23 modules/117 cases, isolated digest-pinned runtime, self-contained fixtures, shared receipt contract and required hosted execution; [evidence/integration](../../evidence/governed-postgres-ci/2026-10-03/verification.md). Model and production-runtime qualification remain separate. |

## Connections: remaining governed source-review outcome

**Current reconciliation (2026-10-05):** PRs #205–#207 integrated the bounded
reviewed-source preparation/publication, retained rollback and embedding-generation
journey. PR #208 completes desktop inspect/stage/prepare/publish/restore and merged as
`181085af` with the tree tested at reviewed head `5f6e62a2`. The dated outcomes
below retain their original scope; their publication/rebuild limitations do not
mean those later capabilities are absent. Remaining work is the complete human
proposal → authorized canonical source-review handoff, any uncovered recovery
and retained-history discovery gaps, and actual provider/enterprise qualification.
PR #209 subsequently integrates larger-generation preparation; it does not close
those separate source-review or qualification outcomes. Proposals cannot certify Git review.

**Status:** 6/7 software outcomes verified; the complete human source-review handoff remains open, using the publication/rebuild owners delivered through PR #208. Broad read-path checks and the Linux application build pass. Permission-filtered topic browsing and bounded incoming/outgoing neighborhoods now run through a model-free authenticated service, strict native connection leases, and responsive graph/list controls. Twenty focused storage/API/configuration cases, seven native cases and ten browser cases pass. Generic agent/MCP responses now preserve source authority; 65 focused agent/storage/API regression cases pass. [Contract](../../specs/knowledge-connections.md) and [screens/evidence](../../evidence/knowledge-connections/2026-10-03/verification.md) record the limits. Preserve the existing compiler/projection/permission owners and eight agent workflows. Curator now implements the typed proposal journey recorded above. Complete the human proposal-to-reviewed-source handoff and verify its use of the later publication/rebuild owners before closing the remaining outcome.

- [x] Inventory earlier relationship/compiler/agent work and identify what is executable versus proposed; preserve provenance and approval/publication boundaries.
- [x] Provide a bounded current-generation neighborhood of an authorized concept, with typed edges, source citations and explicit authority; filter both endpoints before traversal and counts.
- [x] Expose only authenticated principal/connection-owned reads through the private service and native bridge; revoked, expired and changed generations cannot return stale relationships.
- [x] Offer a readable connections list and optional bounded graph, keyboard selection, focused source details and responsive layout; avoid a force simulation or animation without a concrete use.
- [x] Retain cancellation, retry, empty/unavailable states and local controls; explain why a relationship exists and provide a useful next action.
- [ ] Finish the human proposal-to-reviewed-source handoff with provenance and verify its complete publication/rebuild journey. Curator proposal persistence, inspection, rejection/discard and the later publication/rebuild owners already execute; deterministic providers verify orchestration without claiming model reasoning quality.
- [x] Verify stored relationships and multi-principal isolation with real Postgres, native/API/browser contract checks and model-free providers; qualify actual model/corpus/Windows separately.

The proposal-boundary increment verifies four outcomes through the existing
governed tool and journal: strict bounded endpoints/type/rationale; exact current
evidence at both endpoints; stable owner-scoped replay/discard without graph
mutation; and real storage/MCP checks. All 14 focused cases pass. Existing stored
proposals remain data. The verified Curator increment in the table connects this contract to its product workflow.
Next verify the complete human source-review handoff using the delivered publication
services and merged desktop rebuild. The remaining outcome stays open until that
combined journey passes.

## Completed supporting work

The completed increment descriptions below preserve observations and next actions
recorded at the time. Their former source-preparation/publication/rebuild gaps were
subsequently closed in bounded increments through PRs #205–#208; use the workstream
rows and current integration sections for remaining outcomes.

The table above and linked evidence retain the acceptance conditions for
connection-owned views, Curator proposals and accepted-correction recovery/export.
Their completed checklists are consolidated here; the full feature inventory,
open questions and execution record remain. Earlier correction-history selection
is software verified and merged through PR #205. Timed/speaker exports, explicit
damaged-history repair and target qualification remain open.

Canonical publication still requires a trusted `knowledge.curator` reviewer,
reviewed repository/source-admission provenance and complete relational/vector
projection before activation. Inspection or a proposal reference cannot supply
that approval. Remaining source-review handoff and uncovered rebuild/recovery gaps
remain available software work; PRs #205–#207 already deliver bounded operator
publication/recovery, and PR #208 delivers the merged desktop workflow.

## Integrated milestones

The [original milestone checklists](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/plans/active/2026-10-02-yap-project-hill-climb.md#completed-increment-readable-documentation-and-main-consolidation) retain acceptance criteria, tested revisions and merge receipts for the completed increments through PR #211 and the warmup cleanup fix. The [evidence index](../../evidence/README.md) groups verification by capability. The execution queue above owns outstanding work.

## Execution record

The [dated execution history](../../archive/implementation-evidence/2026-10-02-project-hill-climb-history.md) retains every iteration, evidence link and next action recorded at the time. Those next actions are historical; the current increment above determines what to do now. Append new iteration receipts there and keep this queue current.

Attribute project work to Grant McNatt. Preserve third-party attribution/provenance; do not add AI branding or coauthor trailers.

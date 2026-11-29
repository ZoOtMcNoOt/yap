# Complete Yap: project hill-climbing goal

**Status:** Active. **Owner:** Grant McNatt. **Started:** 2026-10-02.

## Goal

**Build Yap into a complete, maintainable private transcription and governed-knowledge product by repeatedly finishing the highest-impact end-to-end outcome across the entire approved roadmap. Complete and verify every task possible without model hardware, then qualify the remaining behavior on its actual models, Windows, macOS and Linux desktop clients, and enterprise environment.**

This is the single execution queue for the entire project. The [roadmap](../../roadmap/ROADMAP.md) retains the feature inventory and all 31 entries, OQ-01–OQ-31 (including OQ-31’s closed Tiron baseline disposition); [Product](../../../PRODUCT.md), [Design](../../../DESIGN.md), the [Voice OS architecture](../../VOICE-OS-ARCHITECTURE.md), accepted ADRs, and contracts retain the requirements. Conditional proposals require their stated evidence before implementation. Nothing is retired by archiving a document or completing a milestone.

The [completed UI milestone](../completed/2026-10-02-hardware-free-product-completion.md) is a starting point. Its 30/30 acceptance areas describe supported UI journeys under fixtures, not completion of every feature or production qualification.

## What to work on now

| Outcome | What works | What still needs evidence |
| --- | --- | --- |
| Offline dictation | Installed Debian and Apple silicon clients captured a fresh dictation and reopened it offline. Windows reopened a saved transcript after reinstall. | Run fresh capture, cold stop and restart on installed Windows with an available audio input. Measure accuracy and latency on representative recordings and physical devices. [Desktop checks](https://github.com/ZoOtMcNoOt/yap/pull/249) |
| Find a saved recording | Names stay visible with empty previews. Equivalent accented searches match, and retry refreshes the visible preview. Installed Windows, Debian and Apple silicon clients filtered History, cleared the query and reopened the complete saved transcript offline. | Integrate the reviewed change after the required checks pass. [History PR](https://github.com/ZoOtMcNoOt/yap/pull/251) · [Installer checks](https://github.com/ZoOtMcNoOt/yap/actions/runs/46221829727) |
| Governed knowledge | Curators can stage reviewed sources and rebuild approved generations. The [export checksum PR](https://github.com/ZoOtMcNoOt/yap/pull/253) lets the reviewer match the exact exported file and its two citations. | Verify the installed picker and checksum handoff on Windows and macOS. Trace an independent Git review through source admission and publication under the deployment’s identity and permissions. [Source-review work](#connections-remaining-governed-source-review-outcome) |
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

Track each acceptance outcome as **not implemented**, **partial**, **software verified**, or **target qualified**, with its test/evidence link. A partial backend or fixture-only screen does not verify an end-to-end software outcome. Model accuracy, physical input and enterprise operation each need evidence from their target environment.

For each increment record:

- **Coverage:** newly verified acceptance outcomes / defined outcomes for that increment. Preserve the denominator; newly found requirements expand it rather than disappear.
- **Open work:** unresolved software gaps and separately named external dependencies. A blocked model test must not hide available software work.
- **Regression gate:** zero known failures introduced in applicable durability, authorization, recovery, accessibility and build checks. Prior results remain dated baselines until rerun.
- **Maintenance:** concrete duplication or obsolete paths removed while preserving behavior; no arbitrary line-count target.

There is no defensible project-wide completion percentage yet. The initial cross-project audit must define the remaining acceptance outcomes before reporting one. [Current status](../../CURRENT-STATUS.md) records the verified development baseline; the [UI acceptance record](../../evidence/ui-completion/2026-10-02-acceptance.md) records the existing 30-area subset.

**Software readiness** requires every approved hardware-independent outcome implemented and verified, no unexplained dead ends or available software blockers, reproducible builds/checks, accurate concise documentation, and executable qualification procedures for each external dependency. It is an intermediate checkpoint.

**Full project completion** additionally requires actual model/provider/locale/speaker evidence, capture, delivery, identity and installation checks on all three desktops, enterprise policy and deployment inputs, representative capacity and operations evidence, and the repository's reviewed-head release gates. Conditional directions must have an explicit evidence-based disposition. Do not stop the project goal merely because one workspace, milestone, or feature is complete. If every available software task is exhausted, record the exact missing inputs and wait for qualification without declaring the entire project complete.

## Execution queue

The rows below cover the full roadmap. Their order is the initial priority; revise it when an audit exposes a higher-impact blocker. Each row needs bounded acceptance outcomes as its implementation begins.

| Workstream | Baseline and next complete outcome | Qualification boundary |
| --- | --- | --- |
| Transcript review and dedicated export | Original and latest accepted-revision UTF-8 exports are software verified alongside reading/search/copy/open/reveal and offline accepted-correction recovery. Preserve the [original](../../evidence/transcript-export/2026-10-02-verification.md) and [accepted export](../../evidence/accepted-correction-export/2026-10-03/verification.md) contracts. Earlier revision selection is software verified and merged through PR #205. Timed/speaker JSON is software verified and merged through PR #210; subtitle conversion, corrected-text alignment and explicit damaged-history repair remain separate outcomes. | Native dialog/platform filesystem behavior needs target checks; export correctness is model independent. |
| Terminology and personalization | Personal and explicitly configured shared CRUD connect trusted scope/connection authority, the canonical ledger, frozen snapshots and Settings controls; [shared evidence](../../evidence/shared-terminology/2026-10-03-verification.md) covers nine outcomes. ADR 0028’s four deterministic projection contracts are delivered; continue directory administration and supported provider/workflow integration using [ADR 0028](../../adr/0028-model-independent-terminology-authority.md). | Directory/admin policy and provider-specific effectiveness need IT and models. |
| Imported recordings and more formats | WAV/MP3/FLAC/Ogg Vorbis/FLAC and single-track AAC-LC M4A/MP4 normalization, durable jobs, cancellation/retry and native result access exist. Audit full source-to-result recovery; add remaining approved WebM and broader Ogg codecs incrementally with decoder/license, resource and malformed-input checks. | Actual ASR quality, speaker/alignment quality and advertised maximum duration require representative inference. |
| Local dictation, setup and model lifecycle | Supported setup/recovery UI is verified under fixtures. Audit capture/session/restart, explicit install/import, corruption, atomic replacement, rollback and offline behavior; close portable gaps and prepare target checks. | Physical microphones, shortcuts, cross-app delivery and tray interactions need checks on each supported desktop. Windows model guards need Windows. |
| Languages and meeting evidence | Fixed locale and explicit Preview routes exist. Verify unknown/abstention, switching reconciliation, immutable finalized text, source-time alignment, anonymous speaker review and independent language/speaker/overlap composition (OQ-30). Implement authorized naming/enrollment/profile lifecycle without inferred contact identity. | Locale/switch/overlap/roster promotion, recording length, battery/thermal and sustained performance require actual targets. |
| Supervised services and batch ASR | Rust supervision and bounded admission exist. Finish missing supervised ASR integration; verify health/readiness, source/result ownership, fair scheduling, cancellation, crash/restart and model-unavailable failures with deterministic providers. | Full simultaneous model residency, mixed-owner throughput, latency/memory budgets and SLOs need representative nodes. |
| Server live dictation and secure edge | Authenticated private admission exists; end-to-end live ASR and external serving remain incomplete. Connect native client, authenticated transport and supervised provider; test stream ordering/gaps/backpressure, cancellation, teardown and same-origin WSS/TLS. | Real live quality/performance and enterprise TLS/networking require targets. OQ-29 separates developer-owned contracts/rehearsals from IT controls. HTTP/3 requires parity and measured benefit before adoption. |
| Scribe and governed knowledge | All eight bounded role cores and authenticated product surfaces are merged through PR #183; supported UI journeys are fixture verified. Reviewed-source publication/preparation, retained rollback and embedding generation are integrated through PRs #205–#207; desktop rebuilding is software verified and merged through PR #208. Audit remaining real service persistence and permission-safe integration, raw-preserving corrections, citations, proposal acceptance/publication, revocation and multi-principal isolation; close software gaps across every role. | Production corpus, real reasoning models, model-benefit evidence and organizational publication governance require actual inputs. |
| Organization identity | Native token authority and owner isolation exist. Verify explicit sign-in/out, capability denial, session expiry, revocation and offline local independence; prepare actual provider/cache/policy checks. Never add Yap credentials or caller-selected identity. | WAM/Entra, tenant registration, audience and conditional-access policy require Windows and IT. |
| UI, accessibility and documentation | Preserve the 30-area baseline; apply the same usability/recovery checks to every added feature. Keep one queue, readable product/setup guidance and source-linked decisions. Preserve historical goals/features and third-party attribution. | Physical focus/input/hit testing remains target-platform work. |
| Release and operations | Audit bounded diagnostics, correlation, retention/deletion and user controls (OQ-28), observability, redaction, dependency/provenance, SBOM, packaging, backup/deletion, disaster recovery, deployment and rollback paths. Implement missing software and run disposable rehearsals; perform focused correctness/security review. The [complete skip-free PostgreSQL gate](../../evidence/governed-postgres-ci/2026-10-03/verification.md) is software verified and required in hosted Linux CI. | Production retention, monitoring/SLO approval, target installer and deployment/drills need accountable environments. |
| Repository and storage boundaries | Preserve [ADR 0018](../../adr/0018-three-repo-topology.md) and [ADR 0022](../../adr/0022-google-okf-permission-safe-projections.md). Make deployment/access boundaries work before splitting repositories. Add Redis/object storage/Neo4j only for a measured gap. | Organization access and hosting decisions need their owners; diagrams alone do not justify dependencies. |

## Software-verified increments

These October 2026 records count the acceptance outcomes exercised at the time. Each links to its checks and limitations. Use the execution queue above for current work.

| Increment | Verified outcomes |
| --- | --- |
| Original transcript export | [6/6](../../evidence/transcript-export/2026-10-02-verification.md) |
| Personal terminology | [9/9](../../evidence/personal-terminology/2026-10-02-verification.md) |
| Damaged imported audio | [4/4](../../evidence/imported-audio-integrity/2026-10-02-verification.md#acceptance) |
| FLAC import | [5/5](../../evidence/flac-import/2026-10-02-verification.md) |
| Model import source | [4/4](../../evidence/model-lifecycle/2026-10-02-verification.md#offline-import-44-software-outcomes) |
| Installed model readiness | [5/5](../../evidence/model-lifecycle/2026-10-02-verification.md#installed-artifacts-and-readiness-55-software-outcomes) |
| MP3 source duration | [5/5](../../evidence/imported-audio-integrity/2026-10-02-verification.md#mp3-source-content-duration) |
| Decoded plaintext ownership | [5/5](../../evidence/imported-audio-integrity/2026-10-02-verification.md#decoded-plaintext-ownership) |
| Bounded resampling | [5/5](../../evidence/imported-audio-integrity/2026-10-02-verification.md#bounded-resampling-and-final-content-interval) |
| Compressed-source admission | [4/4](../../evidence/imported-audio-integrity/2026-10-02-verification.md#compressed-source-admission-ownership) |
| Ogg Vorbis import | [5/5](../../evidence/ogg-import/2026-10-02-verification.md) |
| Shared terminology | [9/9](../../evidence/shared-terminology/2026-10-03-verification.md) |
| Shared design and motion | [7/7](../../evidence/design-refresh/2026-10-03/review.md) |
| Knowledge connections | [6/7](../../evidence/knowledge-connections/2026-10-03/verification.md) |
| Connection-owned Knowledge | [5/5](../../evidence/connection-owned-knowledge/2026-10-03-verification.md) |
| Curator connection proposals | [6/6](../../evidence/curator-connections/2026-10-03/verification.md) |
| Accepted correction recovery | [6/6](../../evidence/accepted-correction-recovery/2026-10-03/verification.md) |
| Saved connection inspection | [6/6](../../evidence/connection-proposal-inspection/2026-10-03/verification.md) |
| Accepted correction export | [6/6](../../evidence/accepted-correction-export/2026-10-03/verification.md) |
| AAC in M4A/MP4 | [6/6](../../evidence/aac-import/2026-10-03/verification.md) |
| Owned connection discard | [6/6](../../evidence/connection-proposal-discard/2026-10-03/verification.md) |
| Owned connection discovery | [6/6](../../evidence/saved-connection-proposals/2026-10-03/verification.md) |
| Complete PostgreSQL CI gate | [5/5](../../evidence/governed-postgres-ci/2026-10-03/verification.md) |

## Connections: remaining governed source-review outcome

Six of the seven source-review outcomes have software evidence. Curators can inspect, stage, publish and restore reviewed sources. Publication requires an authorized `knowledge.curator` reviewer, source-admission provenance and completed relational and vector projections. The remaining acceptance check follows an independently reviewed proposal through that workflow. [Knowledge contract](../../specs/knowledge-connections.md) · [October verification](../../evidence/knowledge-connections/2026-10-03/verification.md) · [Merged desktop workflow](https://github.com/ZoOtMcNoOt/yap/pull/208)

- [x] Inventory earlier relationship/compiler/agent work and identify what is executable versus proposed; preserve provenance and approval/publication boundaries.
- [x] Provide a bounded current-generation neighborhood of an authorized concept, with typed edges, source citations and explicit authority; filter both endpoints before traversal and counts.
- [x] Expose only authenticated principal/connection-owned reads through the private service and native bridge; revoked, expired and changed generations cannot return stale relationships.
- [x] Offer a readable connections list and optional bounded graph, keyboard selection, focused source details and responsive layout; avoid a force simulation or animation without a concrete use.
- [x] Retain cancellation, retry, empty/unavailable states and local controls; explain why a relationship exists and provide a useful next action.
- [ ] Finish the human proposal-to-reviewed-source handoff with provenance and verify its complete publication/rebuild journey. Curator proposal persistence, inspection, rejection/discard and the later publication/rebuild owners already execute; deterministic providers verify orchestration without claiming model reasoning quality.
- [x] Verify stored relationships and multi-principal isolation with real Postgres, native/API/browser contract checks and model-free providers; qualify actual model/corpus/Windows separately.

## Integrated milestones

The [original milestone checklists](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/plans/active/2026-10-02-yap-project-hill-climb.md#completed-increment-readable-documentation-and-main-consolidation) retain acceptance criteria, tested revisions and merge receipts for the completed increments through PR #211 and the warmup cleanup fix. The [evidence index](../../evidence/README.md) groups verification by capability. The execution queue above owns outstanding work.

## Execution record

The [dated execution history](../../archive/implementation-evidence/2026-10-02-project-hill-climb-history.md) retains every iteration, evidence link and next action recorded at the time. Those next actions are historical; the current increment above determines what to do now. Append new iteration receipts there and keep this queue current.

Attribute project work to Grant McNatt. Preserve third-party attribution/provenance; do not add AI branding or coauthor trailers.

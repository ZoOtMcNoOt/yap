# Complete Yap: project hill-climbing goal

**Status:** Active. **Owner:** Grant McNatt. **Started:** 2026-10-02.

## Goal

Build private transcription and governed knowledge for Windows, macOS and Linux. Verify each available workflow from the user's entry point, then qualify it on the advertised devices, models and enterprise deployment.

This is the execution queue. The feature inventory includes all 31 roadmap decisions and the closed Tiron baseline. Product, design, architecture, ADRs and contracts retain the requirements. Conditional proposals need their stated evidence. [Roadmap](../../roadmap/ROADMAP.md) · [Product](../../../PRODUCT.md) · [Design](../../../DESIGN.md) · [Voice OS architecture](../../VOICE-OS-ARCHITECTURE.md)

## What to work on now

| Outcome | What works | What still needs evidence |
| --- | --- | --- |
| Offline dictation | Debian and Apple silicon have recorded and reopened fresh dictation offline. On the latest Mac run the original fixture decoded exactly, live capture had one word error in 23 and replay of the saved WAV had two. Windows preserved saved dictation and both accepted revisions through reinstall. | Compare the Mac microphone samples with the licensed source and the saved PCM. Run fresh Windows capture, cold stop and restart with an available input. Measure accuracy and latency on representative recordings and devices. [Mac capture and replay](https://github.com/ZoOtMcNoOt/yap/actions/runs/46249943233/job/141305677670) · [Desktop checks](https://github.com/ZoOtMcNoOt/yap/pull/249) |
| Find, copy and export a saved recording | On Windows x64, Apple silicon and Debian, reinstalled clients reopened and copied saved dictation offline. Each native Save dialog cancelled without creating a file and saved exact original text and WebVTT bytes on retry. Debian also refused a subtitle save when the source changed in the picker. | Integrate after the required checks pass. [History](https://github.com/ZoOtMcNoOt/yap/pull/251) · [Subtitles](https://github.com/ZoOtMcNoOt/yap/pull/255) · [Installed checks](https://github.com/ZoOtMcNoOt/yap/actions/runs/46244112195) |
| Governed knowledge | Curators can stage reviewed sources and rebuild approved generations. Reviewers can copy a bundled reference, the saved package path and its checksum, then verify both citations. The review clears on sign-in expiry, loss of access or a refresh after discard. Reviewers can open organization settings directly. [Review handoff PR](https://github.com/ZoOtMcNoOt/yap/pull/253) | Verify reference copying and the native export picker on installed Windows and macOS. Trace an independent Git review through source admission and publication under the deployment’s identity and permissions. [Source-review work](#connections-remaining-governed-source-review-outcome) |
| Integrate security updates | The combined fixes pass the frontend and 40-package core server audits. RustSec found zero vulnerabilities across three lockfiles. Five NeMo model advisories remain. | Publish the regenerated notices, pass hosted checks on the exact reviewed commit, and resolve and test the remaining model pins on the ARM64 CUDA image. [Core dependencies](https://github.com/ZoOtMcNoOt/yap/pull/244) · [Model dependencies](https://github.com/ZoOtMcNoOt/yap/pull/250) |

See the [full workstream queue](#execution-queue) for the remaining goals.

## Hill-climbing rule

1. Reproduce the gap from the normal user or operator entry point. Identify who may act and what would verify success.
2. Address data integrity and authorization first, then blocked workflows, missing capabilities, recovery, usability and measured maintenance costs. Choose a change that works end to end with its dependencies.
3. Verify persistence and recovery, inspect the affected UI and review the diff. Preserve raw transcripts, source identities, accepted revisions, credentials, provenance and user data. Use deterministic providers to check orchestration and named target models to check inference.
4. Record the result and its limits. Update this queue, current status and the roadmap when a capability changes. Continue with the next available outcome. [Execution history](../../archive/implementation-evidence/2026-10-02-project-hill-climb-history.md)

Use pnpm 11.7.0, Rust and locked Python dependencies. Reuse existing components, remove concrete duplication and cite the design references used for interaction changes. [Cloud environment](../../runbooks/cloud-development.md) · [Mobbin references](../../evidence/ui-completion/2026-10-02-design-references.md)

## Progress and completion

Mark each outcome **not implemented**, **partial**, **software verified** or **target qualified** and link its evidence. Record verified outcomes against the acceptance criteria, adding newly discovered requirements to the denominator. Name remaining software gaps, external inputs and any duplication removed. Check for regressions in durability, authorization, recovery, accessibility and builds.

The October UI milestone exercised 30 defined areas under fixtures. Project-wide coverage requires a defined denominator across all workstreams. [UI milestone](../completed/2026-10-02-hardware-free-product-completion.md) · [Acceptance evidence](../../evidence/ui-completion/2026-10-02-acceptance.md) · [Current status](../../CURRENT-STATUS.md)

**Software readiness** requires verified hardware-independent workflows, reproducible checks and builds, current documentation and executable target qualification procedures. **Full project completion** also requires evidence for advertised models, providers, locales and speakers, capture, delivery, identity and installation on all three desktops, enterprise policy and deployment, representative capacity and operations, a disposition for each conditional direction, and review and passing checks on the exact release commit. Record any missing input and continue with available work.

## Execution queue

The rows below cover the full roadmap. Their order is the initial priority; revise it when an audit exposes a higher-impact blocker. Each row needs bounded acceptance outcomes as its implementation begins.

| Workstream | Baseline and next complete outcome | Qualification boundary |
| --- | --- | --- |
| Transcript review and dedicated export | History reads, searches and copies saved recordings. Offline [original text](../../evidence/transcript-export/2026-10-02-verification.md) and [accepted corrections](../../evidence/accepted-correction-export/2026-10-03/verification.md) have verified UTF-8 exports. Earlier revision selection merged in [#205](https://github.com/ZoOtMcNoOt/yap/pull/205) and timed-speaker JSON in [#210](https://github.com/ZoOtMcNoOt/yap/pull/210). [WebVTT export](https://github.com/ZoOtMcNoOt/yap/pull/255) preserves verified speaker turns and hides them if the source changes. | Qualify accepted-revision text and timed-speaker JSON on installed Windows and macOS. Corrected-text alignment and repair of damaged history remain open. |
| Terminology and personalization | Personal and explicitly configured shared CRUD connect trusted scope/connection authority, the canonical ledger, frozen snapshots and Settings controls; [shared evidence](../../evidence/shared-terminology/2026-10-03-verification.md) covers nine outcomes. ADR 0028’s four deterministic projection contracts are delivered; continue directory administration and supported provider/workflow integration using [ADR 0028](../../adr/0028-model-independent-terminology-authority.md). | Directory/admin policy and provider-specific effectiveness need IT and models. |
| Imported recordings and more formats | Verify recovery from import through reopening the result for each [supported recording format](../../../PRODUCT.md#recording-formats). Bring WebM and Opus through integration with decoder and license review, resource bounds, malformed inputs and native picker checks. | Transcription, speaker alignment and maximum recording duration need representative inference. |
| Local dictation, setup and model lifecycle | Setup and recovery passed fixture checks. Six native Windows tests verified immutable model snapshots, junction rejection and cleanup. Exercise interrupted capture, restart, install, import, corruption and rollback offline. [Windows test log](https://github.com/ZoOtMcNoOt/yap/actions/runs/46235940411/job/141261887269) | Physical microphone input, shortcuts, cross-app delivery and tray interaction need checks on each desktop. Model redistribution approval and signed installer verification remain open. |
| Languages and meeting evidence | Fixed locale and explicit Preview routes exist. Verify unknown/abstention, switching reconciliation, immutable finalized text, source-time alignment, anonymous speaker review and independent language/speaker/overlap composition (OQ-30). Implement authorized naming/enrollment/profile lifecycle without inferred contact identity. | Locale/switch/overlap/roster promotion, recording length, battery/thermal and sustained performance require actual targets. |
| Supervised services and batch ASR | Rust supervision and bounded admission exist. Finish missing supervised ASR integration; verify health/readiness, source/result ownership, fair scheduling, cancellation, crash/restart and model-unavailable failures with deterministic providers. | Full simultaneous model residency, mixed-owner throughput, latency/memory budgets and SLOs need representative nodes. |
| Server live dictation and secure edge | Authenticated private admission exists; end-to-end live ASR and external serving remain incomplete. Connect native client, authenticated transport and supervised provider; test stream ordering/gaps/backpressure, cancellation, teardown and same-origin WSS/TLS. | Real live quality/performance and enterprise TLS/networking require targets. OQ-29 separates developer-owned contracts/rehearsals from IT controls. HTTP/3 requires parity and measured benefit before adoption. |
| Scribe and governed knowledge | All eight bounded role cores and authenticated product surfaces are merged through PR #183; supported UI journeys are fixture verified. Reviewed-source publication/preparation, retained rollback and embedding generation are integrated through PRs #205–#207; desktop rebuilding is software verified and merged through PR #208. Audit remaining real service persistence and permission-safe integration, raw-preserving corrections, citations, proposal acceptance/publication, revocation and multi-principal isolation; close software gaps across every role. | Production corpus, real reasoning models, model-benefit evidence and organizational publication governance require actual inputs. |
| Organization identity | Windows has a WAM sign-in adapter. macOS and Linux need native organization sign-in and secure token storage. Verify account ownership, explicit sign-in and sign-out, expiry, revocation and offline controls on each desktop. Use the authenticated organization account throughout. | IT supplies tenant registration, API audience, conditional-access policy and test accounts. Exercise each installed adapter against that configuration. [Identity requirements](../../adr/0016-auth-identity-bridge.md) |
| UI, accessibility and documentation | Preserve the 30-area baseline; apply the same usability/recovery checks to every added feature. Keep one queue, readable product/setup guidance and source-linked decisions. Preserve historical goals/features and third-party attribution. | Physical focus/input/hit testing remains target-platform work. |
| Release and operations | Audit bounded diagnostics, correlation, retention/deletion and user controls (OQ-28), observability, redaction, dependency/provenance, SBOM, packaging, backup/deletion, disaster recovery, deployment and rollback paths. Implement missing software and run disposable rehearsals; perform focused correctness/security review. The [complete skip-free PostgreSQL gate](../../evidence/governed-postgres-ci/2026-10-03/verification.md) is software verified and required in hosted Linux CI. Verify trusted-main cache replacement, branch protection and action policy against the [CI criteria](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/plans/archived/2026-07-13-ci-actions-cache-hardening.md#task-6-verify-merge-and-clean-operational-state). | Production retention, monitoring/SLO approval, target installer and deployment/drills need accountable environments. |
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

Use the [dated execution history](../../archive/implementation-evidence/2026-10-02-project-hill-climb-history.md) for earlier receipts. Update the affected row when an outcome or blocker changes. Link the test, run or review that establishes it.

Attribute project work to Grant McNatt. Preserve third-party attribution/provenance; do not add AI branding or coauthor trailers.

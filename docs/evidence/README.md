# Verification evidence

For present desktop behavior and unresolved work, see [current status](../CURRENT-STATUS.md) and the [active queue](../plans/active/2026-10-02-yap-project-hill-climb.md#what-to-work-on-now). The records below identify the software revision, test environment and limits of each result.

## Product workflows

| Workflow | Verification |
| --- | --- |
| Import a recording | [Current format support](../../PRODUCT.md#recording-formats) · [File integrity](imported-audio-integrity/2026-10-02-verification.md) · [FLAC acceptance](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/evidence/flac-import/2026-10-02-verification.md) · [Ogg Vorbis acceptance](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/evidence/ogg-import/2026-10-02-verification.md) · [Ogg FLAC](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/evidence/ogg-flac-import/2026-10-05/verification.md) · [M4A and MP4](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/evidence/aac-import/2026-10-03/verification.md) |
| Review and export text | [Original transcript](transcript-export/2026-10-02-verification.md) · [Accepted correction](accepted-correction-export/2026-10-03/verification.md) · [Earlier revisions](accepted-correction-selection/2026-10-03/verification.md) · [Correction recovery](accepted-correction-recovery/2026-10-03/verification.md) · [Interrupted export](transcript-export-recovery/2026-10-03/verification.md) · [Output directory](export-directory-ownership/2026-10-03/verification.md) · [Speaker and timing export](timed-speaker-export/2026-10-05/verification.md) |
| Set up dictation | [Model files](model-lifecycle/2026-10-02-verification.md) · [Personal terminology](personal-terminology/2026-10-02-verification.md) · [Shared terminology](shared-terminology/2026-10-03-verification.md) |
| Review a connection | [Connections](knowledge-connections/2026-10-03/verification.md) · [Account changes](connection-owned-knowledge/2026-10-03-verification.md) · [Propose](curator-connections/2026-10-03/verification.md) · [List saved proposals](saved-connection-proposals/2026-10-03/verification.md) · [Inspect sources](connection-proposal-inspection/2026-10-03/verification.md) · [Discard](connection-proposal-discard/2026-10-03/verification.md) · [Export](connection-review-export/2026-10-03/verification.md) · [Check against Git](connection-review-source-check/2026-10-03/verification.md) |
| Rebuild knowledge | [Prepare sources](knowledge-source-preparation/2026-10-04/verification.md) · [Staging descriptors](knowledge-staging-descriptor/2026-10-04/verification.md) · [Embedding inputs](knowledge-embedding-source-integrity/2026-10-04/verification.md) · [Generate embeddings](knowledge-embedding-generation/2026-10-04/verification.md) · [Batch generation](knowledge-embedding-batches/2026-10-05/verification.md) · [Publish](knowledge-publication/2026-10-04/verification.md) · [Rebuild from desktop](knowledge-rebuild/2026-10-04/verification.md) · [Retained rollback](knowledge-rollback-api/2026-10-04/verification.md) · [Rollback integrity](knowledge-rollback-integrity/2026-10-03/verification.md) |
| Desktop interface | [Screen review](design-refresh/2026-10-03/review.md) · [Interaction checks](ui-completion/2026-10-02-acceptance.md) · [Design references](ui-completion/2026-10-02-design-references.md) |
| Dependencies and integration | [Desktop dependencies](dependency-refresh/2026-10-03/verification.md) · [Server dependencies](server-dependencies/2026-10-03/verification.md) · [Dependency fixes](dependency-remediation/2026-10-07/verification.md) · [GLib backport](glib-backport/2026-10-07/verification.md) · [PostgreSQL CI](governed-postgres-ci/2026-10-03/verification.md) |
| Implementation reviews | [Governed knowledge findings](governed-knowledge-maintainability/FINDINGS.md) · [Verification](governed-knowledge-maintainability/VERIFICATION.md) · [Current component owners](../architecture/boundaries/EXECUTABLE-OWNERSHIP.md) · [Phase 1–5 ownership findings, file inventory and checked merge](https://github.com/ZoOtMcNoOt/yap/tree/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/evidence/executable-ownership-review) |

## Server roles

| Role | Verified workflow | Product checks |
| --- | --- | --- |
| Archivist | [Workflow](archivist-ingestion/VERIFICATION.md) | [Product checks](archivist-product-vertical/VERIFICATION.md) |
| Librarian | [Workflow](librarian-permission-safe-evidence/VERIFICATION.md) | [Product checks](librarian-product-vertical/VERIFICATION.md) |
| Analyst | [Workflow](analyst-grounded-cited-answers/VERIFICATION.md) | [Product checks](analyst-product-vertical/VERIFICATION.md) |
| Curator | [Workflow](curator-knowledge-proposals/VERIFICATION.md) | [Product checks](curator-product-vertical/VERIFICATION.md) |
| Coordinator | [Workflow](coordinator-proposal-bundles/VERIFICATION.md) | [Product checks](coordinator-product-vertical/VERIFICATION.md) |
| Auditor | [Workflow](auditor-source-cited-review-findings/VERIFICATION.md) | [Product checks](auditor-product-vertical/VERIFICATION.md) |
| Student | [Workflow](student-learning/VERIFICATION.md) | [Product checks](student-product-vertical/VERIFICATION.md) |
| Scribe | [Transcript correction](scribe-transcript-correction/VERIFICATION.md) | [Accepted revisions](accepted-correction-recovery/2026-10-03/verification.md) |

[Admission and capacity checks](agent-admission-profile-capacity/VERIFICATION.md) cover shared model admission.

## October integration history

The October 3 archive preserved 27 branch tips. The October 5 maintenance review records five acceptance outcomes. [Branch consolidation](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/evidence/repository-consolidation/2026-10-03/verification.md) · [Repository maintenance](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/evidence/repository-maintenance/2026-10-05/verification.md)

| Merged change | Records at the original revision |
| --- | --- |
| [Review package (#205)](https://github.com/ZoOtMcNoOt/yap/pull/205) | [Merge](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/evidence/connection-review-export/2026-10-04/integration.md) · [Review fixes](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/evidence/connection-review-export/2026-10-04/review-verification.md) |
| [Rollback (#206)](https://github.com/ZoOtMcNoOt/yap/pull/206) | [Merge](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/evidence/knowledge-rollback-api/2026-10-04/integration.md) |
| [Embedding generation (#207)](https://github.com/ZoOtMcNoOt/yap/pull/207) | [Merge](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/evidence/knowledge-embedding-generation/2026-10-04/integration.md) · [Browser checks](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/evidence/knowledge-embedding-generation/2026-10-04/browser-verification.md) · [Review fixes](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/evidence/knowledge-embedding-generation/2026-10-04/review-verification.md) |
| [Desktop rebuild (#208)](https://github.com/ZoOtMcNoOt/yap/pull/208) | [Merge](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/evidence/knowledge-rebuild/2026-10-04/integration.md) · [Review fixes](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/evidence/knowledge-rebuild/2026-10-04/review-verification.md) |
| [Embedding batches (#209)](https://github.com/ZoOtMcNoOt/yap/pull/209) | [Merge](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/evidence/knowledge-embedding-batches/2026-10-05/integration.md) · [Browser runner recovery](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/evidence/knowledge-embedding-batches/2026-10-05/browser-runner-recovery.md) · [Review fixes](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/evidence/knowledge-embedding-batches/2026-10-05/review-verification.md) |
| [Timed speaker export (#210)](https://github.com/ZoOtMcNoOt/yap/pull/210) | [Merge](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/evidence/timed-speaker-export/2026-10-05/integration.md) · [Warmup cleanup](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/evidence/timed-speaker-export/2026-10-05/warmup-destruction-repair.md) · [Windows path check](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/evidence/timed-speaker-export/2026-10-05/windows-path-renewal.md) |
| [Ogg FLAC (#211)](https://github.com/ZoOtMcNoOt/yap/pull/211) | [Merge](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/evidence/ogg-flac-import/2026-10-05/integration.md) |

Keep public evidence to versions, hashes, counts, redacted outcomes and test limits. Keep private scans, credentials, recordings, transcripts, host snapshots and enterprise configuration outside the repository.

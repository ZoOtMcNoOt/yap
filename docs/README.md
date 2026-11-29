# Yap documentation

## Start here

| Question | Guide |
| --- | --- |
| What does Yap do? | [Product](../PRODUCT.md) |
| What works on Windows, macOS and Linux? | [Current status](CURRENT-STATUS.md) |
| What should I work on next, and why is anything blocked? | [Active queue](plans/active/2026-10-02-yap-project-hill-climb.md#what-to-work-on-now) |
| Which features and decisions are still in scope? | [Roadmap](roadmap/ROADMAP.md) and [Voice OS architecture](VOICE-OS-ARCHITECTURE.md) |

## Build and verify

- Set up the [desktop](../desktop/README.md), [server](../server/README.md) or [cloud development environment](runbooks/cloud-development.md).
- Check a change against the [testing strategy](specs/testing-strategy.md), [UI acceptance journeys](evidence/ui-completion/2026-10-02-acceptance.md) and [verification evidence](evidence/README.md).
- Review [dependency audits](runbooks/dependency-audit-policy.md) and [third-party provenance](provenance/THIRD-PARTY.md).

## Understand the system

- Current desktop behavior is described in the [client state machine](specs/client-state-machine.md) and [live dictation guide](specs/live-dictation-client-ux.md).
- [Current architecture](architecture/CURRENT-ARCHITECTURE.md), [component ownership](architecture/boundaries/EXECUTABLE-OWNERSHIP.md), [architecture decisions](adr/README.md) and [implementation status](ADR-IMPLEMENTATION-STATUS.md)
- [Desktop design](../DESIGN.md), [screen review](evidence/design-refresh/2026-10-03/review.md) and [design references](evidence/ui-completion/2026-10-02-design-references.md)
- [Accepted corrections](specs/accepted-correction-history.md), [knowledge connections](specs/knowledge-connections.md), [review packages](specs/connection-review-package.md), [all specifications](specs/) and [OpenAPI](../server/openapi/README.md)

## Operate a private server

[Server setup](runbooks/yap-server-node-setup.md) · [Provider supervision](runbooks/provider-supervisor-service.md) · [Agent admission](runbooks/agent-admission-service.md) · [Security posture](security/SECURITY-POSTURE.md)

## Follow the work

[Changelog](../CHANGELOG.md) · [Earlier plans](plans/README.md#earlier-plans) · [Research](research/README.md) · [Historical server qualification](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/archive/implementation-evidence/2026-10-03-server-implementation-history.md)

- **July desktop designs.** [State machine](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/archive/historical-designs/2026-07-05-client-state-machine-design.md) · [Overlay controls](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/archive/historical-designs/2026-07-05-live-speaking-overlay-and-controls.md) · [Local transcription](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/archive/historical-designs/2026-07-05-local-nemotron-live-transcription.md) · [Client storage](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/archive/historical-designs/2026-07-09-client-hardening-storage-design.md)
- **Recording checks.** [Capture adapter](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/archive/implementation-evidence/preallocated-cpal-capture-adapter-report.md) · [Interrupted recording recovery](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/archive/implementation-evidence/live-recording-recovery-report.md)
- **Execution history.** [October decisions and tests](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/archive/implementation-evidence/2026-10-02-project-hill-climb-history.md)

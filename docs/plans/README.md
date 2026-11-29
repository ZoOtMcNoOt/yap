# Project plans

Use the [active queue](active/2026-10-02-yap-project-hill-climb.md#what-to-work-on-now) to pick the next change and record its result. The [roadmap](../roadmap/ROADMAP.md) tracks the product decisions. [Completed plans](completed/) and the [evidence index](../evidence/README.md) hold acceptance results.

## Earlier plans

The eleven archived July and August plans in the table are available at their [original Git revision](https://github.com/ZoOtMcNoOt/yap/tree/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/plans/archived), including their unchecked tasks and test commands.

| Earlier plans | Where their work lives now |
| --- | --- |
| State machine, two overlay iterations and client storage | The [client state machine](../specs/client-state-machine.md) owns durable jobs. The [live client contract](../specs/live-dictation-client-ux.md) and [shortcut decision](../adr/0013-global-hotkey-injection.md) own recording, controls and clipboard delivery. |
| Audio preprocessing, client audio foundation and server migration | The [durable connector](completed/2026-07-10-server-contract-durable-connector.md) consumes the capture session, track and gap records for replay. The [meeting capture decision](../adr/0020-meeting-capture-diarization-authority.md) assigns speaker processing to the server. Device and model qualification remain in the active queue. |
| Decision register, integrated MVP and supervised providers | The [roadmap](../roadmap/ROADMAP.md#carried-forward-decisions-and-qualification) carries all 31 questions. The [ADR audit](../ADR-IMPLEMENTATION-STATUS.md) records the integrated MVP result. Provider integration, capacity and enterprise deployment remain open in the queue. |
| CI and cache hardening | The [release workstream](active/2026-10-02-yap-project-hill-climb.md#execution-queue) owns hosted checks and repository controls. The [original verification criteria](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/plans/archived/2026-07-13-ci-actions-cache-hardening.md#task-6-verify-merge-and-clean-operational-state) give the cache replacement order and policy settings. |

The governed knowledge foundation merged in [PR #152](https://github.com/ZoOtMcNoOt/yap/pull/152). All eight roles reached the desktop through [PR #183](https://github.com/ZoOtMcNoOt/yap/pull/183). The [role decision](../adr/0031-eight-agent-voice-os-roster.md) defines their authority. The [active queue](active/2026-10-02-yap-project-hill-climb.md#execution-queue) carries independent publication review, production model capacity and deployment. The original [foundation checklist](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/plans/completed/2026-08-09-governed-knowledge-and-agents.md) and [role delivery checklist](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/plans/completed/2026-08-11-eight-agent-voice-os-delivery.md) preserve the per-role checks and model decisions.

The [local model contract](../specs/model-download-ux.md) covers install, cancellation, repair and removal. The [original download plan](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/plans/completed/2026-07-08-model-download-ux.md) retains 74 historical implementation steps. Artifact licensing and production installer qualification remain release work.

# Current status

**Reviewed November 29, 2026.** Project owner: Grant McNatt.

## Current goal

Yap targets Windows, macOS and Linux desktops. The [active queue](plans/active/2026-10-02-yap-project-hill-climb.md#what-to-work-on-now) lists the next product checks and their blockers. The [roadmap](roadmap/ROADMAP.md) retains all 31 decisions, including conditional features and model qualification.

The Debian and Apple silicon installer checks exercised fresh offline dictation. Two successive Mac runs transcribed all 23 words live, on saved replay and with the capture’s surrounding silence added to the source clip. An earlier run of the same fixture missed one word live, two on replay and one with added silence. The app reopened the cold-stop audio and the new dictation offline. Windows reopened saved dictation after reinstall. The hosted Windows runner reported no audio input for fresh capture. The reviewed dependency changes are on open PRs and still need green integration checks. [Installer results](https://github.com/ZoOtMcNoOt/yap/pull/249) · [Dependency integration](https://github.com/ZoOtMcNoOt/yap/pull/244) · [First exact run](https://github.com/ZoOtMcNoOt/yap/actions/runs/46254263414/job/141319207388) · [Repeat](https://github.com/ZoOtMcNoOt/yap/actions/runs/46255471793/job/141322966133) · [Earlier Mac capture](https://github.com/ZoOtMcNoOt/yap/actions/runs/46252665215/job/141314216364)

The completed UI milestone verified **30/30 supported UI acceptance areas**, with fixture/native boundaries in the [acceptance evidence](evidence/ui-completion/2026-10-02-acceptance.md). That subset does not establish project-wide completion or authorize production promotion.

## Reproduce development checks

Use the [cloud development runbook](runbooks/cloud-development.md) for locked builds, native tests, the browser suite and isolated server verification. The [October development baseline](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/CURRENT-STATUS.md#development-environment) preserves the toolchain, exclusions and test counts for that revision.

## Current integration work

The earlier repository maintenance pass merged as `53c4c23f`. Its [verification record](evidence/repository-maintenance/2026-10-05/verification.md) and [merged PR #212](https://github.com/ZoOtMcNoOt/yap/pull/212) retain the review history.

Home opens a complete recording from its preview. In History, Command+Shift+C on Mac and Ctrl+Shift+C on Windows and Linux copied the full saved transcript to the clipboard on all three installed clients. [History PR](https://github.com/ZoOtMcNoOt/yap/pull/251) · [Installer checks](https://github.com/ZoOtMcNoOt/yap/actions/runs/46240115331)

After reinstall on Windows x64, Apple silicon and Debian x64, Save wrote exact copies of the original text, revision 1 (26 bytes), revision 2 (30 bytes), WebVTT (83 bytes) and timed-speaker JSON (319 bytes). Cancel left each destination empty. Once the revision loads, Tab reaches its Copy and Export buttons. Chromium and WebKitGTK played overlapping cues, and Debian refused a subtitle save after its source changed. [Export PR](https://github.com/ZoOtMcNoOt/yap/pull/255) · [Installed checks](https://github.com/ZoOtMcNoOt/yap/actions/runs/46255471793)

The [integration record through PR #211](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/CURRENT-STATUS.md#latest-completed-increments) retains the earlier results and per-PR receipts. Current priorities and qualification gaps are tracked in the [execution queue](plans/active/2026-10-02-yap-project-hill-climb.md#what-to-work-on-now).

## Remaining verification boundary

| Capability | Remaining work and what it needs |
| --- | --- |
| Desktop capture and delivery | Exercise physical inputs, shortcuts and cross-app delivery on each supported OS. Windows still needs the fresh installed dictation check. |
| Server dictation | A local Debian build reached a final transcript through an authenticated test service. Integration, installed recovery on Windows and macOS, and recognition on the deployed service are still open. |
| Models and capacity | Qualify speech, language and speaker accuracy on representative licensed recordings. Measure sustained latency, memory use and concurrent work on the deployed model hardware. |
| Organization sign-in | Windows has an opt-in Web Account Manager adapter awaiting approval. macOS and Linux still need approved native adapters and implementation. Tenant registration and test accounts are needed to qualify sign-in, expiry and revocation. [Identity decision](adr/0016-auth-identity-bridge.md) |
| Enterprise deployment | Check identity, permissions, certificates, private network access and recovery against the organization's configured services. |
| Release | Pass review and required checks on the exact integration commit, then verify signed production installers. |

## Historical evidence

Earlier detailed qualification and merge receipts remain in the [2026-08-14 status snapshot](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/archive/implementation-evidence/current-status-2026-08-14.md), [roadmap snapshot](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/archive/implementation-evidence/roadmap-2026-08-14.md), and [evidence index](evidence/README.md). The [current architecture](architecture/CURRENT-ARCHITECTURE.md), accepted ADRs, contracts, security boundaries, and third-party provenance remain applicable.

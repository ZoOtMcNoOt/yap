# Current status

**Reviewed November 29, 2026.** Project owner: Grant McNatt.

## Current goal

Yap targets Windows, macOS and Linux desktops. The [active queue](plans/active/2026-10-02-yap-project-hill-climb.md#what-to-work-on-now) lists the next product checks and their blockers. The [roadmap](roadmap/ROADMAP.md) retains all 31 decisions, including conditional features and model qualification.

Debian and Apple silicon reopened fresh dictation offline. Mac capture sometimes lost audio. Windows reopened recordings after reinstall and still needs a fresh capture with an input device. [Installed capture trials](https://github.com/ZoOtMcNoOt/yap/pull/257)

The October UI checks covered all 30 defined areas. The acceptance record identifies which used fixtures and which exercised the native client. [UI evidence](evidence/ui-completion/2026-10-02-acceptance.md)

## Reproduce development checks

Use the [cloud development runbook](runbooks/cloud-development.md) for locked builds, native tests, the browser suite and isolated server verification. The [October development baseline](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/CURRENT-STATUS.md#development-environment) preserves the toolchain, exclusions and test counts for that revision.

## Current integration work

The October maintenance pass merged. The November pass included comments and tests, fixed late replies replacing completed results and corrected the digest shared by the native client and the Auditor. Those changes await integration. [October merge](https://github.com/ZoOtMcNoOt/yap/pull/212) · [Review and verification summary](https://github.com/ZoOtMcNoOt/yap/pull/252)

Home opens a complete recording from its preview. In History, Command+Shift+C on Mac and Ctrl+Shift+C on Windows and Linux copied the full saved transcript to the clipboard on all three installed clients. [History PR](https://github.com/ZoOtMcNoOt/yap/pull/251) · [Installer checks](https://github.com/ZoOtMcNoOt/yap/actions/runs/46240115331)

On Windows x64, Apple silicon and Debian, History recovered damaged corrections from matching backups and exported the restored text and its source word times offline. Substituted words on Debian remained exportable as text. [Three-platform installer run](https://github.com/ZoOtMcNoOt/yap/actions/runs/46285037321) · [Earlier Mac capture gap](https://github.com/ZoOtMcNoOt/yap/actions/runs/46281126198/job/141403302369)

In Knowledge, a reviewer can copy a saved proposal’s reference or export both citations for independent Git review. The active queue records the installer and clipboard checks by platform. Production publication still needs an independent review under the organization’s identity and permissions. [Installer results](plans/active/2026-10-02-yap-project-hill-climb.md#what-to-work-on-now) · [Review package PR](https://github.com/ZoOtMcNoOt/yap/pull/253)

The [integration record through PR #211](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/CURRENT-STATUS.md#latest-completed-increments) retains the earlier results and per-PR receipts.

## Remaining verification boundary

| Capability | Remaining work and what it needs |
| --- | --- |
| Desktop capture and delivery | Qualify physical inputs, shortcuts and cross-app delivery on each OS. |
| Server dictation | Debian received a final transcript from an authenticated test service. Verify installed recovery on Windows and Mac, then recognition on the deployed service. |
| Models and capacity | Measure language and speaker accuracy on licensed recordings, and sustained latency, memory and concurrency on target hardware. |
| Organization sign-in | Windows has an opt-in Web Account Manager adapter awaiting approval. macOS and Linux still need approved native adapters and implementation. Tenant registration and test accounts are needed to qualify sign-in, expiry and revocation. [Identity decision](adr/0016-auth-identity-bridge.md) |
| Enterprise deployment | Check identity, permissions, certificates, private network access and recovery against the organization's configured services. |
| Release | Pass review and required checks on the exact integration commit, then verify signed production installers. |

## Historical evidence

Earlier detailed qualification and merge receipts remain in the [2026-08-14 status snapshot](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/archive/implementation-evidence/current-status-2026-08-14.md), [roadmap snapshot](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/archive/implementation-evidence/roadmap-2026-08-14.md), and [evidence index](evidence/README.md). The [current architecture](architecture/CURRENT-ARCHITECTURE.md), accepted ADRs, contracts, security boundaries, and third-party provenance remain applicable.

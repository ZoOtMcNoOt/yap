# Current status

**Reviewed November 29, 2026.** Project owner: Grant McNatt.

## Current goal

Yap targets Windows, macOS and Linux desktops. The [active queue](plans/active/2026-10-02-yap-project-hill-climb.md#what-to-work-on-now) lists the next product checks and their blockers. The [roadmap](roadmap/ROADMAP.md) retains all 31 decisions, including conditional features and model qualification.

The buffered client reopened fresh dictation offline on Debian and Apple silicon. In six sessions on the capture PR, the installed Mac client preserved every frame five times. Four matched the 23-word reference, one had two word errors, and one lost microphone audio. Both Debian checks matched all 23 words and preserved the saved files through restart. Windows reopened saved dictation after reinstall. Fresh capture still needs an available Windows input. [Capture results](https://github.com/ZoOtMcNoOt/yap/pull/257)

The October UI milestone exercised **30/30 defined areas**. Its acceptance record identifies the fixture and native checks for each. [UI evidence](evidence/ui-completion/2026-10-02-acceptance.md)

## Reproduce development checks

Use the [cloud development runbook](runbooks/cloud-development.md) for locked builds, native tests, the browser suite and isolated server verification. The [October development baseline](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/CURRENT-STATUS.md#development-environment) preserves the toolchain, exclusions and test counts for that revision.

## Current integration work

The October maintenance pass merged in [#212](https://github.com/ZoOtMcNoOt/yap/pull/212). The November whole-codebase review covered comments and tests. The development build fixed late cancellation replies replacing completed results and a digest mismatch between the native client and the Python Auditor service. Integration of that pass remains open. [Review and verification summary](https://github.com/ZoOtMcNoOt/yap/pull/252)

Home opens a complete recording from its preview. In History, Command+Shift+C on Mac and Ctrl+Shift+C on Windows and Linux copied the full saved transcript to the clipboard on all three installed clients. [History PR](https://github.com/ZoOtMcNoOt/yap/pull/251) · [Installer checks](https://github.com/ZoOtMcNoOt/yap/actions/runs/46240115331)

Installed Windows x64, Apple silicon and Debian recovered a damaged correction offline. History checked the backup before identifying the damaged file to preserve. The restored text and word times matched the source. On Debian a substituted word remained exportable as text only. The Mac speech fixture matched all 23 words live and on saved WAV replay. Earlier runs had a word error and a capture gap. [Three-platform installer run](https://github.com/ZoOtMcNoOt/yap/actions/runs/46285037321) · [Earlier capture gap](https://github.com/ZoOtMcNoOt/yap/actions/runs/46281126198/job/141403302369)

On packaged Debian, a reviewer copied the full saved reference from beside Export. The desktop clipboard matched all 64 characters. The reviewer then exported a proposal, cancelled a second export and tried the existing filename. The first file, its copied path and its checksum still matched. A separate checker matched both citations to the original Git checkout. This used a test organization account. On Windows, the installed app copied the reference and checksum, saved the expected bytes and refused overwrite. Its copied path, the Mac picker and independent publication in a deployed organization still need verification. [Windows run](https://github.com/ZoOtMcNoOt/yap/actions/runs/46292394121/job/141438693500) [Review package PR](https://github.com/ZoOtMcNoOt/yap/pull/253)

The [integration record through PR #211](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/CURRENT-STATUS.md#latest-completed-increments) retains the earlier results and per-PR receipts.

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

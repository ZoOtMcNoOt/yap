# Current status

**Reviewed November 29, 2026.** Project owner: Grant McNatt.

## Current goal

Yap targets Windows, macOS and Linux desktops. The [active queue](plans/active/2026-10-02-yap-project-hill-climb.md#what-to-work-on-now) lists the next product checks and their blockers. The [roadmap](roadmap/ROADMAP.md) retains all 31 decisions, including conditional features and model qualification.

The buffered client reopened fresh dictation offline on Debian and Apple silicon. Across six installed Mac sessions, five preserved every frame. Four matched the 23-word reference, one had two word errors, and one lost microphone audio. Both Debian checks matched all 23 words and preserved the saved files through restart. Windows reopened saved dictation after reinstall. Fresh capture still needs an available Windows input. [Capture results](https://github.com/ZoOtMcNoOt/yap/pull/257)

The October UI milestone exercised **30/30 defined areas**. Its acceptance record identifies the fixture and native checks for each. [UI evidence](evidence/ui-completion/2026-10-02-acceptance.md)

## Reproduce development checks

Use the [cloud development runbook](runbooks/cloud-development.md) for locked builds, native tests, the browser suite and isolated server verification. The [October development baseline](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/CURRENT-STATUS.md#development-environment) preserves the toolchain, exclusions and test counts for that revision.

## Current integration work

The earlier repository maintenance pass merged as `53c4c23f`. Its [verification record](evidence/repository-maintenance/2026-10-05/verification.md) and [merged PR #212](https://github.com/ZoOtMcNoOt/yap/pull/212) retain the review history.

Home opens a complete recording from its preview. In History, Command+Shift+C on Mac and Ctrl+Shift+C on Windows and Linux copied the full saved transcript to the clipboard on all three installed clients. [History PR](https://github.com/ZoOtMcNoOt/yap/pull/251) · [Installer checks](https://github.com/ZoOtMcNoOt/yap/actions/runs/46240115331)

Installed Windows x64, Apple silicon and Debian x64 clients exported the original transcript, either correction, WebVTT subtitles and timed-speaker JSON. Cancel left the destination empty. All three restored a missing earlier revision from its JSON backup. On Debian, History also saved a backup of the latest revision, then restored it after restart with networking disabled. Both revisions matched the original fixture bytes. [Latest revision recovery](https://github.com/ZoOtMcNoOt/yap/pull/258) Chromium and WebKitGTK played overlapping cues, and Debian refused to save subtitles after a source change. [Installed recovery](https://github.com/ZoOtMcNoOt/yap/actions/runs/46264953084) · [Export PR](https://github.com/ZoOtMcNoOt/yap/pull/255) · [Installed checks](https://github.com/ZoOtMcNoOt/yap/actions/runs/46255471793)

In the review-package PR, cancelling a second export keeps the saved path and checksum from the first. Confirming discard clears both, including when the server reply is lost. Installed organization sign-in and review through publication still need qualification. [Review package PR](https://github.com/ZoOtMcNoOt/yap/pull/253)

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

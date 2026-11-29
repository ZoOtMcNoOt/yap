# Current status

**Reviewed November 29, 2026.** Project owner: Grant McNatt.

## Current goal

Yap targets Windows, macOS and Linux desktops. The [active queue](plans/active/2026-10-02-yap-project-hill-climb.md#what-to-work-on-now) lists the next product checks and their blockers. The [roadmap](roadmap/ROADMAP.md) retains all 31 decisions, including conditional features and model qualification.

The Debian and Apple silicon installer checks exercised fresh offline dictation. Windows reopened a saved transcript after reinstall. A fresh Windows recording still needs an available audio input. The reviewed dependency changes are on open PRs and still need green integration checks. [Installer results](https://github.com/ZoOtMcNoOt/yap/pull/249) · [Dependency integration](https://github.com/ZoOtMcNoOt/yap/pull/244)

The completed UI milestone verified **30/30 supported UI acceptance areas**, with fixture/native boundaries in the [acceptance evidence](evidence/ui-completion/2026-10-02-acceptance.md). That subset does not establish project-wide completion or authorize production promotion.

## Development environment

The managed cloud workspace has four CPU cores and 16 GiB RAM. This session has
no GPU, company VPN or private-server credentials. Package networking and GitHub
fetch/push have been exercised; environment metadata alone does not establish
enterprise network policy or private-node readiness.

The fresh successor restored and exercised locked Python dependencies, Node
24.19/pnpm 11.7.0, Rust 1.96 with rustfmt/Clippy, PowerShell 7.6 and Docker. The
isolated Ubuntu server and digest-pinned PostgreSQL suites pass. Earlier receipts
below retain the GTK/WebKit/Chromium/native setup observed in the predecessor.
The fresh snapshot restored its native libraries and renewed the full Linux
native suite at main `d2d3685b`: 1,383 unit and 27 integration cases pass, with
11 declared model/hardware ignores and no failures. Its native source tree is
identical to the merged embedding head `f64bd355`; the tracked checkout stayed
clean. Physical-target and inference qualification remain open.
Hosted Windows software checks are separately recorded below. See
[cloud development](runbooks/cloud-development.md) for the reproducible setup.

## Earlier local verification baseline

These recorded local checks precede the current increment. Later merged receipts
and current export checks are linked below.

| Check | Recorded result |
| --- | --- |
| Desktop frontend unit tests | 393 passed, 2 declared Windows-only skips |
| TypeScript/Vite production build | Passed |
| Browser workflows with system Chromium | Pre-correction baseline: 189 passed, 1 Windows-only skip; 53 related journeys renewed on corrected code |
| Linux Tauri native debug build, no installer bundle | Passed; platform-specific unused-code warnings remain |
| Desktop Rust tests | 1,364 unit + 27 integration passed, 11 declared model/hardware ignores |
| Orchestrator release build and strict Clippy | Passed |
| Orchestrator tests under Tini | 54 tests passed, including all 8 supervised-service integration cases |
| Portable Python server suite in isolated Ubuntu | 1,640 passed, 104 platform/fixture/database skips (1,744 total) |
| Local Postgres/pgvector knowledge suite | 19 passed, no skips; Postgres 17.11 and pgvector 0.8.0 development runtime |
| Personal/shared terminology database, authenticated HTTP and policy/configuration | 28 passed, no skips; full focused correction/OpenAPI/startup checks total 53 passed |
| Proposal discard, inspection and related PostgreSQL/API regression | 52 passed, no skips; final ten discard/API cases renewed |
| Governed knowledge portable suite | 177 passed, no skips; includes changed-dependency qualification refusal |
| Python Ruff | Passed |
| Complete core Python dependency audit | 40 locked versions, no known findings or skips; strict gate added to CI |
| Setup script repeated in the same workspace | Passed |
| Native Linux headless launch with mapped WebKit helpers | Remained running for 12 seconds; startup smoke only |
| Documentation contracts | 4 passed on the final working tree |
| Model provenance checks | 3 passed in the environment baseline |
| Remote-ledger restart/idempotency | 4 passed on the final working tree |
| Native rustfmt and diff whitespace | Passed |
| Shipped dependency inventory/license checks | 3 passed |

[Hosted run 541](https://github.com/ZoOtMcNoOt/yap/actions/runs/37127757876)
passed all six jobs on `853261129f3c720d97ee2b5556fae00f8934da3e`: Windows native
1,368 units + 27 integrations (11 declared ignores), strict Clippy, native WDIO
and both connector runtimes; frontend 395 units, all 193 browser workflows and
71 release contracts; portable Windows server 1,601 passes with 143 declared
exclusions; the 40-version core audit; Linux identity and all 54 service-lifecycle
cases. [PR #202](https://github.com/ZoOtMcNoOt/yap/pull/202) merged to
`b32e7b7ad603b26c1606dcee8c2e3bd5efe6815a` with the identical tested tree; its
branch is retired. [Discard evidence](evidence/connection-proposal-discard/2026-10-03/verification.md)
retains the reproduced review defects, corrections, local real-database checks,
platform exclusions and screen review. The existing frontend policy retains one
low-severity finding. These results do not qualify inference or enterprise operation.

Earlier dependency/consolidation results remain in the [desktop evidence](evidence/dependency-refresh/2026-10-03/verification.md)
(PR #199, run 532) and [core server evidence](evidence/server-dependencies/2026-10-03/verification.md)
(PR #201, run 536). Historical receipts and their repairs remain preserved.

## Changes made to enable development

- Windows-only Rust dependencies are scoped to the Windows target, so the native client compiles on Linux.
- Playwright warmup and workers accept an explicitly selected browser. Cloud setup uses system Chromium and disables video encoding; failure traces/screenshots remain enabled.
- Provider supervision inventories child processes through standard procfs parent identities. It no longer requires the optional task/children kernel interface; identity changes and unreadable inventories fail closed. All 21 focused supervisor tests passed in the isolated runtime.
- Native tests account for Windows versus Linux directory resolution, no-follow errors, and lease revocation after Unix metadata changes. Production data/source protections remain unchanged.
- Deeply nested Curator responses remain rejected regardless of the host Python recursion limit. The language-preflight fixture now creates private working directories explicitly.
- Setup, shell environment, and isolated server checks are reusable repository commands. The root README, documentation index, roadmap, and active plan now share one execution order.

## Current integration work

The earlier repository maintenance pass merged as `53c4c23f`. Its [verification record](evidence/repository-maintenance/2026-10-05/verification.md) and [merged PR #212](https://github.com/ZoOtMcNoOt/yap/pull/212) retain the review history.

The open History change makes saved recordings identifiable when previews are empty, and keeps keyboard focus in search after clearing it. The shared desktop renderer passed the build and 35 Chromium checks. Installed desktop verification and merge are pending. [History PR](https://github.com/ZoOtMcNoOt/yap/pull/251)

The [integration record through PR #211](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/CURRENT-STATUS.md#latest-completed-increments) retains the earlier results and per-PR receipts. Current priorities and qualification gaps are tracked in the [execution queue](plans/active/2026-10-02-yap-project-hill-climb.md#what-to-work-on-now).

## Remaining verification boundary

The cloud shell explicitly selects the repository-local pnpm store, so dependency-license checks use the same package index as installation. Linux-specific unused-code warnings remain; the desktop native build is not a strict-Clippy result.

Supported software journeys now cover setup, recording → history → correction, all Knowledge roles, history maintenance, and Settings/Help recovery. Work retains the selected source and pending drafts; completion never forces navigation; raw transcripts and native authorization remain intact. Shared citations, cancellation controls and modal focus handling reduce duplicated presentation. [Mobbin references](evidence/ui-completion/2026-10-02-design-references.md) include screens, flows and website sections.

Windows-only unit exclusions cover native WDIO main-window recovery and exact saved-bundle path ownership. The one browser exclusion covers collapsed-at-load island hover behavior in Windows Chromium. Model/native/enterprise limitations from the baseline remain unchanged. The [qualification handoff](evidence/ui-completion/2026-10-02-acceptance.md#qualification-handoff) names the inputs and pass conditions for local models, language switching, ASR/speakers, real correction/knowledge round trips, capacity, Windows interaction, identity/networking and installation.

Linux compilation does not support Windows-only model load guards, text injection, native shortcut enrollment, WAM, or installer behavior. Those need the Windows target. Real model quality/performance, GPU residency/capacity, sustained load, and enterprise connectivity need their actual environments. Simulated outputs do not qualify inference.

## Historical evidence

Earlier detailed qualification and merge receipts remain in the [2026-08-14 status snapshot](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/archive/implementation-evidence/current-status-2026-08-14.md), [roadmap snapshot](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/archive/implementation-evidence/roadmap-2026-08-14.md), and [evidence index](evidence/README.md). The [current architecture](architecture/CURRENT-ARCHITECTURE.md), accepted ADRs, contracts, security boundaries, and third-party provenance remain applicable.

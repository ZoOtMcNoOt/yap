# Shared terminology

**Owner:** Grant McNatt. **Date:** 2026-10-03. **Scope:** Development working tree; real local Postgres, deterministic authenticated HTTP, Linux native transport and Chromium fixture journeys.

Settings → Personalization now discovers and manages personal, team and organization terms. Previously, the service and desktop exposed only personal CRUD and production correction snapshots had no trusted team memberships. One explicit operator policy now supplies tenant-scoped visibility, team managers, organization administrator roles and readable labels to both CRUD and correction snapshots. Unconfigured shared scopes remain unavailable.

## Acceptance

**Coverage: 9/9 defined software outcomes.** These results do not qualify actual directory synchronization, Windows/WAM or inference.

| Outcome | Verified behavior |
| --- | --- |
| Explicit trusted configuration | Owner-private, bounded regular JSON policy; authentication required; duplicate/unknown fields, excessive grants, links/FIFOs and managers outside membership fail closed. No policy exposes only Personal, even with an administrator role. |
| Bounded authorized discovery/listing | At most 34 trusted scopes and ten records per page. SQL filters tenant, scope and owner before pagination; explicit locale includes language-independent terms. Read-only labels and controls remain clear. |
| Append-only scope-bound mutations | Authenticated principal and policy derive ownership. Create/edit/tombstone append to the existing canonical ledger; request fields cannot mint tenant, owner, role or membership. |
| Visibility separate from management | Team readers can list/read but cannot create, edit, delete or replay creation. Cross-scope/tenant reads fail; only configured authenticated organization roles manage organization terms. Revoked creation replay is refused. |
| Replay, conflicts and frozen history | Existing personal creation IDs and data remain unchanged. Shared creation additionally binds scope/owner. Replay preserves the first receipt; stale edits conflict; tombstones preserve history. Old jobs remain frozen and new correction snapshots observe authorized edits. |
| Native route/session/scope binding | Existing authenticated dispatch and connector leases remain authoritative. Native requests and receipts bind exact scope. Discovery supplies a native connection revision; subsequent commands must match it before HTTP dispatch, and stale completion is refused. An old creation draft cannot be submitted under a new connection. |
| Usable Personalization | Explicit trusted scope and language selectors, contextual management actions, read-only states, preferred spelling/variants/sensitivity, retained drafts and deliberate conflict comparison. Scope changes are blocked while a draft/deletion is active. |
| Recovery and local independence | Discovery/list/write failures have retry paths. Settings navigation retains pending work without duplicate submission. Sign-out clears private loaded data and discards delayed results. Revoked visibility keeps a cancellable draft but requires explicit selection of another scope; changed native authority clears the old draft on rediscovery. |
| Verification and documentation | Real database/HTTP, full native/server/frontend/browser checks and build pass. API, configuration, product/roadmap and design references describe executable behavior and qualification limits. |

The browser suite reproduced a deletion-cancel focus regression introduced during this increment; keeping the triggering row control focusable fixed it. Review also found that a preserved draft could be submitted after a connection change. The native revision check now refuses that dispatch. The full frontend suite found an outdated local provenance hash from the earlier resampling change; the current local-file hash was renewed without changing its third-party upstream origin or attribution.

## Checks

| Check | Result |
| --- | --- |
| Focused terminology database/HTTP/configuration | 28 passed, no skips, using Postgres 17.11 and pgvector 0.8.0 |
| Focused terminology, correction, OpenAPI and startup wiring | 53 passed, no skips; includes the 28 cases above |
| Governed-knowledge Postgres suite | 19 passed, no skips |
| Full isolated portable server suite | 1,621 passed; 54 expected skips, including 18 terminology database/HTTP cases exercised separately |
| Full native Rust suite | 1,320 unit + 27 integration passed; 11 existing hardware/model exclusions |
| Frontend unit suite | 388 passed; two existing Windows exclusions |
| Focused Personalization browser suite | 16 passed |
| Full Chromium browser suite | 109 passed; one existing Windows-specific exclusion |
| Production frontend build | Passed |
| Native Linux debug application build | Passed (`pnpm tauri build --debug --no-bundle`); no installer or new physical launch qualification |
| Dependency license, documentation truth and provenance contracts | Eight passed |
| Focused Ruff, rustfmt and diff whitespace | Passed |

Commands use the [cloud environment](../../runbooks/cloud-development.md) and locked dependencies. The portable server wrapper has no external network or database credentials; the real database suites load the private local test environment without printing it. Browser fixtures exercise the UI/native contract, not a live identity or inference service.

Six local captures were inspected: team management, narrow draft and action views, revoked visibility with a retained cancellable draft, a team reader, and organization read-only empty state. At 1122×740 and 720×520, controls/text fit without horizontal clipping; narrow forms use normal vertical scrolling. Captures remain development artifacts under ignored `.tools/ui-audit/28-shared-team.png` through `33-shared-organization.png`. [Mobbin references](../ui-completion/2026-10-02-design-references.md) record inspected screens and flow steps; no third-party visuals are shipped.

## Sources and limits

The [policy](../../../server/src/yap_server/knowledge/terminology_policy.py), [runtime](../../../server/src/yap_server/knowledge/terminology_runtime.py), [service](../../../server/src/yap_server/knowledge/terminology_service.py) and [ledger](../../../server/src/yap_server/knowledge/terminology_ledger.py) retain canonical ownership. The [correction resolver](../../../server/src/yap_server/agents/transcript_correction_terminology.py) uses the same policy. [Native dispatch](../../../desktop/src-tauri/src/terminology.rs), [transport](../../../desktop/src-tauri/src/server_connector/terminology.rs), [UI control](../../../desktop/src/hooks/use-terminology.ts) and [Personalization](../../../desktop/src/components/settings/personalization-settings-section.tsx) bind the journey. The [API contract](../../specs/terminology-api.md) and [configuration](../../runbooks/cloud-development.md#enable-terminology-on-a-private-server) define the operator handoff.

Policy is immutable for a running server; grant changes require restart and client Refresh terms. This is explicit trusted configuration, not automatic directory integration or an in-product membership editor. CRUD and correction must use the same canonical database. Saving terms does not enable models or prove provider-specific effectiveness. Additional terminology projections, directory administration, Windows/WAM, enterprise deployment and inference qualification remain open in the [project goal](../../plans/active/2026-10-02-yap-project-hill-climb.md).

## Fresh-cluster restore

A disposable service at `f5c9bfbb` wrote terms through the normal authenticated HTTP handlers. Two managers owned different teams in one fixture tenant. The API process stopped before a PostgreSQL 17.11 custom-format dump and a separate consistent SQLite identity backup. The source database then stopped. A second `initdb` cluster with a different system identifier received a transactional restore into its empty database. A new API process loaded the restored identity state and current scope policy.

| Check | Observed after restore |
| --- | --- |
| Content and history | All columns in five append-only versions, one frozen snapshot and its job binding matched the source. One term had an edit, another a tombstone. The deleted term stayed unavailable. The job owner could still read its original spelling and digest. The other owner could not read that binding. |
| Independent owners | Each manager discovered only their own team alongside Personal and Organization. Their records, current versions and locale-filtered lists matched. Reading the other team's record returned 404. A team reader could read but received 403 on edit. |
| Current access | A reader removed from the current team policy during the outage went from 200 to 404. A different reader remained in the team policy but had a prior principal access revocation in SQLite. The restored service returned 403 for the original token and a valid replacement issued after revocation. Anonymous discovery returned 401. |
| Subsequent writes | Replaying the first creation returned its original v1 receipt. A stale v1 edit returned 409. The manager's current v2 edit produced v3 and the other team's record retained its original contents. |

The rehearsal used private Unix sockets and a loopback fixture issuer with signed RS256 tokens, the real OIDC verifier, repository-backed admission and the stock terminology service factory. Production recovery-point and recovery-time objectives, enterprise identity, backup storage, encryption, retention and reconciliation of changes after a backup require deployment-specific qualification. [Restore procedure](../../runbooks/cloud-development.md#rehearse-a-terminology-restore) · [Term ledger](../../../server/src/yap_server/knowledge/terminology_ledger.py) · [Identity admission](../../../server/src/yap_server/auth/request_authorization.py)

### Receipts after a time zone change

On December 15, 2026, replaying the same creation returned a different `changedAt` string when PostgreSQL used local time. A separate connection at UTC+05:45 reproduced the difference. Yap now renders timestamps read from the terminology ledger in UTC. The [retry test](../../../server/tests/knowledge/test_terminology_service.py) compares both the replay receipt and a fresh read to the original creation. Existing records and frozen snapshot payloads remain unchanged.

On Linux, the [development setup](../../runbooks/cloud-development.md#rehearse-a-terminology-restore) installed PostgreSQL 17.12 and pgvector 0.8.0. A second invocation reused that database. We restored a separate synthetic ledger from America/Chicago into a new Asia/Kathmandu cluster with a single transaction. Four version rows, one snapshot and its job binding matched. The original job kept its vocabulary, while a new job saw the edited term and excluded the deleted term. Another user and a different tenant could not read the original job. A subsequent edit produced version 3 without changing the original binding.

All 165 database checks across 27 governed knowledge modules passed without skips. The separate 28-test terminology run and Ruff also passed.

This second rehearsal used personal terms and private local sockets. It covers database recovery and timestamp consistency. Restoring the organization's identity service, policy, keys and network remains a deployment exercise.

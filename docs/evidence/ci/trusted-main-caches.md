# GitHub Actions dependency caches

## December 15, 2026

The four explicit dependency caches are **software verified** on GitHub-hosted runners. Each successful save step ran on a push to `main`. The jobs on [`c917c022`](https://github.com/ZoOtMcNoOt/yap/actions/runs/49582289073) restored the same keys. The two Cargo jobs finished successfully before newer pushes cancelled their parent runs.

| Dependency and lock | Saved | Restored | Bytes |
| --- | --- | --- | ---: |
| pnpm · desktop/pnpm-lock.yaml | [Windows](https://github.com/ZoOtMcNoOt/yap/actions/runs/49513168365/job/152433001419) | [Windows](https://github.com/ZoOtMcNoOt/yap/actions/runs/49582289073/job/152676717521) | 79,417,938 |
| Playwright · desktop/pnpm-lock.yaml | [Windows](https://github.com/ZoOtMcNoOt/yap/actions/runs/49513168365/job/152433001419) | [Windows](https://github.com/ZoOtMcNoOt/yap/actions/runs/49582289073/job/152676717521) | 340,408,874 |
| Desktop Cargo · desktop/src-tauri/Cargo.lock | [Windows](https://github.com/ZoOtMcNoOt/yap/actions/runs/49510508427/job/152423829798) | [Windows](https://github.com/ZoOtMcNoOt/yap/actions/runs/49582289073/job/152676717429) | 102,333,919 |
| Orchestrator Cargo · server/orchestrator/Cargo.lock | [Linux](https://github.com/ZoOtMcNoOt/yap/actions/runs/49506583893/job/152413013830) | [Linux](https://github.com/ZoOtMcNoOt/yap/actions/runs/49582289073/job/152676717265) | 5,792,933 |

The cache listing at 15:56 UTC returned 52 entries, all on `refs/heads/main`. The four current keys accounted for 527,953,664 of 1,949,448,997 bytes. No PR-scoped entries or historical 2.24 GiB Cargo caches remained. No caches were deleted. The separate usage summary lagged the listing by one entry. Totals here use the individual entries from a single response.

## Python cache writes

The [Windows server](https://github.com/ZoOtMcNoOt/yap/actions/runs/49582289073/job/152676717611) and [Linux mock sign-in](https://github.com/ZoOtMcNoOt/yap/actions/runs/49582289073/job/152676717661) logs showed `save-cache: auto`. The pinned [setup-uv action](https://github.com/astral-sh/setup-uv/blob/2a39bcff78b189a5800d31cfcf0205c7a3e8381e/action.yml) runs its save step on success. Its [automatic setting](https://github.com/astral-sh/setup-uv/blob/2a39bcff78b189a5800d31cfcf0205c7a3e8381e/src/utils/inputs.ts) allows PR saves on a miss. The observed runs had cache hits.

[CI](../../../.github/workflows/ci.yml) now permits only those two jobs to save uv dependencies after a successful job on a push to `main`. The connector matrix can restore the Windows cache. PRs can restore on both platforms. All three jobs use `server/uv.lock`. The scheduled dependency audit keeps its cache disabled.

The [release contract](../../../desktop/tests/scripts/release-contract/cache.contract.mjs) initially accepted the automatic setting and then exposed a second gap for steps that tolerate failures. The revised checks reject missing or automatic save inputs, unconditional saves, push-only conditions without a branch check, additional writers and tolerated failures. The Linux run of `pnpm test:release-contract` in `desktop` passed 71 checks with five Windows skips.

## Repeat the check

1. At the reviewed commit, compare the exact keys in the save and restore logs. For each single-file `hashFiles` input, hash the lockfile bytes with SHA-256 and hash the resulting 32 bytes again. Match the hexadecimal digest, operating system, architecture and dependency prefix.
2. List every page with `gh api --paginate 'repos/ZoOtMcNoOt/yap/actions/caches?per_page=100' --jq '.actions_caches[] | [.ref,.key,.size_in_bytes] | @tsv'`. Compare the full key and ref. An entry alone cannot prove a restore.
3. Check the uv post-step on a PR and a main push. Expect disabled saves on PRs and connector workers. Confirm the next natural lockfile change saves and then restores both platform keys.

## Repository controls

The public branch summary reported protection on `main`. The current integration could not read the full branch protection, Actions policy or default workflow permission settings. The [release checks](../../../desktop/tests/scripts/release-contract/workflow-policy.mjs) verify exact action pins in the repository. Administrator confirmation of the [repository settings](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/plans/archived/2026-07-13-ci-actions-cache-hardening.md#task-6-verify-merge-and-clean-operational-state) remains open. No settings changed.

# From a saved proposal to published knowledge

Two stock Debian exports passed the offline source checker. Independent source review rejected one and accepted the other for a disposable deployment. Both candidate Git commits preserved the cited passages and added the proposed relationship. Reading those passages determined whether publication should proceed. [Source checker](../../../../server/src/yap_server/knowledge/connection_review.py) · [Review contract](../../../specs/connection-review-package.md#review-and-later-publication)

| Export and independently displayed SHA-256 | What the reviewer found | Local decision |
| --- | --- | --- |
| [Reference only](reference-only/review-package.json), 1,900 bytes, `80b698d00671a5407795d43c6413023ce968fc2063d7ad5107ba66e4d70dd140` | “See the release decision” and “The reviewed release records the finished project” establish a reference. Neither passage says the project supplied evidence for the decision. | Declined before source deployment or staging, even though the candidate included a `human_confirmed` edge. [Comparison](reference-only/comparison.json) |
| [Directional evidence](directional/review-package.json), 1,978 bytes, `5521189182c7229f48ca092b70bb416cc39f37fe65bac172c688624e4d10c873` | The project said its offline capture tests supplied evidence for the release decision. The decision said it relied on the test results. Revision `500368b9d24c299be96b966262a5f27b2f29449e` added only the directed, `asserted` project → decision relationship. | Accepted for the fixture. Source inspection, staging and publication matched generation `fcbcf9f82fc6d58a67646d811315141658a005b6121555d35f804c6e73b76f30`. [Comparison](directional/comparison.json) |

The unprivileged owner submitted each candidate through the authenticated Curator API. In a 640 × 480 stock window the owner explicitly signed in, opened **Knowledge → Review proposals**, selected the saved proposal and chose **Export review package**. The native GTK picker wrote each file. The checksum displayed under **Saved file and checksum** matched its bytes. A local test transport carried the desktop's protected reads to the PostgreSQL-backed HTTP service, including its fresh reads before and after the picker. [Native export](../../../../desktop/src-tauri/src/knowledge_connections/review_export.rs) · [Desktop controls](../../../../desktop/src/components/knowledge/connection-proposal-panel.tsx)

A second software reviewer inspected Git ancestry, the changed lines, both quoted passages and permissions. After a positive decision, the fixture operator pinned the successor using the reviewed-source snapshot CLI. A different principal, the curator who owned the source admissions, used the documented **Knowledge → Rebuild** HTTP routes. Publication before embeddings returned 409. After embedding preparation it returned 200 and the permitted reader saw the edge and its successor Git citation. The owner without a curator role received 403 on stage, prepare embeddings and publish. A curator who did not own the admission received 404 when inspecting it. [Snapshot CLI](../../../../server/src/yap_server/knowledge/reviewed_source_snapshot.py) · [Rebuild operations](../../../specs/knowledge-rebuild.md#product-workflow)

| Later action | Observable result |
| --- | --- |
| Discard the saved proposal | Its owner received 200 on initial discard and repeat. Reopening the proposal returned 404. The published edge remained visible. |
| Withdraw the reader's access to the Decision | Git revision `18011d750628a4efc390527850042dd3e4069bc5` changed only the Decision audience. After publication the old generation returned 409. At the new generation the Decision returned 404 and the Project remained visible with zero edges. The earlier local export still matched its recorded digest. |
| Restore the earlier retained generation | The owning curator's explicit rollback returned 200. The original graph reopened without the proposed edge. |

The service ran at `0ec310c913d3fbca3853dc7684f44424774335b6` with PostgreSQL 17.11 and pgvector 0.8.7. The installed package came from `2f03fa1cef14acf3eed0376ba0abfb51e7cda20e`, SHA-256 `1716af5b04bb0dd81feb1ba7fe33caafd44530ccbcbcc758ca4195a0ac96a87b`. The source panel and native export matched the service checkout. The identities, Git content, model reviewer responses and embeddings were fixtures. The independent source reviewer evaluated these disposable records locally. Organization-owned human Git approval, enterprise identities, deployment of the reviewed revision and approved model providers remain release checks. [Seven-outcome plan](../../../plans/active/2026-10-02-yap-project-hill-climb.md#connections-remaining-governed-source-review-outcome)

## Replay the two offline comparisons

Run from the repository root with the pinned Yap server Python environment active. The two plain-text Git streams reconstruct the original and successor files. The third branch in the directional case holds the permission withdrawal. The expected JSON files contain only the checker's receipt. The source-review decisions and publication results are recorded above.

```bash
set -eu
evidence=docs/evidence/connection-review-source-check/2026-12-02-installed-lifecycle
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
compare() {
  case_dir="$evidence/$1"
  repo="$scratch/$1"
  git init -q "$repo"
  git -C "$repo" fast-import --quiet < "$case_dir/source.fi"
  git -C "$repo" worktree add -q --detach "$repo-before" proposal-source^
  git -C "$repo" worktree add -q --detach "$repo-after" proposal-source
  PYTHONPATH=server/src python -m yap_server.knowledge.connection_review \
    "$case_dir/review-package.json" --tenant-id "$2" --expected-package-sha256 "$3" \
    --bundle-root "$repo-before/knowledge" --source-revision "$(git -C "$repo-before" rev-parse HEAD)" \
    --compare-bundle "$repo-after/knowledge" "$(git -C "$repo-after" rev-parse HEAD)" > "$repo/actual.json"
  python -c 'import json,sys; assert json.load(open(sys.argv[1])) == json.load(open(sys.argv[2]))' \
    "$repo/actual.json" "$case_dir/comparison.json"
}
compare reference-only publication-api-0ab8880a12794c2c9ad7fcb17b334bdd 80b698d00671a5407795d43c6413023ce968fc2063d7ad5107ba66e4d70dd140
compare directional publication-api-d5c36c61722f43e79d827dd571452b9a 5521189182c7229f48ca092b70bb416cc39f37fe65bac172c688624e4d10c873
```

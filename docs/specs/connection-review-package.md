# Connection review package

**Owner:** Grant McNatt.

Export a saved connection proposal and its two cited excerpts for Git review. The package records a proposal. An independent reviewer approves the source change before a curator can publish it. Export and source checking shipped in PR #205. PR #253 adds the export checksum and keyboard handoff. [Integration record](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/evidence/connection-review-export/2026-10-04/integration.md) · [Checksum workflow](https://github.com/ZoOtMcNoOt/yap/pull/253)

## Export a proposal

1. Open **Knowledge → Review proposals** with a ready organization connection and knowledge browsing access. Load your saved proposals and open one. In the checksum build, **Copy proposal reference** copies its full ID. If clipboard access is unavailable, use Ctrl+C or ⌘C on the selected reference.
2. Read the rationale and both cited excerpts. In the checksum build, Tab moves through **Source 1 details**, **Source 2 details** and **Export review package…**. Enter opens the focused control.
3. Export to a new file outside Yap’s data folder. Choose a destination whose readers may access both excerpts. Yap adds `.json` when you omit the extension and preserves existing files.
4. In the checksum build, Tab from Export to **Saved file and checksum** and expand it. Choose **Copy checksum** or **Copy file path**. You can also Tab to either value and press Ctrl+C or ⌘C. Give the reviewer the file and send the checksum through a separate trusted channel.

## If export does not finish

| What you see | What to do |
| --- | --- |
| Picker cancelled, filename taken or destination rejected | If you already exported this proposal, its last saved path and checksum remain available in the checksum build. To save another copy, choose a new file outside Yap’s data folder. |
| Another read or export is active | Finish it first. Complete or cancel an open picker in its own window. |
| Evidence changed or proposal unavailable | Check the connection and reopen the proposal. |
| Export could not be confirmed | Check the chosen destination before retrying. The file may already exist. |

Yap checks access, the candidate, its citations and its generation before opening the picker and again before writing. An account or server change hides the old evidence and late results. In the checksum build, confirming discard clears the receipt even if the reply is lost. Files already exported remain at their destinations. The native writer holds the selected directory through the write so a replacement directory cannot redirect the export. [Directory checks](../evidence/export-directory-ownership/2026-10-03/verification.md)

## What is in the file

The package is UTF-8 JSON with a trailing newline and a 64 KiB limit, including serialization.

| Field | Contents |
| --- | --- |
| `schemaVersion`, `kind`, `status` | `1`, `connection-review`, `proposed` |
| `proposalId`, `generationSha256` | The proposal and generation identifiers, each 64 lowercase hexadecimal characters |
| `candidate` | `schemaVersion: 1`, `sourceConceptId`, `targetConceptId`, `relationshipType`, `rationale` |
| `sources` | Two distinct endpoints, each with a `node`, a `citation` and up to 1,024 Unicode characters of quoted `text` |

Each node records the concept ID, type, title, repository path, revision and `contentSha256` for the complete source file, including frontmatter. Each citation binds the same concept, revision and hash to a span in the parsed Markdown body. `charStart` is inclusive and `charEnd` is exclusive. Both count Unicode characters from zero. The file excludes credentials, session fingerprints (`permissionHash` and `authorizationHash`) and approval claims.

## Check the sources locally

Use a trusted checkout of the cited revision. Run the checker from the repository root with the prepared server environment. Supply absolute paths to the package and the complete OKF bundle, including its root document, concepts and permission files. Use the tenant and source-revision label from the exported generation. [Server setup](../runbooks/cloud-development.md)

```text
uv run --locked --directory server/src python -m yap_server.knowledge.connection_review "PACKAGE_PATH" --bundle-root "BUNDLE_ROOT" --tenant-id "TENANT_ID" --source-revision "CITED_REVISION" --expected-package-sha256 "EXPECTED_SHA256"
```

With the checksum build, supply the digest received separately from the exporter. The checker matches every package byte, recompiles the generation, and checks both endpoints, file hashes and quoted spans. Success exits with `0` and reports `export-and-source-matched`, the proposal ID, generation, package hash and source count. Keep the receipt with the review.

For the original checker or a package without an independent checksum, omit `--expected-package-sha256` and its value. The `source-matched` receipt covers the citations alone. Invalid files or mismatched evidence produce a short error on stderr and exit `2`. The checker reads local files without changing them. The reviewer verifies the Git revision, proposal provenance, rationale and current access separately.

## Review and later publication

Review the proposed direction and relationship against both citations at the original revision. To compare the change in a second trusted checkout, append `--compare-bundle "SECOND_BUNDLE_ROOT" "SECOND_REVISION"` to the source checker command above. Use the same tenant. The checker verifies that both concepts still contain the cited passages at their original Unicode offsets and that the second bundle contains a canonical relationship with the proposed source, target and type. A missing or moved passage needs fresh evidence. A reversed edge, another relationship type or an agent suggestion alone fails the comparison.

The receipt adds `comparedGenerationSha256` and `relationshipAuthorities`. The latter lists the distinct authorities recorded for the matching edge, such as `asserted` or `human_confirmed`. Reviewers establish Git ancestry, meaning, permissions and approval separately. The comparison works offline and leaves both checkouts untouched.

After independent Git approval, a `knowledge.curator` opens **Knowledge → Rebuild** and inspects the deployed source. Compare its generation SHA-256 with `comparedGenerationSha256` before staging. Prepare embeddings, publish the inspected generation and reopen the connection to check its target and citation. [Rebuild workflow](knowledge-rebuild.md#product-workflow) · [Publication decision](../adr/0022-google-okf-permission-safe-projections.md)

## Implementation and verification

The renderer passes proposal, generation and connection references. The native worker owns both authenticated reads, the picker and the new-file write. [Export implementation](../../desktop/src-tauri/src/knowledge_connections/review_export.rs) · [Inspection contract](knowledge-connections.md#saved-connection-inspection) · [File writer](../../desktop/src-tauri/src/atomic_text.rs)

The installer checks compare the system clipboard with the reference, saved path and SHA-256. They verify the exact file bytes after Save, Cancel and an attempted overwrite. The Windows check uses a loopback proposal fixture. The Debian source check uses the test issuer, PostgreSQL and the original Git revision. Independent approval and publication require a deployment reviewer. [Windows installer result](https://github.com/ZoOtMcNoOt/yap/actions/runs/46293622439/job/141442558241) · [Transport and file checks](../evidence/connection-review-export/2026-10-03/verification.md) · [Current desktop results](../CURRENT-STATUS.md)

# Knowledge connections

**Owner:** Grant McNatt. **Contract:** [OpenAPI](../../server/openapi/openapi.json).

Connections reads the current reviewed Postgres knowledge generation without invoking a model. It uses the existing OKF compiler, source admission, active-generation ledger and permission view. Activation still requires the existing complete projection; the explorer does not invent a corpus, vectors or approval.

| Request | Result |
| --- | --- |
| `GET /v1/knowledge/concepts?search=…` | Up to 12 authorized topics, stable concept-ID order, literal case-insensitive title search. The required search may be empty, otherwise it has at most 128 trimmed characters. |
| `GET /v1/knowledge/connections?conceptId=…&generationSha256=…` | The authorized topic and up to 16 incoming/outgoing canonical edges, at most 17 nodes. The generation must match the preceding topic view, completed source search or cited answer. |
| `GET /v1/knowledge/connection-proposals` | Complete list of up to 64 owned pending relationship references and UTC creation times; no body, query selectors or source content. |
| `GET /v1/knowledge/connection-proposal?proposalId=…` | One owned, proposed typed Curator connection with two exact source excerpts. The required reference is 64 lowercase hexadecimal characters. |
| `DELETE /v1/knowledge/connection-proposal?proposalId=…` | Idempotently discard an owned relationship proposal. No body; return a bounded disposition without source text. |

All endpoints authenticate organization identity. Source reading fixes purpose to `knowledge.read`; journal discovery and discard check ownership without granting source access. Callers cannot select a tenant, subject, agent grant, limit or purpose. Both edge endpoints must be visible before selection, limits and `hasMore`. Hidden and unknown topics share a 404; a changed generation returns 409 and requires fresh topic discovery. Empty authorized discovery returns an empty page; missing reviewed storage returns 503. Disabled service routes return 501. Other methods return 405.

Every edge carries its type, authority (`asserted`, `human_confirmed`, `derived`) and exact source path, revision and SHA-256. Paired character offsets (within the existing one-million-byte source ceiling) identify source-text links; paired nulls identify declared metadata without inventing a quote. `agent_proposed` relationships are excluded. Responses are limited to 64 KiB, with no partial result on invalid or excessive metadata. Success and failed admitted reads write content-free tool audits; application request logs omit query strings, source text and tokens. Private reverse proxies must likewise omit query strings when logging these routes.

The native bridge owns origin, bearer credentials and the main-window boundary.
Every request, including initial browsing, journal discovery and discard, requires `authorityRevision` from the
shared native `ServerConnectionSnapshot`. Its generation owner changes on
identity/configuration changes; ordinary health checks retain the revision.
Native dispatch compares it to the captured lease; publishing its result to the
UI requires that lease to remain current. This cannot undo a server write. No separate authority probe or unbound discovery is used.
Parsing rejects unknown fields, inconsistent generations, duplicate/unrelated
nodes or edges, mismatched source proof and excess bounds.

The four existing Knowledge submission commands require that same revision before
dispatch. Their views clear private drafts/results/retry references when owners
change. An unchanged owner can draft offline, with submissions disabled until
its capability is available. Pending submission/cancellation keeps the form
locked until its promise releases. See the [ownership evidence](../evidence/connection-owned-knowledge/2026-10-03-verification.md).

The UI provides topic discovery, bounded graph/list views, keyboard source inspection, copied citations, neighbor exploration and an eight-topic back path. It retains the existing four Knowledge tasks and their drafts. Changed/denied views clear old results; temporary failures can retry. Native cancellation drops the HTTP request and prevents its result from returning to the UI. Reads are read-only; dropping a request cannot undo a server write already committed. SQL has a five-second per-statement timeout and one-second lock timeout. The desktop request has a 20-second deadline and one concurrent request; the service permits two concurrent requests.

## From a search result or answer to its connections

The source number identifies a result in the order returned by **Ask a question** or **Search sources**. Where several results cite one document, **Passage 1 of 2** gives the position among the returned excerpts from that document. The arrows move focus to the previous or next excerpt in document order. Result order, open details, copy actions and drafts stay intact. This comparison stays on the device.

Only citations in the same response with the same concept, revision and content fingerprint can share these controls. The document must have at least two cited positions with distinct, nonnegative starting offsets the client can represent exactly. Otherwise the excerpts remain separately readable.

**Explore connections** requests the selected citation’s concept ID at the generation of the search result or cited answer. Only an explicit action starts a read. It uses the current native authority and sends no question, query or excerpt. The server rechecks access. The response supplies the topic title and starts the exploration path. A stale generation requires an explicit refresh. **Back to search results** or **Back to answer** restores focus to the source and preserves edits to the draft. An account change clears the handoff. When Connections is unavailable, the citation remains readable without this action.

The server copies the required `citedAnswer.generationSha256` from the verified evidence pack and checks it against that pack. The native client validates the digest and rejects a mismatch when the question specified an expected generation. Deploy the desktop and server together. Both enforce a strict answer schema.

Graph shows up to four directed relationships per page. Each has its own source action even when endpoints repeat. The arrow points from source to target. List shows all returned relationships. Paging uses the same response and clears the previous source selection. Switching views keeps the selected relationship. **Back to connection** restores focus to it.

### From a reviewed meeting to its recording

**Open original recording** requires an owner-visible reviewed capture and a unique local recording and session match. The app checks the published source and recording again on activation. A curated document with the same path alone cannot enable the action.

If the originating answer or search cites that meeting more than once, the reader keeps the original source numbers. Only passages from the same generation, concept, source revision and content fingerprint qualify. The selected citation must qualify too. A verbatim match alone cannot prove which occurrence was cited.

The owner’s `recordingSource` includes the result digest, the SHA-256 of the plain UTF-8 transcript including its final LF, and the transcript’s starting position in the document body. The result digest stays in native code. Only a verified local recording supplies the other two values to the reader. The second source read must agree with the first.

For every citation the reader verifies the entire opened transcript against that digest, subtracts the start of the transcript from the cited position in Unicode code points, and checks the exact words at that position. If verification fails, the passage stays unmarked with an explanation, even if the opened text contains only one copy of the quote. Find remains available. Text positions never establish audio time.

Switching passages pauses local Find and highlights the selected quote without another server request or automatic playback. The query stays visible. **Resume Find** or Enter in the search field restores the selected occurrence or the no-match result. Editing the query starts a new search. Clearing it discards the saved position. Closing the reader forgets this search and returns to the original opener. Back returns to the source that opened Connections.

## Copying a source citation

In **Ask a question** and **Search sources**, each returned excerpt has a **Copy source citation** action. It copies one line from that source in the current response. The concept ID and revision are JSON-quoted strings. The SHA-256 identifies the source content. The character range counts Unicode code points from zero, including the start and excluding the end.

```text
Concept: "meetings/launch-review" · Revision: "reviewed-1" · SHA-256: bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb · Characters: [60, 104)
```

**Copy source citation** places only these four fields on the clipboard. To copy the visible excerpt for a review note, open that source’s details and choose **Copy passage with citation**. The clipboard contains that excerpt exactly as returned, followed by a blank line and the same citation line. Each action uses the current response locally. If the clipboard write fails, the source card offers the chosen text for manual copying.

## Agent proposals

Governed traversal and MCP responses retain `relationship_authority`; text evidence
cannot acquire an edge authority. Agents submit connection candidates through
the existing `propose_knowledge` tool with `proposal_type: relationship`.
`proposed_content` is a JSON object with exactly these fields:

| Field | Bound |
| --- | --- |
| `schema_version` | Integer `1` |
| `source_concept_id`, `target_concept_id` | Distinct, trimmed topic IDs, at most 512 characters each |
| `relationship_type` | At most 128 ASCII nonwhitespace characters |
| `rationale` | Trimmed explanation, at most 2,000 characters |

The JSON is limited to 16,384 characters both before parsing and after canonical
escaping. Duplicate keys, extra fields and authority/canonical claims are
rejected. Exactly one citation per endpoint and `expected_generation_sha256`
are required. Storage verifies both endpoints are currently visible and that
their revisions, hashes and character spans match the active generation.
Canonical JSON and citation ordering give equivalent submissions one replay
identity. Existing stored proposal data is retained; new unstructured
relationship submissions are refused. Summary submissions retain their contract.

Candidates remain in the existing noncanonical, owner-scoped journal. Cancellation
and failed success audits roll back publication; discard is owner-scoped and
idempotent, and replay cannot resurrect a discarded candidate. This does not
implement canonical publication or expose a desktop approval action. Coordinator
summary review retains its scope.

Curator's `reviewed-connection` trigger accepts the same candidate JSON in
`reviewedContent` and exactly two `sourceCitations`. It reviews the frozen
identified source pair, returns only a propose/reject decision and rereads
current evidence before atomic journal/audit publication. Each excerpt is at
most 1,024 characters. The desktop selects indexes from a completed owned
Librarian query; native code supplies its generation and source proof and binds
both current connection leases. The responsive form exposes direction,
type/rationale, cited excerpts, cancellation/retry and a proposal reference.
See the [Curator development record](../evidence/curator-connections/2026-10-03/verification.md);
new connection reasoning requires separate model qualification.
Human connection review, publication and rebuilding remain open in the
[project goal](../plans/active/2026-10-02-yap-project-hill-climb.md).
See [configuration](../runbooks/cloud-development.md#enable-knowledge-connections-on-a-private-server)
and [verification/screens](../evidence/knowledge-connections/2026-10-03/verification.md).

## Saved connection inspection

Review proposals accepts a pasted reference or an explicit handoff from Curator's
newly created connection. The service checks the stored candidate, normalized
citations, proposal identity and inherited-policy hash, then reauthorizes both
endpoints against the current reviewed generation. Each returned source identifies
its current title, path, revision, content hash and exact cited range, with at most
1,024 Unicode characters of text. Hidden, unknown, discarded, wrong-type and
foreign-owner references share 404; owned stale generations return 409. Invalid
stored evidence or excess response size fails without returning partial text.
No model runs, canonical relationships change, or human approval is inferred.

HTTP/native candidate fields use `schemaVersion`, `sourceConceptId`,
`targetConceptId`, `relationshipType` and `rationale`; the persisted/tool candidate
JSON above retains its existing snake_case schema.

The native reader validates the reference, typed candidate, proposed status,
exactly two distinct matching endpoints and quote lengths before committing under
the current connection lease. Inspection shares the existing read deadline,
cancellation and admission limits. UI task changes preserve owned drafts; account
changes clear them and hide private evidence immediately. New handoffs cancel an
older read and wait for its completion. Same-owner offline drafts remain editable,
with remote reading disabled. See [inspection evidence](../evidence/connection-proposal-inspection/2026-10-03/verification.md).


## Export a proposal for Git review

After inspection, choose **Export review package…** to save the proposed candidate
and both exact source excerpts as a new JSON file. Native code rechecks current
access, generation and evidence after the picker; existing files stay intact.
Export preserves proposed status. See the [package contract and recovery guidance](connection-review-package.md).

## Discover saved proposals

In **Review proposals**, choose **Load saved proposals** or **Refresh saved proposals**.
The dated list belongs to the authenticated tenant and subject. Select a row to
inspect its exact sources under current permissions. Titles and source content
are returned only by inspection; an owned reference can remain discoverable after
its source access or generation changes. Such a proposal can still be discarded.
Copied references remain available under **Open a proposal reference**.

Refreshing the list closes the selected review if it was discarded in another session.
An access denial or account change also clears the reference, citations, export receipt and review actions.
After access returns, select the proposal again. A temporary outage preserves the open review for retry.
A successful refresh preserves a manually entered reference that has yet to be opened.

Discovery reads the existing journal with the same admission, timeouts and
response limit. It returns the entire owner list, up to 64 entries, in newest-first
order with reference tie-breaking. A 65th row or invalid metadata refuses the
whole response. The strict receipt has only `schemaVersion: 1` and `proposals`,
whose entries have `proposalId` and `createdAtUtc`. Content-free audits retain
only the result count and trusted owner; no graph or journal row changes.

Offline or identity changes hide the list. Cancel remains visible during both
list and source reads, and the single native slot stays occupied until completion.
A completed inspection moves focus to the visible reading pane, without taking
focus from another task. Confirmed discard removes only its row; uncertain
confirmation keeps its exact retry reference and blocks refresh, selection and
manual editing until retry resolves it. [Evidence](../evidence/saved-connection-proposals/2026-10-03/verification.md)
records actual SQL/native checks separately from browser fixtures.

## Discard a saved proposal

Choose **Discard proposal…**, then confirm or keep the suggestion in the accessible
dialog. Owners can also discard obsolete proposals without reopening sources they
can no longer read. Unknown, foreign and other-type references share 404.

Discard retains the journal, exact citations and provenance, marks the row
`discarded`, and releases one slot in the 64-pending-proposal owner limit. It commits
with a content-free success audit in the same transaction. Audit failure rolls back
the change. Repeating the reference returns the same disposition and retains the
original discard timestamp; replaying its creation cannot resurrect it. The typed
receipt contains only `schemaVersion: 1`, `proposalId`, `generationSha256` and
`status: discarded`. Published edges and the active generation stay unchanged.

The UI reports success only after a valid receipt for the current connection and
reference. It offers no write-cancellation claim while discard is pending. Lost
confirmation may mean the server already committed; retrying the same reference
confirms its disposition. Changing account or server closes the dialog, hides old
evidence and ignores delayed results. A Curator handoff arriving during discard
or after uncertain delivery waits without cancelling the write or replacing its
reference. After confirmation, an explicit action opens the queued proposal.
Opening the old proposal is disabled while its discard remains unconfirmed;
only the discard retry resolves that uncertainty. Local controls and source navigation remain
available. Canonical publication and rebuilding still use a separate review process.

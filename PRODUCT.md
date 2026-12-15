# Product

## Users

Yap serves journalists, researchers, podcasters and students who need transcripts of interviews, meetings or field recordings. Most start with files they already have. They can also start an explicit live capture for a saved session or offline dictation.

## Product Purpose

Yap targets Windows, macOS and Linux desktops. Import a recording, follow it through the durable queue on your organization's private server, then review, correct or export the verified transcript. Disconnected imports stay queued or show what blocks them. Local dictation runs on-device using Nemotron 3.5 ASR Streaming 0.6B INT8 with `sherpa-onnx`. Saved sessions can be reopened, played, copied or revealed in History. The [current status](docs/CURRENT-STATUS.md) records which workflows have passed on each desktop.

Keep the recording and transcript in view. Show model, sign-in and processing details when the user needs to act.

### Recording formats

Imported audio is normalized to mono PCM16 at 16 kHz for the server. WAV imports accept classic RIFF PCM (format tag 1) with 16-bit samples, one or two channels and rates of 8–192 kHz. WAVEX and floating-point recordings require a PCM export. The importer also supports MP3, FLAC and the following container profiles.

| Container | Supported audio |
| --- | --- |
| Ogg (.ogg, .oga, .opus) | One complete, unchained Vorbis, FLAC or Opus track. Opus supports mono or stereo using mapping family 0 and a timeline that starts at zero. Files named .opus must contain Opus. |
| WebM | Finalized audio-only recordings with one mono or stereo Opus or Vorbis track and a continuous timeline. Export a new audio file for unfinished streams, video, multiple tracks or laced packets. |
| M4A or MP4 | One mono/stereo AAC-LC track in a complete, nonfragmented container with supported presentation timing. The importer ignores video. Other codecs and complex edits need separate support. |

Additional formats are tracked on the [roadmap](docs/roadmap/ROADMAP.md). AAC distribution patent clearance remains a release decision.

### Navigation

- **Home** — hub with recent transcripts and a quick path back into work
- **Transcribe** — the workbench: drop zone, queue, progress, and live transcript preview
- **Correct** — manual source-bound transcript correction with original/corrected review and explicit revision publication
- **Knowledge** — cited search/answers and human review of proposals/conflicts
- **Settings and Help** — setup, recovery, and concise guidance

Transcript history lives on Home. Review offers copy, open, reveal and **Export text** for the original UTF-8 transcript. Export creates a new file outside Yap data and preserves existing files. If completion is unconfirmed, a file may already exist: check the destination before explicitly retrying. This guidance also applies to saved-correction exports. For recordings with verified speaker turns, **Export timed speakers** saves the original JSON projection and **Export subtitles** saves a WebVTT track. Both use the original millisecond timings. For saved corrections, **Word timings** shows and exports the original intervals when every accepted word has a unique ordered match. Other corrections retain plain-text export.

In **Home → Review**, open a speaker’s timestamp to move the player to that turn. A paused recording stays paused. If an imported recording has moved or Yap needs access again, use **Choose original recording**. Select the original WAV, even if you renamed it. Yap checks its contents locally and keeps your saved transcript open. Speaker playback supports imported mono 16 kHz PCM16 WAVs with a verified timeline, including standard files and the supported INFO-tagged layout. [Supported source and playback](docs/evidence/design-refresh/2026-12-02/product-flows.md#reconnect-the-original-audio)

In **Correct**, Scribe can suggest edits to a connected recording. **Save revision** keeps the edit alongside the original ASR transcript. History opens the latest accepted version. Choose an earlier revision to read, copy or export it offline. Yap checks the selected source and revision again after you choose a destination. [Revision selection, damaged files and recovery](docs/specs/accepted-correction-history.md)

In **Knowledge**, use **Search**, **Ask** and **Connections** to explore approved sources. The arrow keys move between tasks when a tab has focus. Wider windows show the full task names. Choose **Explore connections** beside a search result or an answer’s citation to see related topics at the same knowledge version. Check what supports each link, then use **Back to search results** or **Back to answer** to return to the passage. A saved proposal shows its direction, rationale and two cited excerpts with their source revisions. Reviewers export it for independent Git review. An authorized curator can then stage approved sources, prepare embeddings, publish a generation or restore a retained one. Drafts and pending work survive a change of tab. [Review packages](docs/specs/connection-review-package.md) · [Rebuild](docs/specs/knowledge-rebuild.md)

| Role | User-facing outcome |
| --- | --- |
| Scribe | Proposed corrections; explicitly accepted separate revision. |
| Archivist | Stage a completed server transcript for knowledge review. |
| Librarian | Retrieve permission-safe excerpts with citations. |
| Analyst | Answer using current cited evidence. |
| Student | Ask a learning question about an exact cited excerpt. |
| Curator | Create a source-bound proposal with a copyable review reference. |
| Coordinator | Assemble a review-only bundle and copy an individual proposal’s reference alongside its citations. |
| Auditor | Report source-cited findings without changing knowledge or scheduling actions. |

The native client and private server own credentials, source admission, permissions, transport and durable jobs. Local reading and setup remain available during an outage. Completed background jobs offer a review action and keep the current workspace open.

Settings keeps the organization registration editable when sign-in is unavailable. It shows whether this desktop can sign in. An explicit sign-out is remembered across restarts until the user signs in again. Help explains language choice, routing, storage, corrections, and human review. Setup can be skipped and retried before models or services are available.

**Settings → Personalization** manages preferred spellings, variants, language and sensitivity. Personal, team and organization scopes use the server’s view and edit permissions. Offline drafts stay with their account. Sign-out clears private data from the screen. The terminology contract covers retry, version conflicts, deletion and frozen snapshots. Directory administration and recognition quality by provider remain in the active queue. [Terminology contract](docs/specs/terminology-api.md) · [Model-independent terminology](docs/adr/0028-model-independent-terminology-authority.md)

The [active queue](docs/plans/active/2026-10-02-yap-project-hill-climb.md) tracks unmerged features and desktop, model and enterprise qualification. The [evidence index](docs/evidence/README.md) records tested revisions and environments. [Earlier product qualification](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/archive/implementation-evidence/product-2026-08-14.md)

## Interaction priorities

The main action follows the recording. Drop a file, see where it will run, follow progress or cancel, then read, copy or export the transcript. Show processing details when they explain a decision or a recovery step. Live capture starts explicitly. An import retains its organization-server route during an outage.

Use plain labels such as “Drop recordings” and “Transcript ready.” Product voice, visual references, responsive layout, motion and component guidance live in the [design system](DESIGN.md#overview).

## Accessibility & Inclusion

Target WCAG 2.1 AA for text contrast and interactive states. Body and label text must remain readable on warm canvas and surface backgrounds (no washed-out muted gray for operational copy).

- Respect `prefers-reduced-motion`: state feedback should crossfade or snap instead of choreographed entrance sequences.
- Keyboard paths for navigation rail, queue actions, transcript copy/export, and shipped shortcuts.
- Tooltips and accessible names on icon-only actions (remove, reveal, copy, settings).
- Native window minimum is 640×480, with a 960×700 default in `desktop/src-tauri/tauri.conf.json`. Responsive single-column browser layouts are checked down to 360px; that is layout evidence, not a smaller native-window setting. Keep controls clear at minimum size and transcript reading comfortable at 15px+ with generous line height.
- No information conveyed by color alone for queue status — pair color with label or icon.

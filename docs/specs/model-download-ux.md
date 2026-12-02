# Spec: Model Download UX

**Status:** Setup and Settings implement the local model lifecycle. Hosted Debian and Apple silicon checks ran the pinned recognizer on a licensed recording. Model redistribution approval and signed production installer qualification remain open. [Installer checks](https://github.com/ZoOtMcNoOt/yap/actions/runs/46235940432) · [Project queue](../plans/active/2026-10-02-yap-project-hill-climb.md#execution-queue)
**Scope:** User-facing lifecycle for Yap's single pinned local fallback model.

This spec improves setup/settings UX for the local Nemotron fallback without adding a local model router. The desktop still owns exactly one local audio inference path: Nemotron 3.5 ASR Streaming 0.6B INT8 through `sherpa-onnx`. Server-side model routing, batch ASR, diarization, and fusion stay out of the desktop client.

## Product Rule

Yap should make local model ownership obvious:

- Runtime never silently downloads model files.
- Installers carry no model weights; setup and settings own explicit, verified acquisition into application data.
- Setup and settings expose explicit install, cancel, verify, remove, disable, and open-folder actions.
- The UI uses short labels; docs and tooltips carry detail.
- Corrupt or partial installs fail closed. A cache marker cannot make a linked/nonregular fallback artifact ready. Installed and staged verification share an approved-size/hash-bounded regular-file reader; fallback verification observes cancellation between buffers before renewing markers.
- Explicit auxiliary-model imports copy from a bounded, no-follow regular file handle and verify approved bytes before atomic replacement. Pathname substitution cannot redirect the copy; cancellation preserves installed artifacts and cleans staging. See [native source verification](../evidence/model-lifecycle/2026-10-02-verification.md).
- Removing the model disables local fallback until the user reinstalls it.

## Meetily Reference

Use Meetily as a reference for lifecycle coverage, not architecture. Their useful pieces are:

| Meetily file | Useful reference | Why it matters |
|--------------|------------------|----------------|
| `frontend/src-tauri/src/parakeet_engine/parakeet_engine.rs:28` | `ModelStatus` | Covers missing, downloading, error, corrupt, available states. |
| `frontend/src-tauri/src/parakeet_engine/parakeet_engine.rs:38` | `DownloadProgress` | Reports bytes, percent, total MB, and speed. |
| `frontend/src-tauri/src/parakeet_engine/parakeet_engine.rs:73` | `ModelInfo` | Central status object for UI projection. |
| `frontend/src-tauri/src/parakeet_engine/parakeet_engine.rs:167` | `discover_models` | Separates status discovery from loading. |
| `frontend/src-tauri/src/parakeet_engine/parakeet_engine.rs:543` | `download_model_detailed` | Shows resumable download/progress/cancel patterns. |
| `frontend/src-tauri/src/parakeet_engine/parakeet_engine.rs:1051` | `cancel_download` | Cancels an active download and cleans state. |
| `frontend/src-tauri/src/parakeet_engine/commands.rs:379` | `parakeet_download_model` | Emits progress events to the frontend. |
| `frontend/src-tauri/src/parakeet_engine/commands.rs:467` | `parakeet_cancel_download` | Frontend command shape for cancellation. |
| `frontend/src-tauri/src/parakeet_engine/commands.rs:542` | `parakeet_delete_corrupted_model` | User recovery for bad files. |
| `frontend/src-tauri/src/parakeet_engine/commands.rs:560` | `open_parakeet_models_folder` | Opens the cache folder for inspection. |
| `frontend/src/lib/parakeet.ts` | Frontend invoke wrapper | Keeps UI calls typed and boring. |
| `frontend/src/components/ParakeetModelManager.tsx` | Settings surface | Useful control grouping; do not copy model selection. |

Do not copy Meetily's provider selector, Whisper support, Parakeet model list, or client-side GPU routing.

## Lifecycle Model

The renderer and native client share the serialized model status, size, progress and transfer rate. Settings chooses actions from that status. Rust owns the download, verification and state transitions. [Renderer contract](../../desktop/src/lib/setup-model.ts) · [Settings actions](../../desktop/src/components/settings/settings-lifecycle.ts) · [Native lifecycle](../../desktop/src-tauri/src/stt/fallback_model.rs)

## Commands And Events

Commands:

| Command | Result |
|---------|--------|
| `fallback_model_status()` | Returns `FallbackModelView`. |
| `fallback_model_install()` | Installs on a worker, emits progress and returns the terminal result. A concurrent call returns the active operation’s view. |
| `fallback_model_cancel_install()` | Requests cancellation of an active install. The worker reports its terminal result after cleanup. |
| `fallback_model_verify()` | Rehashes files, repairs verified markers, returns status. |
| `fallback_model_remove()` | Deletes model artifacts and verified markers. |
| `fallback_model_set_enabled(enabled)` | Persists enabled/disabled state. |
| `fallback_model_open_folder()` | Opens the model cache folder. |

Events:

| Event | Payload |
|-------|---------|
| `fallback-model-status` | `FallbackModelView` after status changes. |
| `fallback-model-progress` | `FallbackModelView` during download/verify. |

A download uses a temporary file. Cancellation and failed transfers clean it up. The worker checks the expected byte count and SHA-256 before publishing the file. [Verified downloader](../../desktop/src-tauri/src/stt/model/download.rs)

## UI Behavior

Settings should show one compact model section:

| State | Primary action | Secondary action | Copy |
|-------|----------------|------------------|------|
| `missing` | Install | Open folder | `Local fallback is not installed.` |
| `downloading` | Cancel | Open folder | `Downloading 42%` with the transfer rate in Mbps |
| `verifying` | None | Open folder | `Verifying files` |
| `ready` | Reinstall | Verify, Disable, Remove, Open folder | `Ready` |
| `corrupted` | Repair | Remove, Open folder | `Files failed verification.` Explain that Repair may download replacements and dictation works offline once ready. |
| `disabled` | Enable | Remove, Open folder | `Disabled` |
| `error` | Retry | Remove, Open folder | Show the recovery action for a failed attempt beside the model. Use the native error code to choose a safe explanation. |

Use existing UI primitives. Do not add a package. Destructive removal uses the existing alert dialog component.

## Failure Policy

- If any artifact hash fails, status is `corrupted`.
- If any artifact is missing, status is `missing`.
- If verification fails after download, delete the `.verified` marker and report `corrupted`.
- If the model is disabled, live fallback is blocked even when files exist.

## Out Of Scope

- No Whisper, Parakeet, Moonshine, or Cohere local model selector.
- No client-side GPU routing.
- No background auto-download.
- No server model management.
- No package-manager or monorepo tooling changes.

## Acceptance

- Settings can show missing, downloading, verifying, ready, corrupted, disabled, and error states.
- The user can install, remove, disable, enable, verify, and open the model folder.
- Progress events are visible during install or verification when those operations take noticeable time.
- Runtime live fallback refuses to start unless status is `ready` and enabled.
- Corrupt artifacts never load.
- Existing checks still pass: `pnpm test`, `pnpm build`, and `cargo test --locked --manifest-path .\desktop\src-tauri\Cargo.toml`.

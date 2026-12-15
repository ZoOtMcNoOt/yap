//! Explicit, read-only transcription of a recording already committed by this installation.
use std::{
    io::{Read, Seek},
    path::Path,
    sync::{
        atomic::{AtomicU32, Ordering},
        Arc, Mutex,
    },
};

use sha2::{Digest, Sha256};

use crate::{
    audio::{
        recording::{self, CaptureCommitManifest},
        session::{SessionId, SessionMode, SessionOrigin},
    },
    authorization,
    file_actions::export::{export_text, TranscriptExport},
    language_preferences::live_routing::live_language_configuration_for_warmup,
    live::{recordings, runtime::LiveRuntime, stream},
    media_protocol::{inspect_media_source, verify_opened_media_source, MediaSourceFingerprint},
};

const CHANGED: &str = "The saved recording could not be verified. Refresh Home and try again.";
const STOPPED: &str = "Transcription stopped. Your recording is unchanged.";

#[derive(Clone)]
struct Preview {
    id: u32,
    manifest: CaptureCommitManifest,
    identity: MediaSourceFingerprint,
    text: String,
}

#[derive(Clone, Default)]
pub(super) struct ReplayOwner {
    active: Arc<AtomicU32>,
    preview: Arc<Mutex<Option<Preview>>>,
}

struct Replay {
    active: Arc<AtomicU32>,
    id: u32,
}

impl ReplayOwner {
    fn start(&self, id: u32) -> Result<Replay, String> {
        // Serialize starting, cancelling and publishing. The decoder can still
        // poll the atomic request ID without taking this lock for every chunk.
        let mut preview = self.preview.lock().map_err(|_| STOPPED)?;
        if id == 0
            || self
                .active
                .compare_exchange(0, id, Ordering::AcqRel, Ordering::Acquire)
                .is_err()
        {
            return Err("Another saved recording is being transcribed.".into());
        }
        *preview = None;
        Ok(Replay {
            active: self.active.clone(),
            id,
        })
    }

    fn cancel(&self, id: u32) {
        let mut preview = self
            .preview
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        let _ = self
            .active
            .compare_exchange(id, 0, Ordering::AcqRel, Ordering::Acquire);
        if preview.as_ref().is_some_and(|item| item.id == id) {
            *preview = None;
        }
    }

    fn publish(&self, item: Preview) -> Result<String, String> {
        let mut preview = self.preview.lock().map_err(|_| STOPPED)?;
        if self.active.load(Ordering::Acquire) != item.id {
            return Err(STOPPED.into());
        }
        let text = item.text.clone();
        *preview = Some(item);
        Ok(text)
    }

    fn preview_text(&self, dir: &Path, id: u32) -> Result<String, String> {
        let preview = self
            .preview
            .lock()
            .map_err(|_| STOPPED)?
            .as_ref()
            .filter(|item| item.id == id)
            .cloned()
            .ok_or("This preview is no longer available. Transcribe the recording again.")?;
        if source(dir, &preview.manifest.session_id)? != preview.manifest
            || inspect_media_source(&dir.join(&preview.manifest.audio_file)).as_ref()
                != Ok(&preview.identity)
        {
            return Err(CHANGED.into());
        }
        Ok(preview.text)
    }
}

impl Drop for Replay {
    fn drop(&mut self) {
        let _ = self
            .active
            .compare_exchange(self.id, 0, Ordering::AcqRel, Ordering::Acquire);
    }
}

#[derive(serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ReplaySource {
    language: String,
    fingerprint: String,
}

fn source(dir: &Path, session: &SessionId) -> Result<CaptureCommitManifest, String> {
    let manifest = recording::saved_wav_manifest(dir, session).map_err(|_| CHANGED)?;
    if !manifest.contains_pcm_audio()
        || !manifest.session_metadata.as_ref().is_some_and(|metadata| {
            metadata.mode == SessionMode::Dictation && metadata.origin == SessionOrigin::LiveCapture
        })
    {
        return Err("Choose a dictation recorded on this device.".into());
    }
    Ok(manifest)
}

fn hex_digest(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn fingerprint(manifest: &CaptureCommitManifest) -> Result<String, String> {
    let bytes = serde_json::to_vec(manifest).map_err(|_| CHANGED)?;
    Ok(hex_digest(&Sha256::digest(bytes)))
}

#[tauri::command]
pub(super) async fn prepare_saved_dictation(
    window: tauri::WebviewWindow,
    session_id: String,
) -> Result<ReplaySource, String> {
    authorization::ensure_main(&window)?;
    let session = SessionId::new(session_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let manifest = source(&recordings::recordings_dir(), &session)?;
        let language = live_language_configuration_for_warmup()?.primary_language_bcp47;
        Ok(ReplaySource {
            language,
            fingerprint: fingerprint(&manifest)?,
        })
    })
    .await
    .map_err(|_| CHANGED)?
}

#[tauri::command]
pub(super) fn cancel_saved_dictation(
    window: tauri::WebviewWindow,
    owner: tauri::State<'_, ReplayOwner>,
    request_id: u32,
) -> Result<(), String> {
    authorization::ensure_main(&window)?;
    owner.cancel(request_id);
    Ok(())
}

#[tauri::command]
pub(super) async fn export_saved_dictation_preview(
    window: tauri::WebviewWindow,
    owner: tauri::State<'_, ReplayOwner>,
    request_id: u32,
) -> Result<TranscriptExport, String> {
    let owner = owner.inner().clone();
    export_text(
        window,
        "dictation-preview.txt",
        "Export transcript preview — choose a new file",
        move || owner.preview_text(&recordings::recordings_dir(), request_id),
    )
    .await
}

#[tauri::command]
pub(super) async fn transcribe_saved_dictation(
    window: tauri::WebviewWindow,
    owner: tauri::State<'_, ReplayOwner>,
    live_runtime: tauri::State<'_, LiveRuntime>,
    session_id: String,
    request_id: u32,
    expected: ReplaySource,
    progress: tauri::ipc::Channel<u8>,
) -> Result<String, String> {
    authorization::ensure_main(&window)?;
    let session = SessionId::new(session_id)?;
    let owner = owner.inner().clone();
    let job = owner.start(request_id)?;
    let runtime = live_runtime.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let dir = recordings::recordings_dir();
        let manifest = source(&dir, &session)?;
        if fingerprint(&manifest)? != expected.fingerprint {
            return Err(CHANGED.into());
        }
        if !crate::stt::settings::local_fallback_enabled() {
            return Err("Enable on-device dictation in Settings and try again.".into());
        }
        let active = job.active.clone();
        let cancelled = move || active.load(Ordering::Acquire) != request_id;
        let identity =
            inspect_media_source(&dir.join(&manifest.audio_file)).map_err(|_| CHANGED)?;
        let original = manifest.clone();
        let expected_identity = identity.clone();
        let text = runtime.with_replay_engine(
            &expected.language,
            cancelled,
            move |engine, interrupted| {
                let identity = feed_recording(
                    &dir,
                    &manifest,
                    interrupted,
                    |samples| {
                        engine.accept_samples(samples);
                    },
                    |percent| {
                        let _ = progress.send(percent);
                    },
                )?;
                let text = engine
                    .finish()
                    .ok_or("No words were recognized in this recording.")?;
                if identity != expected_identity
                    || source(&dir, &session)? != manifest
                    || inspect_media_source(&dir.join(&manifest.audio_file)).as_ref()
                        != Ok(&identity)
                {
                    return Err(CHANGED.into());
                }
                Ok(recordings::clean_transcript_text(&text))
            },
        )?;
        if text.is_empty() {
            return Err("No words were recognized in this recording.".into());
        }
        owner.publish(Preview {
            id: job.id,
            manifest: original,
            identity,
            text,
        })
    })
    .await
    .map_err(|_| STOPPED)?
}

fn feed_recording(
    dir: &Path,
    manifest: &CaptureCommitManifest,
    interrupted: &dyn Fn() -> bool,
    mut accept: impl FnMut(&[f32]),
    mut report: impl FnMut(u8),
) -> Result<MediaSourceFingerprint, String> {
    let path = dir.join(&manifest.audio_file);
    let identity = inspect_media_source(&path).map_err(|_| CHANGED)?;
    let mut file =
        recording::open_regular_artifact(dir, &manifest.audio_file).map_err(|_| CHANGED)?;
    verify_opened_media_source(&file, &identity).map_err(|_| CHANGED)?;
    let (mut remaining, placeholder) =
        recording::validate_recoverable_wav(&mut file, "Saved audio").map_err(|_| CHANGED)?;
    if placeholder
        || remaining == 0
        || file.metadata().map_err(|_| CHANGED)?.len() != manifest.audio_bytes
    {
        return Err(CHANGED.into());
    }
    // Hash the bytes supplied to the recognizer, including the verified Yap header.
    let mut digest = Sha256::new();
    let mut header = [0; 44];
    file.rewind()
        .and_then(|_| file.read_exact(&mut header))
        .map_err(|_| CHANGED)?;
    digest.update(header);
    let mut samples = Vec::with_capacity(stream::chunk_samples());
    let mut bytes = vec![0u8; stream::chunk_samples() * 2];
    // Zero marks a ready recognizer. Only verified input reaches the finishing
    // stage, and the channel carries no samples or tentative transcript.
    let total = remaining;
    let mut last = 0;
    report(last);
    while remaining > 0 {
        if interrupted() {
            return Err(STOPPED.into());
        }
        let size = remaining.min(bytes.len() as u64) as usize;
        let chunk = &mut bytes[..size];
        file.read_exact(chunk).map_err(|_| CHANGED)?;
        digest.update(&*chunk);
        samples.clear();
        samples.extend(
            chunk
                .as_chunks::<2>()
                .0
                .iter()
                .map(|pair| f32::from(i16::from_le_bytes(*pair)) / 32768.0),
        );
        accept(&samples);
        remaining -= size as u64;
        let percent = ((total - remaining) * 100 / total) as u8;
        if remaining > 0 && percent > last {
            report(percent);
            last = percent;
        }
    }
    if interrupted() {
        return Err(STOPPED.into());
    }
    if hex_digest(&digest.finalize()) != manifest.audio_sha256
        || verify_opened_media_source(&file, &identity).is_err()
        || inspect_media_source(&path).as_ref() != Ok(&identity)
    {
        return Err(CHANGED.into());
    }
    report(100);
    Ok(identity)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::audio::recording::StreamingRecording;
    use std::{cell::Cell, fs};

    fn recording(whole_chunks: usize) -> (tempfile::TempDir, CaptureCommitManifest) {
        let dir = tempfile::tempdir().unwrap();
        let session = SessionId::new("s-replay-test").unwrap();
        let mut recording = StreamingRecording::create(dir.path(), session.clone()).unwrap();
        let mut samples = vec![0; whole_chunks * stream::chunk_samples() * 2];
        samples.extend_from_slice(&i16::MIN.to_le_bytes());
        samples.extend_from_slice(&16384i16.to_le_bytes());
        recording.append_pcm16(&samples).unwrap();
        recording.finalize().unwrap();
        let manifest = source(dir.path(), &session).unwrap();
        (dir, manifest)
    }

    #[test]
    fn replay_keeps_the_tail_and_leaves_saved_files_unchanged() {
        let (dir, manifest) = recording(1);
        let mut chunks = vec![];
        let mut progress = vec![];
        feed_recording(
            dir.path(),
            &manifest,
            &|| false,
            |chunk| chunks.push(chunk.to_vec()),
            |percent| progress.push(percent),
        )
        .unwrap();
        assert_eq!(progress, [0, 99, 100]);
        assert_eq!(
            chunks,
            vec![vec![0.; stream::chunk_samples()], vec![-1., 0.5]]
        );
        let current = recording::read_committed_capture(dir.path(), &manifest.session_id).unwrap();
        assert_eq!(current.manifest, manifest);
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 3);
    }

    #[test]
    fn replay_progress_is_bounded_for_short_and_long_recordings() {
        for chunks in [0, 125] {
            let (dir, manifest) = recording(chunks);
            let mut progress = Vec::new();
            feed_recording(
                dir.path(),
                &manifest,
                &|| false,
                |_| {},
                |percent| progress.push(percent),
            )
            .unwrap();
            if chunks == 0 {
                assert_eq!(progress, [0, 100]);
            } else {
                assert_eq!(progress, (0..=100).collect::<Vec<_>>());
            }
        }
    }

    #[test]
    fn replay_stops_between_chunks_and_rejects_edited_audio() {
        let (dir, manifest) = recording(1);
        let calls = Cell::new(0);
        let mut progress = vec![];
        let result = feed_recording(
            dir.path(),
            &manifest,
            &|| calls.get() > 0,
            |_| calls.set(calls.get() + 1),
            |percent| progress.push(percent),
        );
        assert_eq!(result.unwrap_err(), STOPPED);
        assert_eq!(progress, [0, 99]);
        progress.clear();
        assert_eq!(calls.get(), 1);
        let wav = dir.path().join(&manifest.audio_file);
        let mut bytes = fs::read(&wav).unwrap();
        *bytes.last_mut().unwrap() ^= 1;
        fs::write(wav, bytes).unwrap();
        assert_eq!(
            feed_recording(
                dir.path(),
                &manifest,
                &|| false,
                |_| {},
                |percent| progress.push(percent)
            )
            .unwrap_err(),
            CHANGED
        );
        assert_eq!(progress, [0, 99]);
    }

    fn preview(dir: &Path, manifest: CaptureCommitManifest, id: u32) -> Preview {
        Preview {
            id,
            identity: inspect_media_source(&dir.join(&manifest.audio_file)).unwrap(),
            manifest,
            text: "Café déjà vu.".into(),
        }
    }

    #[test]
    fn only_the_open_verified_preview_can_be_exported() {
        let (dir, manifest) = recording(1);
        let owner = ReplayOwner::default();
        let job = owner.start(1).unwrap();
        assert!(owner.preview_text(dir.path(), 1).is_err());
        owner
            .publish(preview(dir.path(), manifest.clone(), 1))
            .unwrap();
        drop(job);
        assert!(owner.preview_text(dir.path(), 2).is_err());
        owner.cancel(2);
        assert_eq!(owner.preview_text(dir.path(), 1).unwrap(), "Café déjà vu.");
        fs::write(dir.path().join(&manifest.audio_file), b"changed").unwrap();
        assert_eq!(owner.preview_text(dir.path(), 1).unwrap_err(), CHANGED);
        owner.cancel(1);
        assert!(owner.preview_text(dir.path(), 1).is_err());
    }

    #[test]
    fn closing_or_replacing_a_preview_revokes_export_and_rejects_late_results() {
        let (dir, manifest) = recording(1);
        let owner = ReplayOwner::default();
        let first = owner.start(1).unwrap();
        owner.cancel(1);
        let second = owner.start(2).unwrap();
        assert!(owner
            .publish(preview(dir.path(), manifest.clone(), 1))
            .is_err());
        drop(first);
        owner
            .publish(preview(dir.path(), manifest.clone(), 2))
            .unwrap();
        drop(second);
        owner.cancel(2);
        assert!(owner.preview_text(dir.path(), 2).is_err());
        let third = owner.start(3).unwrap();
        owner.publish(preview(dir.path(), manifest, 3)).unwrap();
        drop(third);
        let _fourth = owner.start(4).unwrap();
        assert!(owner.preview_text(dir.path(), 3).is_err());
    }

    #[test]
    fn cancelled_owner_cannot_clear_a_later_request() {
        let owner = ReplayOwner::default();
        let first = owner.start(1).unwrap();
        assert!(owner.start(2).is_err());
        owner.cancel(1);
        let second = owner.start(2).unwrap();
        drop(first);
        assert_eq!(owner.active.load(Ordering::Acquire), 2);
        drop(second);
        assert!(owner.start(3).is_ok());
    }
}

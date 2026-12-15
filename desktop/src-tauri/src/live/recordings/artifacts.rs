use std::io::{Seek, SeekFrom};
use std::path::{Path, PathBuf};

use sha2::Digest;

use crate::audio::recording;
use crate::audio::results::ResultStatus;
use crate::live::transcript_segments::{
    validate_source_bound_transcript_segments, SourceBoundTranscriptSegment,
};

use super::transcripts::{
    has_valid_transcript_revision, highest_transcript_revision, is_transcript_path,
    transcript_revision_path, validated_transcript_receipt,
};

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct CommittedLiveTranscriptCorrectionSource {
    pub(crate) source_revision_sha256: String,
    pub(crate) text: String,
    pub(crate) segments: Vec<SourceBoundTranscriptSegment>,
}

pub(super) struct CommittedSessionOutput {
    pub(super) path: PathBuf,
    pub(super) transcript_status: Option<ResultStatus>,
}

pub(super) fn committed_session_output(
    dir: &Path,
    committed: &recording::CommittedCapture,
) -> CommittedSessionOutput {
    let transcript = dir.join(format!("live-{}.txt", committed.manifest.session_id));
    if let Some(receipt) = validated_transcript_receipt(
        dir,
        &committed.manifest.session_id,
        &committed.manifest.capture_sidecar_sha256,
    )
    .filter(|_| recording::is_regular_artifact(&transcript))
    {
        CommittedSessionOutput {
            path: transcript,
            transcript_status: Some(receipt.status),
        }
    } else {
        CommittedSessionOutput {
            path: dir.join(&committed.manifest.audio_file),
            transcript_status: None,
        }
    }
}

pub(crate) fn openable_live_path_from_dir(
    path: &Path,
    owned_dir: &Path,
) -> Result<PathBuf, String> {
    let committed =
        canonical_committed_live_path_from_dir(path, owned_dir, is_transcript_path(path));
    if committed.is_ok() {
        return committed;
    }
    let session_id = path
        .file_name()
        .and_then(|name| name.to_str())
        .and_then(|name| name.strip_prefix("live-")?.strip_suffix(".wav"))
        .and_then(|id| crate::audio::session::SessionId::new(id).ok());
    if let Some(id) = session_id {
        if let Some(saved) = super::recovery::saved_recovered_session(owned_dir, &id)? {
            if Path::new(&saved.source_path)
                .canonicalize()
                .is_ok_and(|saved_path| saved_path == path)
            {
                return Ok(path.to_owned());
            }
        }
    }
    committed
}

pub(crate) fn canonical_committed_live_path_from_dir(
    requested: &Path,
    owned_dir: &Path,
    require_transcript: bool,
) -> Result<PathBuf, String> {
    let owned_dir = owned_dir
        .canonicalize()
        .map_err(|_| "Yap recordings directory is unavailable.".to_string())?;
    let path = requested
        .canonicalize()
        .map_err(|_| "Yap recording is unavailable.".to_string())?;
    let invalid = "Yap recording is not a canonical committed session artifact.";
    if path.parent() != Some(owned_dir.as_path()) || !recording::is_regular_artifact(&path) {
        return Err(invalid.into());
    }
    let is_transcript = match path.extension().and_then(|extension| extension.to_str()) {
        Some("txt") => true,
        Some("wav") if !require_transcript => false,
        _ => return Err(invalid.into()),
    };
    let session_id = path
        .file_stem()
        .and_then(|stem| stem.to_str()?.strip_prefix("live-"))
        .and_then(|id| crate::audio::session::SessionId::new(id).ok())
        .ok_or(invalid)?;
    let capture = recording::read_committed_capture(&owned_dir, &session_id)
        .map_err(|_| invalid.to_string())?;
    if is_transcript {
        return has_valid_transcript_revision(
            &owned_dir,
            &session_id,
            &capture.manifest.capture_sidecar_sha256,
        )
        .then_some(path)
        .ok_or_else(|| invalid.to_string());
    }
    // A case-insensitive lookup can find a receipt that the recording catalog would skip.
    let commit_name = format!("live-{session_id}.commit.json");
    for entry in owned_dir
        .read_dir()
        .map_err(|error| format!("Failed to read live recordings: {error}"))?
    {
        let entry = entry.map_err(|error| format!("Failed to read live recording: {error}"))?;
        if entry.file_name() == std::ffi::OsStr::new(&commit_name) {
            return Ok(path);
        }
    }
    Err(invalid.into())
}

pub(crate) fn open_committed_live_transcript_from_dir(
    requested: &Path,
    owned_dir: &Path,
) -> Result<std::fs::File, String> {
    let owned_dir = owned_dir
        .canonicalize()
        .map_err(|_| "Yap recordings directory is unavailable.".to_string())?;
    let parent = requested
        .parent()
        .ok_or_else(|| "Yap recording is unavailable.".to_string())?
        .canonicalize()
        .map_err(|_| "Yap recording is unavailable.".to_string())?;
    let name = requested
        .file_name()
        .and_then(|value| value.to_str())
        .ok_or_else(|| "Yap recording is unavailable.".to_string())?;
    let invalid = "Yap recording is not a canonical committed session artifact.";
    if parent != owned_dir {
        return Err(invalid.into());
    }
    let session_id = name
        .strip_prefix("live-")
        .and_then(|stem| stem.strip_suffix(".txt"))
        .and_then(|id| crate::audio::session::SessionId::new(id).ok())
        .ok_or(invalid)?;
    let mut file = recording::open_regular_artifact(&owned_dir, name)?;
    let capture = recording::read_committed_capture(&owned_dir, &session_id)
        .map_err(|_| invalid.to_string())?;
    let receipt = validated_transcript_receipt(
        &owned_dir,
        &session_id,
        &capture.manifest.capture_sidecar_sha256,
    )
    .ok_or(invalid)?;
    if recording::sha256_open_regular_file(&mut file)? != receipt.text_sha256
        || highest_transcript_revision(&owned_dir, &session_id) != Some(receipt.revision)
    {
        return Err("Yap transcript changed after validation.".into());
    }
    file.seek(SeekFrom::Start(0))
        .map_err(|error| format!("Failed to rewind validated Yap transcript: {error}"))?;
    Ok(file)
}

pub(crate) fn read_committed_live_transcript_correction_source_from_dir(
    requested: &Path,
    owned_dir: &Path,
) -> Result<CommittedLiveTranscriptCorrectionSource, String> {
    let mut file = open_committed_live_transcript_from_dir(requested, owned_dir)?;
    let text = crate::bounded_file::read_to_string(&mut file, 2 * 1024 * 1024)
        .map_err(|error| format!("Failed to read committed Yap transcript: {error}"))?;
    let file_name = requested
        .file_name()
        .and_then(|value| value.to_str())
        .ok_or_else(|| "Yap transcript identity is invalid.".to_string())?;
    let session_id = file_name
        .strip_prefix("live-")
        .and_then(|value| value.strip_suffix(".txt"))
        .ok_or_else(|| "Yap transcript identity is invalid.".to_string())?;
    let session_id = crate::audio::session::SessionId::new(session_id.to_owned())?;
    let highest = highest_transcript_revision(owned_dir, &session_id)
        .ok_or_else(|| "Yap transcript revision is unavailable.".to_string())?;
    let revision_path = transcript_revision_path(owned_dir, &session_id, highest);
    let revision_name = revision_path
        .file_name()
        .and_then(|value| value.to_str())
        .ok_or_else(|| "Yap transcript revision identity is invalid.".to_string())?;
    let (revision_text, source_revision_sha256) =
        recording::read_and_hash_regular_artifact(owned_dir, revision_name).map_err(|error| {
            format!("Failed to read committed Yap transcript revision: {error}")
        })?;
    let revision: serde_json::Value = serde_json::from_str(&revision_text)
        .map_err(|_| "Yap transcript revision is incompatible.".to_string())?;
    let text_sha256 = sha2::Sha256::digest(text.as_bytes())
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>();
    let transcript = revision
        .get("transcript")
        .and_then(serde_json::Value::as_str)
        .ok_or_else(|| "Yap transcript revision has no finalized source text.".to_string())?;
    let expected_text_file = format!("{transcript}\n");
    let segments: Vec<SourceBoundTranscriptSegment> = match revision.get("correctionSegments") {
        Some(value) => {
            let segments: Vec<SourceBoundTranscriptSegment> = serde_json::from_value(value.clone())
                .map_err(|_| "Yap transcript correction segments are incompatible.".to_string())?;
            validate_source_bound_transcript_segments(transcript, &segments)?;
            segments
        }
        None => Vec::new(),
    };
    if revision
        .get("sessionId")
        .and_then(serde_json::Value::as_str)
        != Some(session_id.as_str())
        || revision.get("revision").and_then(serde_json::Value::as_u64) != Some(highest)
        || revision
            .get("textSha256")
            .and_then(serde_json::Value::as_str)
            != Some(text_sha256.as_str())
        || highest_transcript_revision(owned_dir, &session_id) != Some(highest)
        || text != expected_text_file
    {
        return Err("Yap transcript revision changed while it was read.".into());
    }
    Ok(CommittedLiveTranscriptCorrectionSource {
        source_revision_sha256,
        text: transcript.to_owned(),
        segments,
    })
}

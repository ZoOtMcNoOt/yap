use std::io::Write;

use time::{format_description::well_known::Rfc3339, OffsetDateTime};

use crate::audio::evidence::ModelRevision;
use crate::audio::recording::{self, PublishedTranscriptReceipt};
use crate::audio::results::{ResultAuthority, ResultStatus, TranscriptResultRevision};
use crate::live::transcript_segments::{
    bind_finalized_transcript_segments, FinalizedTranscriptSegment,
};
use crate::stt::nemotron;

pub(in crate::live::recordings) struct TranscriptRevisionPublication<'a> {
    pub(in crate::live::recordings) capture_sidecar_sha256: &'a str,
    pub(in crate::live::recordings) transcript_receipt: &'a PublishedTranscriptReceipt,
    pub(in crate::live::recordings) transcript: &'a str,
    pub(in crate::live::recordings) status: ResultStatus,
    pub(in crate::live::recordings) transcript_segments: &'a [FinalizedTranscriptSegment],
}

pub(in crate::live::recordings) fn write_transcript_revision(
    dir: &std::path::Path,
    session_id: &crate::audio::session::SessionId,
    capture_sidecar_sha256: &str,
    transcript_receipt: &PublishedTranscriptReceipt,
    transcript: &str,
    status: ResultStatus,
    transcript_segments: &[FinalizedTranscriptSegment],
) -> Result<(), String> {
    write_transcript_revision_with_barrier(
        dir,
        session_id,
        TranscriptRevisionPublication {
            capture_sidecar_sha256,
            transcript_receipt,
            transcript,
            status,
            transcript_segments,
        },
        |_| {},
    )
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(in crate::live::recordings) enum TranscriptRevisionPublicationBarrier {
    BeforePublication,
    AfterPublication,
}

pub(in crate::live::recordings) fn write_transcript_revision_with_barrier<F>(
    dir: &std::path::Path,
    session_id: &crate::audio::session::SessionId,
    publication: TranscriptRevisionPublication<'_>,
    mut publication_barrier: F,
) -> Result<(), String>
where
    F: FnMut(TranscriptRevisionPublicationBarrier),
{
    let TranscriptRevisionPublication {
        capture_sidecar_sha256,
        transcript_receipt,
        transcript,
        status,
        transcript_segments,
    } = publication;
    let revision = next_transcript_revision(dir, session_id)?;
    let model = ModelRevision::new(nemotron::MODEL_ID, nemotron::REVISION, "local")
        .map_err(|error| format!("Failed to describe local transcript model: {error}"))?;
    let result = if revision == 1 {
        TranscriptResultRevision::new(
            session_id.clone(),
            revision,
            ResultAuthority::LocalProvisional,
            capture_sidecar_sha256,
            None,
            status,
            transcript,
            Vec::new(),
            vec![model],
        )
    } else {
        let previous_name = format!("live-{session_id}.transcript.r{}.json", revision - 1);
        let (previous_text, previous_sha256) =
            recording::read_and_hash_regular_artifact(dir, &previous_name)
                .map_err(|error| format!("Failed to read prior transcript revision: {error}"))?;
        let previous: TranscriptResultRevision = serde_json::from_str(&previous_text)
            .map_err(|error| format!("Failed to parse prior transcript revision: {error}"))?;
        previous.next_revision(
            revision,
            ResultAuthority::LocalProvisional,
            capture_sidecar_sha256,
            previous_sha256,
            status,
            transcript,
            Vec::new(),
            vec![model],
        )
    }
    .map_err(|error| format!("Failed to build transcript revision: {error}"))?;
    let path = transcript_revision_path(dir, session_id, revision);
    let serialized = transcript_result_value(
        &result,
        capture_sidecar_sha256,
        transcript_receipt,
        transcript,
        transcript_segments,
    )?;
    let (staging, mut file) = create_unique_transcript_revision_staging(dir, session_id, revision)?;
    let result = (|| {
        serde_json::to_writer(&mut file, &serialized)
            .map_err(|error| format!("Failed to write transcript revision: {error}"))?;
        file.write_all(b"\n")
            .and_then(|_| file.sync_all())
            .map_err(|error| format!("Failed to finalize transcript revision staging: {error}"))?;

        publication_barrier(TranscriptRevisionPublicationBarrier::BeforePublication);
        transcript_receipt.revalidate()?;
        let published =
            recording::publish_no_replace(&staging, &path, &file, "publish transcript revision")?;
        drop(published);

        publication_barrier(TranscriptRevisionPublicationBarrier::AfterPublication);
        // A replacement after this check is external post-completion tamper; consumers still
        // hash-check the transcript against this immutable revision before selecting it.
        transcript_receipt.revalidate()
    })();
    if result.is_err() {
        recording::remove_owned_staging(&staging, &file, "publish transcript revision");
    }
    drop(file);
    result
}

pub(in crate::live::recordings) fn create_unique_transcript_revision_staging(
    dir: &std::path::Path,
    session_id: &crate::audio::session::SessionId,
    revision: u64,
) -> Result<(std::path::PathBuf, std::fs::File), String> {
    for nonce in 0..128_u64 {
        let path = dir.join(format!(
            "live-{session_id}.transcript.r{revision}.json.part-{}-{nonce}",
            std::process::id()
        ));
        match std::fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&path)
        {
            Ok(file) => return Ok((path, file)),
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(error) => {
                return Err(format!(
                    "Failed to create transcript revision staging file: {error}"
                ));
            }
        }
    }
    Err("Failed to allocate a unique transcript revision staging file".into())
}

pub(in crate::live::recordings) fn has_valid_transcript_revision(
    dir: &std::path::Path,
    session_id: &crate::audio::session::SessionId,
    capture_sidecar_sha256: &str,
) -> bool {
    validated_transcript_receipt(dir, session_id, capture_sidecar_sha256).is_some()
}

pub(in crate::live::recordings) struct ValidatedTranscriptReceipt {
    pub(in crate::live::recordings) revision: u64,
    pub(in crate::live::recordings) text_sha256: String,
    pub(in crate::live::recordings) status: ResultStatus,
}

pub(in crate::live::recordings) fn validated_transcript_receipt(
    dir: &std::path::Path,
    session_id: &crate::audio::session::SessionId,
    capture_sidecar_sha256: &str,
) -> Option<ValidatedTranscriptReceipt> {
    // Case-insensitive filesystems can open a differently named receipt. Require the
    // canonical directory entry just as the recording catalog does.
    let commit_name = format!("live-{session_id}.commit.json");
    let revision_prefix = format!("live-{session_id}.transcript.r");
    let mut has_commit = false;
    let mut highest_revision = 0;
    for entry in std::fs::read_dir(dir).ok()? {
        let name = entry.ok()?.file_name();
        let Some(name) = name.to_str() else { continue };
        has_commit |= name == commit_name;
        if let Some(revision) = revision_number(name, &revision_prefix) {
            highest_revision = highest_revision.max(revision);
        }
    }
    if !has_commit || highest_revision == 0 {
        return None;
    }
    let text_name = format!("live-{session_id}.txt");
    let (_, current_text_sha256) =
        recording::read_and_hash_regular_artifact(dir, &text_name).ok()?;
    let mut previous_hash = None;
    let mut latest_status = None;
    for revision in 1..=highest_revision {
        let revision_name = format!("live-{session_id}.transcript.r{revision}.json");
        let (revision_text, revision_hash) =
            recording::read_and_hash_regular_artifact(dir, &revision_name).ok()?;
        let result = serde_json::from_str::<TranscriptResultRevision>(&revision_text).ok()?;
        let value = serde_json::from_str::<serde_json::Value>(&revision_text).ok()?;
        let object = value.as_object()?;
        let previous_matches = match previous_hash.as_deref() {
            Some(previous_hash) => {
                object
                    .get("previousResultSha256")
                    .and_then(|value| value.as_str())
                    == Some(previous_hash)
            }
            None => {
                object.get("previousResultSha256").is_none()
                    || object
                        .get("previousResultSha256")
                        .is_some_and(serde_json::Value::is_null)
            }
        };
        if object.get("textFile").and_then(|value| value.as_str()) != Some(text_name.as_str())
            || object.get("textSha256").and_then(|value| value.as_str())
                != Some(current_text_sha256.as_str())
            || object
                .get("captureSidecarSha256")
                .and_then(|value| value.as_str())
                != Some(capture_sidecar_sha256)
            || object.get("sessionId").and_then(|value| value.as_str()) != Some(session_id.as_str())
            || object.get("revision").and_then(|value| value.as_u64()) != Some(revision)
            || !previous_matches
        {
            return None;
        }
        previous_hash = Some(revision_hash);
        latest_status = Some(result.status());
    }
    Some(ValidatedTranscriptReceipt {
        revision: highest_revision,
        text_sha256: current_text_sha256,
        status: latest_status?,
    })
}

pub(in crate::live::recordings) fn transcript_result_value(
    result: &TranscriptResultRevision,
    capture_sidecar_sha256: &str,
    transcript_receipt: &PublishedTranscriptReceipt,
    transcript: &str,
    transcript_segments: &[FinalizedTranscriptSegment],
) -> Result<serde_json::Value, String> {
    let mut value = serde_json::to_value(result)
        .map_err(|error| format!("Failed to serialize transcript revision: {error}"))?;
    let object = value
        .as_object_mut()
        .ok_or_else(|| "Transcript revision did not serialize as an object".to_string())?;
    object.insert("schemaVersion".into(), serde_json::Value::from(1u16));
    object.insert(
        "textFile".into(),
        serde_json::Value::from(transcript_receipt.file_name()),
    );
    object.insert(
        "textSha256".into(),
        serde_json::Value::from(transcript_receipt.sha256()),
    );
    object.insert(
        "modelId".into(),
        serde_json::Value::from(nemotron::MODEL_ID),
    );
    object.insert(
        "modelRevision".into(),
        serde_json::Value::from(nemotron::REVISION),
    );
    object.insert(
        "createdAtUtc".into(),
        serde_json::Value::from(
            OffsetDateTime::now_utc()
                .format(&Rfc3339)
                .map_err(|_| "Failed to format transcript revision time")?,
        ),
    );
    object.insert(
        "captureSidecarSha256".into(),
        serde_json::Value::from(capture_sidecar_sha256),
    );
    match bind_finalized_transcript_segments(transcript, transcript_segments) {
        Ok(segments) if !segments.is_empty() => {
            object.insert(
                "correctionSegments".into(),
                serde_json::to_value(segments)
                    .map_err(|error| format!("Failed to serialize correction segments: {error}"))?,
            );
        }
        Err(reason) => {
            crate::diagnostics::log(&format!("Omitted transcript correction segments: {reason}"))
        }
        Ok(_) => (),
    }
    Ok(value)
}

pub(in crate::live::recordings) fn next_transcript_revision(
    dir: &std::path::Path,
    session_id: &crate::audio::session::SessionId,
) -> Result<u64, String> {
    let prefix = format!("live-{session_id}.transcript.r");
    let mut highest = 0;
    for entry in std::fs::read_dir(dir)
        .map_err(|error| format!("Failed to read transcript revisions: {error}"))?
    {
        let entry =
            entry.map_err(|error| format!("Failed to read transcript revision: {error}"))?;
        let Some(name) = entry.file_name().to_str().map(str::to_string) else {
            continue;
        };
        if let Some(revision) = name
            .strip_prefix(&prefix)
            .and_then(|value| value.strip_suffix(".json"))
            .and_then(|value| value.parse::<u64>().ok())
        {
            highest = highest.max(revision);
        }
    }
    highest
        .checked_add(1)
        .ok_or_else(|| "Transcript revision overflowed".into())
}

pub(in crate::live::recordings) fn highest_transcript_revision(
    dir: &std::path::Path,
    session_id: &crate::audio::session::SessionId,
) -> Option<u64> {
    let prefix = format!("live-{session_id}.transcript.r");
    std::fs::read_dir(dir)
        .ok()?
        .filter_map(Result::ok)
        .filter_map(|entry| entry.file_name().to_str().map(str::to_owned))
        .filter_map(|name| revision_number(&name, &prefix))
        .filter(|revision| *revision > 0)
        .max()
}

pub(in crate::live::recordings) fn transcript_revision_path(
    dir: &std::path::Path,
    session_id: &crate::audio::session::SessionId,
    revision: u64,
) -> std::path::PathBuf {
    dir.join(format!("live-{session_id}.transcript.r{revision}.json"))
}

fn revision_number(name: &str, prefix: &str) -> Option<u64> {
    name.strip_prefix(prefix)?
        .strip_suffix(".json")?
        .parse()
        .ok()
}

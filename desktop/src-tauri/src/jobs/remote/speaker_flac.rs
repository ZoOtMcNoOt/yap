use super::{decode::OriginalFlac, preparation::captured_original_flac};
use crate::media_protocol::ChosenWavError;
use crate::server_connector::batch::{CaptureChunkReference, CreateRecordingJobRequest};
use std::{
    fs::File,
    io::Write,
    path::{Path, PathBuf},
};

fn chunk_path(directory: &Path, chunk: &CaptureChunkReference) -> PathBuf {
    let key = &chunk.replay_key;
    directory.join(format!(
        "track-1-{}-{}.pcm",
        key.sequence_start, key.sequence_end
    ))
}

pub(in crate::jobs) fn available_flac(
    result_dir: &Path,
    request: &CreateRecordingJobRequest,
) -> Option<OriginalFlac> {
    let source = captured_original_flac(result_dir, request)?;
    let directory = result_dir.parent()?;
    for chunk in &request.chunks {
        let metadata = std::fs::symlink_metadata(chunk_path(directory, chunk)).ok()?;
        if !metadata.is_file()
            || metadata.len() != chunk.content_identity.byte_length
            || chunk.replay_key.track_id != "track-1"
        {
            return None;
        }
    }
    Some(source)
}

/// The digest of the finished unpadded WAV is checked before the file becomes reachable.
pub(in crate::jobs) fn write_flac_playback(
    file: &mut File,
    result_dir: &Path,
    request: &CreateRecordingJobRequest,
    samples: u64,
) -> Result<(), ChosenWavError> {
    let directory = result_dir.parent().ok_or(ChosenWavError::Unavailable)?;
    let spool = directory.parent().ok_or(ChosenWavError::Unavailable)?;
    let mut remaining = samples.checked_mul(2).ok_or(ChosenWavError::Unavailable)?;
    crate::audio::recording::write_wav_header(file, remaining)
        .map_err(|_| ChosenWavError::Retryable)?;
    let mut sequence = 0;
    for chunk in &request.chunks {
        if chunk.replay_key.sequence_start != sequence || chunk.replay_key.track_id != "track-1" {
            return Err(ChosenWavError::Unavailable);
        }
        let body = super::read_prepared_chunk(&chunk_path(directory, chunk), spool, chunk)
            .map_err(|_| ChosenWavError::Unavailable)?;
        let n = (body.len() as u64).min(remaining) as usize;
        if body[n..].iter().any(|b| *b != 0) || body.len() - n > 30 {
            return Err(ChosenWavError::Unavailable);
        }
        file.write_all(&body[..n])
            .map_err(|_| ChosenWavError::Retryable)?;
        remaining -= n as u64;
        sequence = chunk
            .replay_key
            .sequence_end
            .checked_add(1)
            .ok_or(ChosenWavError::Unavailable)?;
    }
    let normalization = request
        .preprocessing_evidence
        .as_ref()
        .ok_or(ChosenWavError::Unavailable)?
        .normalization();
    if remaining != 0 || sequence != normalization.output_sample_count() {
        return Err(ChosenWavError::Unavailable);
    }
    Ok(())
}

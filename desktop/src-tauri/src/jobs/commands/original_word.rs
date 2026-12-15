//! Seek only within the original, source-bound WAV of a completed batch job.
use super::{catalog::SourceBoundPublishedResult, RecordingJobs};
use crate::{
    jobs::{remote, RecordingJobStatus, RecordingRoute, SessionOrigin},
    media_protocol::MediaOwner,
};

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct OriginalWordPosition {
    pub(super) source_result_sha256: String,
    pub(super) verified_playback_path: String,
    pub(super) duration_samples: u64,
    pub(super) word_index: u64,
    pub(super) word: String,
    pub(super) start_sample: u64,
    pub(super) end_sample: u64,
}

impl RecordingJobs {
    pub(super) fn original_word_source(
        &self,
        session_id: &str,
        output_path: &str,
        result_sha256: &str,
    ) -> Option<SourceBoundPublishedResult> {
        let record = self
            .ledger()
            .find_published_remote_job_by_output(output_path)
            .ok()??;
        if record.route != Some(RecordingRoute::ServerBatch)
            || record.status != RecordingJobStatus::Complete
            || record.session_origin != SessionOrigin::ImportedFile
        {
            return None;
        }
        let source = self.load_source_bound_published_result(&record).ok()?;
        let result = &source.bundle.result;
        if result.session_id != session_id
            || source.bundle.result_sha256 != result_sha256
            || result.speaker_result_sha256.is_some()
            || result.aligned_words.is_empty()
            || !source
                .request
                .preprocessing_evidence
                .as_ref()?
                .normalization()
                .is_original_wav()
        {
            return None;
        }
        let bytes =
            remote::stored_capture_source_bytes(&source.bundle.result_directory, &source.request)?;
        remote::matches_playable_capture_manifest(&source.request, bytes).then_some(source)
    }

    pub(crate) fn original_word_position(
        &self,
        session_id: &str,
        output_path: &str,
        result_sha256: &str,
        playback_path: &str,
        word_index: u32,
        media: &MediaOwner,
    ) -> Option<OriginalWordPosition> {
        // Even a cached WAV proof needs a current ledger, manifest and result.
        let source = self.original_word_source(session_id, output_path, result_sha256)?;
        let word = source
            .bundle
            .result
            .aligned_words
            .get(word_index as usize)?;
        let normalization = source
            .request
            .preprocessing_evidence
            .as_ref()?
            .normalization();
        let duration_samples = normalization.source_sample_count();
        // The final millisecond can end just beyond the final real PCM frame.
        let start_sample = word.start_ms.checked_mul(16)?;
        let end_sample = word.end_ms.checked_mul(16)?.min(duration_samples);
        if word.word_index != u64::from(word_index) || start_sample >= end_sample {
            return None;
        }
        let binding = crate::media_protocol::SpeakerPlaybackBinding {
            session_id: session_id.to_owned(),
            output_path: output_path.to_owned(),
            result_sha256: result_sha256.to_owned(),
        };
        let length = media.current_chosen_wav_length(
            playback_path,
            &binding,
            normalization.stage_input_sha256(),
        )?;
        if !remote::matches_playable_capture_manifest(&source.request, length) {
            return None;
        }
        Some(OriginalWordPosition {
            source_result_sha256: source.bundle.result_sha256,
            verified_playback_path: playback_path.to_owned(),
            duration_samples,
            word_index: word.word_index,
            word: word.text.clone(),
            start_sample,
            end_sample,
        })
    }
}

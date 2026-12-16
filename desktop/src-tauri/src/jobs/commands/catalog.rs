use super::super::remote;
use super::{
    ArchivistIngestionSource, JobCommandError, PublishedRemoteTranscriptCatalog,
    PublishedRemoteTranscriptSummary, PublishedSpeakerTranscript, PublishedSpeakerTranscriptTurn,
    RecordingJobs, SpeakerPlaybackChoice, SpeakerPlaybackTimeline, SpeakerTranscriptDetail,
    TranscriptLanguageStatus, TranscriptResultSummary, TranscriptTimingStatus,
};
use crate::{
    jobs::{LanguageLabelReview, RecordingJobRecord, RecordingJobStatus, RecordingRoute},
    server_connector::batch::{
        validate_speaker_result_for_recording, validate_transcript_result_for_recording,
        AlignmentStatus, AnonymousSpeakerAttribution, CreateRecordingJobRequest,
        SpeakerResultRevision, TranscriptResultRevision,
    },
};

pub(super) struct SourceBoundPublishedResult {
    pub(super) bundle: remote::PublishedRemoteResultBundle,
    pub(super) request: CreateRecordingJobRequest,
    source_path: std::path::PathBuf,
}

fn summarize_result(
    result: &TranscriptResultRevision,
    language_review: Option<&LanguageLabelReview>,
) -> Result<TranscriptResultSummary, ()> {
    let language = result.language.as_ref().ok_or(())?;
    let language_status = if language.language_bcp47 == "und" {
        let review = language_review.ok_or(())?;
        if review.review_required_count > 0 {
            TranscriptLanguageStatus::UnknownSegments
        } else {
            TranscriptLanguageStatus::Dynamic
        }
    } else {
        TranscriptLanguageStatus::Fixed
    };
    let timing_status = match result.alignment.status {
        AlignmentStatus::Available => TranscriptTimingStatus::Available,
        AlignmentStatus::Unavailable => TranscriptTimingStatus::Unavailable,
    };
    Ok(TranscriptResultSummary {
        language_bcp47: language.language_bcp47.clone(),
        language_status,
        timing_status,
        active_language_correction_count: language_review
            .map(|review| review.active_correction_count),
        language_review_required_count: language_review.map(|review| review.review_required_count),
    })
}

#[derive(PartialEq, Eq)]
struct OriginalPlayback {
    flac: Option<remote::OriginalFlac>,
    duration_samples: u64,
    byte_length: u64,
    sha256: String,
}

impl OriginalPlayback {
    fn extension(&self) -> &'static str {
        if self.flac.is_some() {
            "flac"
        } else {
            "wav"
        }
    }
}

impl From<crate::media_protocol::ChosenWavError> for SpeakerPlaybackChoice {
    fn from(error: crate::media_protocol::ChosenWavError) -> Self {
        use crate::media_protocol::ChosenWavError;
        match error {
            ChosenWavError::Mismatch => Self::Mismatch,
            ChosenWavError::Retryable => Self::Retryable,
            ChosenWavError::Unavailable => Self::Unavailable,
        }
    }
}

impl SourceBoundPublishedResult {
    fn selectable_playback(
        &self,
    ) -> Result<OriginalPlayback, crate::media_protocol::ChosenWavError> {
        use crate::media_protocol::ChosenWavError;
        let normalization = self
            .request
            .preprocessing_evidence
            .as_ref()
            .ok_or(ChosenWavError::Unavailable)?
            .normalization();
        let samples = normalization.source_sample_count();
        if !normalization.is_original_wav() {
            let flac = remote::available_flac(&self.bundle.result_directory, &self.request)
                .ok_or(ChosenWavError::Unavailable)?;
            return Ok(OriginalPlayback {
                byte_length: flac.byte_length,
                flac: Some(flac),
                duration_samples: samples,
                sha256: normalization.stage_input_sha256().to_owned(),
            });
        }
        let plain_length = samples
            .checked_mul(2)
            .and_then(|bytes| bytes.checked_add(44))
            .ok_or(ChosenWavError::Unavailable)?;
        let length = if remote::matches_playable_capture_manifest(&self.request, plain_length) {
            plain_length
        } else {
            let length =
                remote::stored_capture_source_bytes(&self.bundle.result_directory, &self.request)
                    .ok_or(ChosenWavError::Retryable)?;
            if !remote::matches_playable_capture_manifest(&self.request, length) {
                return Err(ChosenWavError::Unavailable);
            }
            length
        };
        Ok(OriginalPlayback {
            flac: None,
            duration_samples: samples,
            byte_length: length,
            sha256: normalization.stage_input_sha256().to_owned(),
        })
    }
}

impl RecordingJobs {
    pub(crate) fn reviewed_recording(
        &self,
        origin: &str,
        server_job_id: &str,
        result_sha256: &str,
    ) -> Option<super::ReviewedRecording> {
        let recording_id = self
            .ledger()
            .recording_for_server_job(origin, server_job_id)
            .ok()??;
        let source = self.archivist_ingestion_source(&recording_id).ok()?;
        (source.server_base_url == origin
            && source.server_job_id == server_job_id
            && source.result_sha256 == result_sha256)
            .then_some(super::ReviewedRecording {
                recording_id,
                session_id: source.session_id,
            })
    }

    pub(crate) fn archivist_ingestion_source(
        &self,
        job_id: &str,
    ) -> Result<ArchivistIngestionSource, String> {
        let record = self
            .ledger()
            .get_job(job_id)
            .map_err(|_| "The recording job ledger is unavailable.".to_string())?
            .ok_or_else(|| "The selected recording no longer exists.".to_string())?;
        if !matches!(
            (record.route, record.status),
            (
                Some(RecordingRoute::ServerBatch),
                RecordingJobStatus::Complete | RecordingJobStatus::Partial
            )
        ) {
            return Err(
                "Only a finished organization-server transcript can be staged for knowledge."
                    .into(),
            );
        }
        let published = self
            .load_source_bound_published_result(&record)
            .map_err(|_| "The selected server transcript is no longer source-bound.".to_string())?;
        let prepared = self
            .ledger()
            .get_prepared_remote_job(job_id)
            .map_err(|_| "The recording job ledger is unavailable.".to_string())?
            .ok_or_else(|| "The selected server transcript has no remote identity.".to_string())?;
        let server_job_id = prepared.server_job_id.ok_or_else(|| {
            "The selected server transcript has no server job identity.".to_string()
        })?;
        let server_base_url = prepared
            .server_base_url
            .ok_or_else(|| "The selected server transcript has no server origin.".to_string())?;
        Ok(ArchivistIngestionSource {
            session_id: published.bundle.result.session_id.clone(),
            server_job_id,
            server_base_url,
            result_sha256: published
                .bundle
                .result
                .reviewed_result_sha256()
                .ok_or_else(|| {
                    "The reviewed transcript identity could not be verified.".to_string()
                })?,
        })
    }

    pub(crate) fn published_remote_transcript_catalog(
        &self,
    ) -> Result<PublishedRemoteTranscriptCatalog, JobCommandError> {
        let mut sessions = Vec::new();
        let mut omitted_invalid_result = false;
        for record in self.ledger().list_jobs()?.into_iter().filter(|record| {
            matches!(
                record.status,
                RecordingJobStatus::Complete | RecordingJobStatus::Partial
            ) && record.route == Some(RecordingRoute::ServerBatch)
        }) {
            let verified = (|| {
                let published = self.load_source_bound_published_result(&record)?;
                let output_path = record.output_path.as_deref().ok_or(())?;
                let language_review = (published
                    .bundle
                    .result
                    .language
                    .as_ref()
                    .is_some_and(|language| language.language_bcp47 == "und"))
                .then(|| {
                    remote::read_language_label_review(output_path, self.remote_jobs_directory())
                })
                .transpose()
                .map_err(|_| ())?;
                let result_summary =
                    summarize_result(&published.bundle.result, language_review.as_ref())?;
                let speaker_transcript_available =
                    published.bundle.result.requires_speaker_result();
                Ok(PublishedRemoteTranscriptSummary {
                    recording_id: record.job_id.clone(),
                    session_id: published.bundle.result.session_id,
                    name: record.display_name.clone(),
                    source_path: published.source_path.display().to_string(),
                    output_path: output_path.display().to_string(),
                    created_at_ms: record.updated_at_ms,
                    speaker_transcript_available,
                    result_summary,
                    warning: (record.status == RecordingJobStatus::Partial).then(|| {
                        "Speaker attribution may be incomplete because the server reached a model capacity boundary."
                            .into()
                    }),
                })
            })();
            match verified {
                Ok(session) => sessions.push(session),
                Err(()) => omitted_invalid_result = true,
            }
        }
        sessions.sort_by(|left, right| {
            right
                .created_at_ms
                .cmp(&left.created_at_ms)
                .then_with(|| left.session_id.cmp(&right.session_id))
        });
        Ok(PublishedRemoteTranscriptCatalog {
            sessions,
            maintenance_warnings: if omitted_invalid_result {
                vec!["A saved private-server transcript could not be verified and was omitted from history.".into()]
            } else {
                Vec::new()
            },
        })
    }

    pub(crate) fn published_speaker_transcript(
        &self,
        session_id: &str,
        output_path: &str,
    ) -> Result<Option<PublishedSpeakerTranscript>, JobCommandError> {
        Ok(self
            .speaker_transcript_detail(session_id, output_path)?
            .map(|detail| detail.transcript))
    }

    pub(crate) fn speaker_transcript_detail(
        &self,
        session_id: &str,
        output_path: &str,
    ) -> Result<Option<SpeakerTranscriptDetail>, JobCommandError> {
        let Some((published, speaker_result)) =
            self.load_speaker_source(session_id, output_path)?
        else {
            return Ok(None);
        };
        let turns = speaker_result
            .speaker_turns
            .into_iter()
            .map(|turn| {
                let speaker_id = match turn.attribution {
                    AnonymousSpeakerAttribution::SessionSpeaker { session_speaker_id } => {
                        Some(session_speaker_id)
                    }
                    AnonymousSpeakerAttribution::Unknown => None,
                };
                PublishedSpeakerTranscriptTurn {
                    turn_id: turn.turn_id,
                    speaker_id,
                    start_ms: turn.start_ms,
                    end_ms: turn.end_ms,
                    text: turn.text,
                    overlap_group_id: turn.overlap_group_id,
                }
            })
            .collect();
        let format = published
            .selectable_playback()
            .ok()
            .map(|original| original.extension());
        Ok(Some(SpeakerTranscriptDetail {
            can_choose_playback_file: format.is_some(),
            playback_file_format: format,
            transcript: PublishedSpeakerTranscript {
                session_id: published.bundle.result.session_id,
                source_result_sha256: published.bundle.result_sha256,
                turns,
            },
        }))
    }

    fn load_speaker_source(
        &self,
        session_id: &str,
        output_path: &str,
    ) -> Result<Option<(SourceBoundPublishedResult, SpeakerResultRevision)>, JobCommandError> {
        let Some(record) = self
            .ledger()
            .find_published_remote_job_by_output(output_path)?
        else {
            return Ok(None);
        };
        let published = self
            .load_source_bound_published_result(&record)
            .map_err(|()| {
                command_error(
                    "SPEAKER_TRANSCRIPT_INVALID",
                    "The saved speaker transcript could not be verified.",
                )
            })?;
        if published.bundle.result.session_id != session_id {
            return Ok(None);
        }
        let Some(speaker_result) = published.bundle.load_speaker_result().map_err(|_| {
            command_error(
                "SPEAKER_TRANSCRIPT_INVALID",
                "The saved speaker transcript could not be verified.",
            )
        })?
        else {
            return Ok(None);
        };
        validate_speaker_result_for_recording(
            &speaker_result,
            &published.bundle.result,
            &published.request,
        )
        .map_err(|_| {
            command_error(
                "SPEAKER_TRANSCRIPT_INVALID",
                "The saved speaker transcript conflicts with its source recording.",
            )
        })?;
        Ok(Some((published, speaker_result)))
    }

    pub(crate) fn choose_original_playback(
        &self,
        binding: crate::media_protocol::SpeakerPlaybackBinding,
        pick: impl FnOnce(&'static str) -> Result<Option<std::path::PathBuf>, ()>,
        media: &crate::media_protocol::MediaOwner,
    ) -> SpeakerPlaybackChoice {
        use crate::media_protocol::ChosenWavError;
        let current = || {
            self.load_speaker_source(&binding.session_id, &binding.output_path)
                .map_err(|_| ChosenWavError::Retryable)?
                .map(|(published, _)| published)
                .or_else(|| {
                    self.original_word_source(
                        &binding.session_id,
                        &binding.output_path,
                        &binding.result_sha256,
                    )
                })
                .filter(|published| published.bundle.result_sha256 == binding.result_sha256)
                .ok_or(ChosenWavError::Unavailable)?
                .selectable_playback()
        };
        let original = match current() {
            Ok(original) => original,
            Err(error) => return error.into(),
        };
        let selected = match pick(original.extension()) {
            Ok(Some(path)) => path,
            Ok(None) => return SpeakerPlaybackChoice::Cancelled,
            Err(()) => return SpeakerPlaybackChoice::Retryable,
        };
        let still_current = || {
            if current()? == original {
                Ok(())
            } else {
                Err(ChosenWavError::Unavailable)
            }
        };
        if let Err(error) = still_current() {
            return error.into();
        }
        let admitted = if let Some(flac) = original.flac.as_ref() {
            media.admit_chosen_flac(
                &selected,
                binding.clone(),
                crate::media_protocol::FlacPlaybackEvidence {
                    original_byte_length: flac.byte_length,
                    original_sha256: &flac.sha256,
                    duration_samples: original.duration_samples,
                    wav_sha256: &original.sha256,
                },
                |file| {
                    let (published, _) = self
                        .load_speaker_source(&binding.session_id, &binding.output_path)
                        .map_err(|_| ChosenWavError::Retryable)?
                        .ok_or(ChosenWavError::Unavailable)?;
                    if published.bundle.result_sha256 != binding.result_sha256 {
                        return Err(ChosenWavError::Unavailable);
                    }
                    remote::write_flac_playback(
                        file,
                        &published.bundle.result_directory,
                        &published.request,
                        original.duration_samples,
                    )
                },
                still_current,
            )
        } else {
            media.admit_chosen_wav(
                &selected,
                binding.clone(),
                original.byte_length,
                original.duration_samples,
                &original.sha256,
                still_current,
            )
        };
        match admitted {
            Ok(verified_playback_path) => SpeakerPlaybackChoice::Ready {
                timeline: SpeakerPlaybackTimeline {
                    source_result_sha256: binding.result_sha256,
                    duration_samples: original.duration_samples,
                    verified_playback_path,
                },
            },
            Err(error) => error.into(),
        }
    }

    pub(crate) fn speaker_playback_timeline(
        &self,
        session_id: &str,
        output_path: &str,
        result_sha256: &str,
        playback_path: &str,
        media: &crate::media_protocol::MediaOwner,
    ) -> Result<Option<SpeakerPlaybackTimeline>, JobCommandError> {
        let Some((published, _)) = self.load_speaker_source(session_id, output_path)? else {
            return Ok(None);
        };
        if published.bundle.result_sha256 != result_sha256 {
            return Ok(None);
        }
        let request = &published.request;
        let Some(preprocessing) = request.preprocessing_evidence.as_ref() else {
            return Ok(None);
        };
        let normalization = preprocessing.normalization();
        let binding = crate::media_protocol::SpeakerPlaybackBinding {
            session_id: session_id.to_owned(),
            output_path: output_path.to_owned(),
            result_sha256: result_sha256.to_owned(),
        };
        let verified_playback_path = if media
            .current_chosen_wav_length(playback_path, &binding, normalization.stage_input_sha256())
            .is_some_and(|length| {
                if normalization.is_original_wav() {
                    remote::matches_playable_capture_manifest(request, length)
                } else {
                    normalization
                        .source_sample_count()
                        .checked_mul(2)
                        .and_then(|n| n.checked_add(44))
                        == Some(length)
                        && remote::available_flac(&published.bundle.result_directory, request)
                            .is_some()
                }
            }) {
            playback_path.to_owned()
        } else if !normalization.is_original_wav() {
            return Ok(None);
        } else if let Some(verified) = media.verify_wav_timeline(
            playback_path,
            &published.source_path,
            normalization.stage_input_sha256(),
            normalization.source_sample_count(),
            |length| remote::matches_playable_capture_manifest(request, length),
            || {
                self.load_speaker_source(session_id, output_path)
                    .ok()
                    .flatten()
                    .is_some_and(|(current, _)| {
                        current.bundle.result_sha256 == result_sha256
                            && current.source_path == published.source_path
                    })
            },
        ) {
            verified
        } else {
            return Ok(None);
        };
        Ok(Some(SpeakerPlaybackTimeline {
            source_result_sha256: published.bundle.result_sha256,
            duration_samples: normalization.source_sample_count(),
            verified_playback_path,
        }))
    }

    pub(super) fn load_source_bound_published_result(
        &self,
        record: &RecordingJobRecord,
    ) -> Result<SourceBoundPublishedResult, ()> {
        let output_path = record.output_path.as_deref().ok_or(())?;
        let source_path = record.source_path.as_deref().ok_or(())?;
        let prepared = self
            .ledger()
            .get_prepared_remote_job(&record.job_id)
            .map_err(|_| ())?
            .ok_or(())?;
        let request = CreateRecordingJobRequest::decode_persisted(&prepared.create_request_json)
            .map_err(|_| ())?;
        let bundle =
            remote::read_published_remote_result_bundle(output_path, self.remote_jobs_directory())
                .map_err(|_| ())?;
        validate_transcript_result_for_recording(&bundle.result, &request).map_err(|_| ())?;
        if bundle.result.status != record.status.as_db()
            || prepared.capture_manifest_sha256 != request.capture_manifest.sha256
            || record.capture_manifest_sha256.as_deref()
                != Some(request.capture_manifest.sha256.as_str())
        {
            return Err(());
        }
        Ok(SourceBoundPublishedResult {
            bundle,
            request,
            source_path: source_path.to_path_buf(),
        })
    }
}

fn command_error(code: &str, message: &str) -> JobCommandError {
    JobCommandError {
        code: code.into(),
        message: message.into(),
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn result_with(
        language: serde_json::Value,
        segments: serde_json::Value,
    ) -> TranscriptResultRevision {
        serde_json::from_value(json!({
            "sessionId": "session-1",
            "revision": 1,
            "authority": "server_authoritative",
            "createdAtUtc": "2026-07-18T00:00:00Z",
            "captureManifestSha256": "a".repeat(64),
            "previousResultSha256": null,
            "status": "complete",
            "language": language,
            "transcript": "bonjour hello",
            "languageSegments": segments,
            "alignment": {
                "status": "unavailable",
                "reason": "ALIGNMENT_PROVIDER_UNSUPPORTED",
                "componentRevision": "cohere-attention-alignment-candidate-v1"
            },
            "alignedWords": [],
            "modelProvenance": []
        }))
        .expect("summary fixture must decode")
    }

    #[test]
    fn summary_exposes_dynamic_unknown_segments_and_unavailable_timing() {
        let result = result_with(
            json!({ "languageBcp47": "und", "confidence": null }),
            json!([
                {
                    "index": 0,
                    "sourceSpanIndex": 0,
                    "text": "bonjour",
                    "status": "detected",
                    "languageBcp47": "fr-FR",
                    "rawLanguageTag": "fr-FR",
                    "reason": null
                },
                {
                    "index": 1,
                    "sourceSpanIndex": 0,
                    "text": "hello",
                    "status": "unknown",
                    "languageBcp47": null,
                    "rawLanguageTag": null,
                    "reason": "MISSING_LANGUAGE_TAG"
                }
            ]),
        );

        assert_eq!(
            summarize_result(
                &result,
                Some(&LanguageLabelReview {
                    schema_version: 1,
                    session_id: "session-1".into(),
                    source_result_sha256: "a".repeat(64),
                    revision: 0,
                    active_correction_count: 0,
                    review_required_count: 1,
                    segments: Vec::new(),
                })
            ),
            Ok(TranscriptResultSummary {
                language_bcp47: "und".into(),
                language_status: TranscriptLanguageStatus::UnknownSegments,
                timing_status: TranscriptTimingStatus::Unavailable,
                active_language_correction_count: Some(0),
                language_review_required_count: Some(1),
            })
        );
    }

    #[test]
    fn summary_promotes_reviewed_dynamic_labels_without_hiding_correction_count() {
        let result = result_with(
            json!({ "languageBcp47": "und", "confidence": null }),
            json!([{
                "index": 0,
                "sourceSpanIndex": 0,
                "text": "bonjour",
                "status": "unknown",
                "languageBcp47": null,
                "rawLanguageTag": null,
                "reason": "MISSING_LANGUAGE_TAG"
            }]),
        );
        let review = LanguageLabelReview {
            schema_version: 1,
            session_id: "session-1".into(),
            source_result_sha256: "a".repeat(64),
            revision: 1,
            active_correction_count: 1,
            review_required_count: 0,
            segments: Vec::new(),
        };

        assert_eq!(
            summarize_result(&result, Some(&review)),
            Ok(TranscriptResultSummary {
                language_bcp47: "und".into(),
                language_status: TranscriptLanguageStatus::Dynamic,
                timing_status: TranscriptTimingStatus::Unavailable,
                active_language_correction_count: Some(1),
                language_review_required_count: Some(0),
            })
        );
    }
}

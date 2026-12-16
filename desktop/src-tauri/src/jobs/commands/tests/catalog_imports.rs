use super::*;

#[test]
fn projection_failure_after_a_durable_import_commit_still_notifies() {
    let notified = Cell::new(false);

    let result = notify_after_durable_import_commit(
        Ok::<_, JobCommandError>(()),
        |_| Err::<(), _>(command_error("INJECTED_FAILURE", "injected")),
        || notified.set(true),
    );

    assert_eq!(result.unwrap_err().code, "INJECTED_FAILURE");
    assert!(notified.get());
}

#[test]
fn failure_before_a_durable_import_commit_does_not_notify() {
    let notified = Cell::new(false);

    let result = notify_after_durable_import_commit(
        Err::<(), _>(command_error("INJECTED_FAILURE", "injected")),
        |_| Ok(()),
        || notified.set(true),
    );

    assert_eq!(result.unwrap_err().code, "INJECTED_FAILURE");
    assert!(!notified.get());
}

#[test]
fn mutation_adapter_notifies_even_when_the_operation_returns_an_error() {
    let notified = Cell::new(false);

    let result = mutate_then_notify(
        || Err::<(), _>(command_error("INJECTED_FAILURE", "injected")),
        || notified.set(true),
    );

    assert_eq!(result.unwrap_err().code, "INJECTED_FAILURE");
    assert!(notified.get());
}

#[test]
fn durable_import_retains_picker_proof_but_stays_non_runnable_until_projection() {
    let dir = temp_dir("accepted-before-source-authority");
    let source = dir.join("meeting.wav");
    fs::write(&source, b"RIFF-command-fixture").unwrap();
    let jobs = RecordingJobs::from_ledger(JobLedger::open_in_memory().unwrap(), &dir);
    let media = MediaOwner::new();
    let decision = crate::jobs::RecordingLanguageDecision::primary("en-US".into()).unwrap();
    let binding = crate::jobs::AsrCatalogBinding::for_test();

    let prepared = jobs.prepare_imports(vec![source.clone()]).unwrap();
    let committed = jobs
        .commit_prepared_imports(prepared, 1_000, decision, &binding)
        .unwrap();
    let staged = jobs.ledger().list_recoverable_jobs().unwrap();
    assert_eq!(staged.len(), 1);
    assert_eq!(staged[0].status, RecordingJobStatus::Accepted);
    assert!(
        jobs.selection_registry_path.is_file(),
        "durable staging must retain native picker proof before the Accepted row exists"
    );
    assert!(
        !jobs.registry_path.exists(),
        "active playback authority must wait for projection"
    );
    assert_eq!(media.active_admission_count_for_test(), 0);

    let projected = jobs
        .project_committed_imports(&media, committed, 1_001)
        .unwrap();
    assert_eq!(projected[0].status, RecordingJobStatus::Preflighting);
    assert!(projected[0].playback_path.is_some());
    assert!(jobs.selection_registry_path.is_file());

    drop(media);
    drop(jobs);
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn snapshot_recovers_an_interrupted_import_only_from_retained_picker_proof() {
    let dir = temp_dir("recover-accepted-source-authority");
    let source = dir.join("meeting.wav");
    fs::write(&source, b"RIFF-command-fixture").unwrap();
    let jobs = RecordingJobs::from_ledger(JobLedger::open_in_memory().unwrap(), &dir);
    let media = MediaOwner::new();
    let decision = crate::jobs::RecordingLanguageDecision::primary("en-US".into()).unwrap();
    let binding = crate::jobs::AsrCatalogBinding::for_test();

    let prepared = jobs.prepare_imports(vec![source]).unwrap();
    let _interrupted = jobs
        .commit_prepared_imports(prepared, 1_000, decision, &binding)
        .unwrap();
    assert_eq!(
        jobs.ledger().list_recoverable_jobs().unwrap()[0].status,
        RecordingJobStatus::Accepted
    );
    assert!(jobs.selection_registry_path.is_file());

    let recovered = jobs.snapshot(&media, 1_001).unwrap();
    assert_eq!(recovered[0].status, RecordingJobStatus::Preflighting);
    assert!(recovered[0].playback_path.is_some());
    assert_eq!(
        jobs.ledger().list_recoverable_jobs().unwrap()[0].status,
        RecordingJobStatus::Preflighting
    );

    drop(media);
    drop(jobs);
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn snapshot_never_reconstructs_picker_authority_from_an_accepted_ledger_path() {
    let dir = temp_dir("accepted-without-picker-proof");
    let source = dir.join("meeting.wav");
    fs::write(&source, b"RIFF-command-fixture").unwrap();
    let canonical_source = source.canonicalize().unwrap();
    let jobs = RecordingJobs::from_ledger(JobLedger::open_in_memory().unwrap(), &dir);
    let media = MediaOwner::new();
    jobs.ledger()
        .insert_job(&NewRecordingJob {
            job_id: "job-no-picker-proof".into(),
            session_mode: SessionMode::Meeting,
            session_origin: SessionOrigin::ImportedFile,
            source_path: Some(canonical_source.clone()),
            source_ownership: SourceOwnership::External,
            output_path: None,
            display_name: "meeting.wav".into(),
            status: RecordingJobStatus::Accepted,
            route: Some(RecordingRoute::ServerBatch),
            attempt_count: 0,
            next_attempt_at_ms: None,
            cancellation_requested: false,
            capture_commit_path: None,
            capture_manifest_sha256: None,
            error_code: None,
            error_message: None,
            created_at_ms: 1_000,
            updated_at_ms: 1_000,
            expires_at_ms: Some(1_000 + PENDING_JOB_LIFETIME_MS),
            language_decision: crate::jobs::RecordingLanguageDecision::primary("en-US".into())
                .unwrap(),
            language_decision_locked: true,
            client_stage_history_complete: true,
            asr_catalog_binding: Some(crate::jobs::AsrCatalogBinding::for_test()),
        })
        .unwrap();

    let snapshot = jobs.snapshot(&media, 1_001).unwrap();

    assert_eq!(snapshot[0].status, RecordingJobStatus::Failed);
    assert_eq!(snapshot[0].error.as_deref(), Some("SOURCE_UNSAFE"));
    assert_eq!(snapshot[0].source_path, None);
    assert_eq!(snapshot[0].playback_path, None);
    assert_eq!(media.active_admission_count_for_test(), 0);
    assert!(
        crate::recording_access::read_registered_playback_paths(&jobs.selection_registry_path)
            .unwrap()
            .is_empty()
    );
    assert!(open_and_reveal_are_denied(
        &jobs,
        &canonical_source,
        &dir.join("recording-playback-registry.json"),
    ));

    drop(media);
    drop(jobs);
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn cancellation_between_import_commit_and_projection_cannot_restore_authority() {
    let dir = temp_dir("cancel-before-source-projection");
    let source = dir.join("meeting.wav");
    fs::write(&source, b"RIFF-command-fixture").unwrap();
    let jobs = RecordingJobs::from_ledger(JobLedger::open_in_memory().unwrap(), &dir);
    let media = MediaOwner::new();
    let decision = crate::jobs::RecordingLanguageDecision::primary("en-US".into()).unwrap();
    let binding = crate::jobs::AsrCatalogBinding::for_test();

    let prepared = jobs.prepare_imports(vec![source.clone()]).unwrap();
    let committed = jobs
        .commit_prepared_imports(prepared, 1_000, decision, &binding)
        .unwrap();
    let job_id = jobs.ledger().list_recoverable_jobs().unwrap()[0]
        .job_id
        .clone();
    jobs.cancel(&media, &job_id, 1_001, || {}).unwrap();

    let projected = jobs
        .project_committed_imports(&media, committed, 1_002)
        .unwrap();
    assert_eq!(projected[0].status, RecordingJobStatus::Cancelled);
    assert_eq!(projected[0].playback_path, None);
    assert!(open_and_reveal_are_denied(
        &jobs,
        &source,
        &dir.join("general-playback-registry.json")
    ));

    drop(media);
    drop(jobs);
    fs::remove_dir_all(dir).unwrap();
}

const CATALOG_SERVER_ID: &str = "job-0123456789abcdef0123456789abcdef";

fn pending_catalog_import(
    dir: &Path,
) -> (
    JobLedger,
    crate::server_connector::batch::CreateRecordingJobRequest,
) {
    let database = dir.join("jobs.sqlite3");
    let source_path = dir.join("meeting.wav");
    let remote_jobs = dir.join("remote-jobs");
    write_pcm_wav(&source_path, &[0_u8; 314]);
    // FFmpeg's conventional LIST/INFO encoder tag precedes the single PCM data chunk.
    let mut tagged = fs::read(&source_path).unwrap();
    tagged.splice(36..36, *b"LIST\x1a\0\0\0INFOISFT\x0d\0\0\0Lavf61.7.103\0\0");
    let riff_size = (tagged.len() as u32 - 8).to_le_bytes();
    tagged[4..8].copy_from_slice(&riff_size);
    fs::write(&source_path, tagged).unwrap();
    let mut source = fs::File::open(&source_path).unwrap();
    let owner = crate::audio::session::OwnerNamespace::local("i-catalog-test").unwrap();
    let prepared = remote::prepare_imported_pcm_wav(
        "job-completed-catalog",
        "meeting.wav",
        &mut source,
        &remote_jobs,
        &owner,
        UNIX_EPOCH + Duration::from_secs(1_720_000_000),
        &crate::jobs::RecordingLanguageDecision::primary("en-US".into()).unwrap(),
    )
    .unwrap();
    let request = prepared.request.clone();
    let durable = prepared.into_ledger_state().unwrap();
    let ledger = JobLedger::open(&database).unwrap();
    ledger
        .insert_job(&NewRecordingJob {
            job_id: "job-completed-catalog".into(),
            session_mode: SessionMode::Meeting,
            session_origin: SessionOrigin::ImportedFile,
            source_path: Some(source_path.clone()),
            source_ownership: SourceOwnership::External,
            output_path: None,
            display_name: "meeting.wav".into(),
            status: RecordingJobStatus::Preprocessing,
            route: Some(RecordingRoute::ServerBatch),
            attempt_count: 0,
            next_attempt_at_ms: None,
            cancellation_requested: false,
            capture_commit_path: None,
            capture_manifest_sha256: None,
            error_code: None,
            error_message: None,
            created_at_ms: 1_720_000_000_000,
            updated_at_ms: 1_720_000_000_000,
            expires_at_ms: Some(1_720_604_800_000),
            language_decision: crate::jobs::RecordingLanguageDecision::primary("en-US".into())
                .unwrap(),
            language_decision_locked: true,
            client_stage_history_complete: true,
            asr_catalog_binding: Some(crate::jobs::AsrCatalogBinding::for_test()),
        })
        .unwrap();
    ledger
        .attach_prepared_remote_job("job-completed-catalog", &durable, 1_720_000_000_100)
        .unwrap();
    ledger
        .begin_remote_create_attempt(
            "job-completed-catalog",
            "http://127.0.0.1:18765",
            1_720_000_000_200,
        )
        .unwrap();
    ledger
        .record_server_job_id(
            "job-completed-catalog",
            CATALOG_SERVER_ID,
            "http://127.0.0.1:18765",
            1_720_000_000_200,
        )
        .unwrap();
    for chunk in &request.chunks {
        ledger
            .acknowledge_remote_chunk(
                "job-completed-catalog",
                &chunk.replay_key.track_id,
                chunk.replay_key.sequence_start,
                chunk.replay_key.sequence_end,
                &chunk.content_identity.sha256,
                1_720_000_000_300,
            )
            .unwrap();
    }
    ledger
        .mark_remote_job_committed("job-completed-catalog", 1_720_000_000_400)
        .unwrap();
    ledger
        .begin_remote_result_saving("job-completed-catalog", 1_720_000_000_500)
        .unwrap();
    (ledger, request)
}

#[test]
fn original_words_require_the_admitted_wav_and_current_batch_result() {
    let dir = tempfile::tempdir().unwrap();
    let remote_jobs = dir.path().join("remote-jobs");
    let source = dir.path().join("meeting.wav");
    let (ledger, request) = pending_catalog_import(dir.path());
    let session = request.metadata.session_id.as_str();
    let result = serde_json::from_value(serde_json::json!({
        "sessionId": session,
        "revision": 1,
        "authority": "server_authoritative",
        "createdAtUtc": "2026-07-14T21:00:02Z",
        "captureManifestSha256": request.capture_manifest.sha256,
        "previousResultSha256": null,
        "status": "complete",
        "language": {"languageBcp47": "en-US", "confidence": null},
        "transcript": "Meet Friday.",
        "alignment": {"status":"available","reason":null,"componentRevision":"cohere-attention-en-v1"},
        "alignedWords": [
            {"wordIndex":0,"text":"Meet","startMs":0,"endMs":4,"turnId":null,"attribution":{"kind":"unknown"},"confidence":null},
            {"wordIndex":1,"text":"Friday.","startMs":4,"endMs":10,"turnId":null,"attribution":{"kind":"unknown"},"confidence":null}
        ],
        "modelProvenance": [{
            "modelId":"CohereLabs/cohere-transcribe-03-2026",
            "revision":"b1eacc2686a3d08ceaae5f24a88b1d519620bc09",
            "calibrationRevision":"asr-not-applicable"
        }]
    })).unwrap();
    let output =
        remote::publish_remote_result("job-completed-catalog", &remote_jobs, &result, None)
            .unwrap();
    ledger
        .finalize_remote_result(
            "job-completed-catalog",
            &output,
            1_722_592_000_000,
            1_720_000_000_600,
            RecordingJobStatus::Complete,
        )
        .unwrap();
    let jobs = RecordingJobs::from_ledger(ledger, dir.path());
    let digest = remote::read_published_remote_result_bundle(&output, &remote_jobs)
        .unwrap()
        .result_sha256;
    let media = MediaOwner::new();
    let admission = media.admit(&source, 0).unwrap();
    let position = |url: &str, index| {
        jobs.original_word_position(
            session,
            output.to_str().unwrap(),
            &digest,
            url,
            index,
            &media,
        )
    };
    // A generic admission must never stand in for a deliberate choice.
    assert!(position(&admission.url, 0).is_none());
    assert!(media.release(&admission.url));
    use super::super::SpeakerPlaybackChoice;
    let binding = crate::media_protocol::SpeakerPlaybackBinding {
        session_id: session.to_owned(),
        output_path: output.to_str().unwrap().to_owned(),
        result_sha256: digest.clone(),
    };
    assert_eq!(
        jobs.choose_original_playback(binding.clone(), |_| Ok(None), &media),
        SpeakerPlaybackChoice::Cancelled
    );
    let choose = |path: &Path| {
        jobs.choose_original_playback(
            binding.clone(),
            |extension| {
                assert_eq!(extension, "wav");
                Ok(Some(path.to_owned()))
            },
            &media,
        )
    };
    let relocated = dir.path().join("relocated.wav");
    fs::copy(&source, &relocated).unwrap();
    let SpeakerPlaybackChoice::Ready { timeline } = choose(&relocated) else {
        panic!("Could not verify the selected audio")
    };
    let verified = &timeline.verified_playback_path;
    let first = position(verified, 0).unwrap();
    assert_eq!(first.word, "Meet");
    assert_eq!(first.start_sample, 0);
    assert_eq!(&first.verified_playback_path, verified);
    let last = position(verified, 1).unwrap();
    assert_eq!(last.word, "Friday.");
    assert_eq!(
        (last.start_sample, last.end_sample, last.duration_samples),
        (64, 157, 157)
    );
    assert!(position(verified, 2).is_none());
    assert!(jobs
        .original_word_position(
            session,
            output.to_str().unwrap(),
            &"0".repeat(64),
            verified,
            1,
            &media
        )
        .is_none());
    assert!(jobs
        .original_word_position(
            "s-other",
            output.to_str().unwrap(),
            &digest,
            verified,
            1,
            &media
        )
        .is_none());
    for file in [
        output.with_file_name("result.json"),
        remote_jobs.join("job-completed-catalog/capture-manifest.json"),
    ] {
        let bytes = fs::read(&file).unwrap();
        fs::write(&file, b"{}").unwrap();
        assert!(position(verified, 1).is_none());
        fs::write(&file, bytes).unwrap();
        assert!(position(verified, 1).is_some());
    }
    assert!(media.release(verified));
    assert!(position(verified, 1).is_none());
    let mut audio = fs::read(&source).unwrap();
    *audio.last_mut().unwrap() ^= 1;
    #[cfg(unix)]
    {
        let SpeakerPlaybackChoice::Ready { timeline } = choose(&source) else {
            panic!("Could not verify the original audio")
        };
        fs::write(&source, &audio).unwrap();
        assert!(position(&timeline.verified_playback_path, 1).is_none());
        assert!(media.release(&timeline.verified_playback_path));
    }
    fs::write(&source, audio).unwrap();
    assert_eq!(choose(&source), SpeakerPlaybackChoice::Mismatch);
    assert_eq!(media.active_admission_count_for_test(), 0);
}

#[test]
fn completed_remote_catalog_revalidates_the_immutable_result_before_history_projection() {
    let dir = temp_dir("completed-remote-catalog");
    let database = dir.join("jobs.sqlite3");
    let source_path = dir.join("meeting.wav");
    let remote_jobs = dir.join("remote-jobs");
    let (ledger, request) = pending_catalog_import(&dir);
    let server_job_id = CATALOG_SERVER_ID;
    let runtime_lock_sha256 = "d".repeat(64);
    let mut result = crate::server_connector::batch::TranscriptResultRevision {
        session_id: request.metadata.session_id.to_string(),
        revision: 1,
        authority: "server_authoritative".into(),
        created_at_utc: "2026-07-14T21:00:02Z".into(),
        capture_manifest_sha256: request.capture_manifest.sha256.clone(),
        previous_result_sha256: None,
        status: "complete".into(),
        language: Some(crate::server_connector::batch::LanguageDecision {
            language_bcp47: "en-US".into(),
            confidence: Some(0.98),
        }),
        transcript: "Catalog result.".into(),
        speaker_result_sha256: None,
        language_segments: None,
        language_span_evidence: None,
        alignment: serde_json::from_value(serde_json::json!({
            "status": "unavailable",
            "reason": "ALIGNMENT_PROVIDER_UNSUPPORTED",
            "componentRevision": "joint-segment-timing-v1"
        }))
        .unwrap(),
        aligned_words: Vec::new(),
        model_provenance: vec![crate::server_connector::batch::ModelRevision {
            model_id: "Trelis/tiron".into(),
            revision: "90bc0a4d198cd5cf6679b0e478375ba3a0040575".into(),
            calibration_revision: runtime_lock_sha256.clone(),
        }],
    };
    let speaker_result: crate::server_connector::batch::SpeakerResultRevision =
        serde_json::from_value(serde_json::json!({
            "sessionId": request.metadata.session_id.as_str(),
            "revision": 1,
            "authority": "server_authoritative",
            "createdAtUtc": "2026-07-14T21:00:02Z",
            "captureManifestSha256": request.capture_manifest.sha256,
            "previousResultSha256": null,
            "status": "complete",
            "language": {"languageBcp47": "en-US", "confidence": 0.98},
            "runtimeLockSha256": runtime_lock_sha256,
            "speakerTurns": [{
                "turnId": "turn-000001",
                "startMs": 0,
                "endMs": 10,
                "text": "Catalog result.",
                "attribution": {
                    "kind": "session_speaker",
                    "sessionSpeakerId": "speaker-1"
                },
                "confidence": null,
                "supportingTrackIds": [request.tracks[0].track_id],
                "overlapGroupId": null
            }],
            "speakerCapacityDegradation": null,
            "alignment": {
                "status": "unavailable",
                "reason": "ALIGNMENT_PROVIDER_UNSUPPORTED",
                "componentRevision": "joint-segment-timing-v1"
            },
            "alignedWords": [],
            "modelProvenance": [
                {
                    "modelId": "Trelis/tiron",
                    "revision": "90bc0a4d198cd5cf6679b0e478375ba3a0040575",
                    "calibrationRevision": runtime_lock_sha256
                },
                {
                    "modelId": "TrelisResearch/tiron",
                    "revision": "d249c5a81fc6e0f1ecd34fd30cf2519f06fe671c",
                    "calibrationRevision": runtime_lock_sha256
                },
                {
                    "modelId": "speechbrain/spkrec-ecapa-voxceleb",
                    "revision": "0f99f2d0ebe89ac095bcc5903c4dd8f72b367286",
                    "calibrationRevision": runtime_lock_sha256
                },
                {
                    "modelId": "yap/speaker-epoch-reconciliation",
                    "revision": "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
                    "calibrationRevision": runtime_lock_sha256
                }
            ]
        }))
        .unwrap();
    result.speaker_result_sha256 = speaker_result.content_sha256();
    let output = remote::publish_remote_result(
        "job-completed-catalog",
        &remote_jobs,
        &result,
        Some(&speaker_result),
    )
    .unwrap();
    ledger
        .finalize_remote_result(
            "job-completed-catalog",
            &output,
            1_722_592_000_000,
            1_720_000_000_600,
            RecordingJobStatus::Complete,
        )
        .unwrap();
    let jobs = RecordingJobs::from_ledger(ledger, &dir);

    let expected_result_sha256 = remote::read_published_remote_result_bundle(&output, &remote_jobs)
        .unwrap()
        .result_sha256;
    let catalog = jobs.published_remote_transcript_catalog().unwrap();
    assert_eq!(catalog.sessions.len(), 1);
    assert_eq!(catalog.sessions[0].recording_id, "job-completed-catalog");
    let archivist_source = jobs
        .archivist_ingestion_source(&catalog.sessions[0].recording_id)
        .unwrap();
    assert_eq!(archivist_source.server_job_id, server_job_id);
    assert_eq!(archivist_source.server_base_url, "http://127.0.0.1:18765");
    // Staging identifies the server's canonical JSON. Playback and export
    // must continue to verify the exact bytes of the local publication.
    let mut reviewed = serde_json::to_value(&result).unwrap();
    reviewed.sort_all_objects();
    assert_eq!(
        archivist_source.result_sha256,
        crate::server_connector::hex_sha256(&serde_json::to_vec(&reviewed).unwrap())
    );
    assert_ne!(archivist_source.result_sha256, expected_result_sha256);
    let digest = &archivist_source.result_sha256;
    let origin = &archivist_source.server_base_url;
    let matched = jobs
        .reviewed_recording(origin, server_job_id, digest)
        .unwrap();
    assert_eq!(matched.recording_id, catalog.sessions[0].recording_id);
    assert_eq!(matched.session_id, catalog.sessions[0].session_id);
    assert!(jobs
        .reviewed_recording(origin, server_job_id, &expected_result_sha256)
        .is_none());
    assert!(jobs
        .reviewed_recording(origin, "another-job", digest)
        .is_none());
    assert!(jobs
        .reviewed_recording("http://127.0.0.1:18766", server_job_id, digest)
        .is_none());

    assert_eq!(
        catalog.sessions[0].output_path,
        output.display().to_string()
    );
    assert_eq!(
        catalog.sessions[0].result_summary,
        super::super::TranscriptResultSummary {
            language_bcp47: "en-US".into(),
            language_status: super::super::TranscriptLanguageStatus::Fixed,
            timing_status: super::super::TranscriptTimingStatus::Unavailable,
            active_language_correction_count: None,
            language_review_required_count: None,
        }
    );
    assert!(catalog.maintenance_warnings.is_empty());
    assert!(catalog.sessions[0].speaker_transcript_available);
    let speaker_transcript = jobs
        .published_speaker_transcript(
            &catalog.sessions[0].session_id,
            &catalog.sessions[0].output_path,
        )
        .unwrap()
        .unwrap();
    assert_eq!(speaker_transcript.turns.len(), 1);
    assert_eq!(speaker_transcript.turns[0].turn_id, "turn-000001");
    assert_eq!(
        speaker_transcript.turns[0].speaker_id.as_deref(),
        Some("speaker-1")
    );
    assert_eq!(speaker_transcript.turns[0].text, "Catalog result.");
    assert_eq!(
        serde_json::to_value(&speaker_transcript).unwrap()["turns"][0]["turnId"],
        "turn-000001"
    );

    // Export the actual persisted source-bound projection through the new owner.
    use crate::file_actions::export::speaker_transcript as timed_export;
    let session = &catalog.sessions[0].session_id;
    let output_path = &catalog.sessions[0].output_path;
    let media = MediaOwner::new();
    let binding = crate::media_protocol::SpeakerPlaybackBinding {
        session_id: session.to_string(),
        output_path: output_path.to_string(),
        result_sha256: expected_result_sha256.clone(),
    };
    use super::super::SpeakerPlaybackChoice;
    assert!(
        jobs.speaker_transcript_detail(session, output_path)
            .unwrap()
            .unwrap()
            .can_choose_playback_file
    );
    assert_eq!(
        jobs.choose_original_playback(binding.clone(), |_| Ok(None), &media),
        SpeakerPlaybackChoice::Cancelled
    );
    assert_eq!(
        jobs.choose_original_playback(binding.clone(), |_| Err(()), &media),
        SpeakerPlaybackChoice::Retryable
    );
    let capture = remote_jobs.join("job-completed-catalog/capture-manifest.json");
    let saved_capture = fs::read(&capture).unwrap();
    fs::write(&capture, b"{}").unwrap();
    assert_eq!(
        jobs.choose_original_playback(
            binding.clone(),
            |_| panic!("unverified capture opened picker"),
            &media
        ),
        SpeakerPlaybackChoice::Retryable
    );
    fs::write(capture, saved_capture).unwrap();
    let renamed = dir.join("found original.wav");
    assert_eq!(
        jobs.choose_original_playback(binding.clone(), |_| Ok(Some(renamed.clone())), &media),
        SpeakerPlaybackChoice::Retryable
    );
    assert_eq!(media.active_admission_count_for_test(), 0);
    let original = fs::read(&source_path).unwrap();
    let mut wrong = original.clone();
    wrong[56] ^= 1; // Change just the encoder tag.
    fs::write(&renamed, wrong).unwrap();
    assert_eq!(
        jobs.choose_original_playback(binding.clone(), |_| Ok(Some(renamed.clone())), &media),
        SpeakerPlaybackChoice::Mismatch
    );
    assert_eq!(media.active_admission_count_for_test(), 0);
    fs::write(&renamed, original).unwrap();
    let SpeakerPlaybackChoice::Ready { timeline: chosen } =
        jobs.choose_original_playback(binding.clone(), |_| Ok(Some(renamed.clone())), &media)
    else {
        panic!("renamed identical original was rejected")
    };
    assert_eq!(chosen.duration_samples, 157);
    assert_eq!(
        jobs.speaker_playback_timeline(
            session,
            output_path,
            &binding.result_sha256,
            &chosen.verified_playback_path,
            &media
        )
        .unwrap()
        .as_ref(),
        Some(&chosen)
    );
    assert!(media.release(&chosen.verified_playback_path));
    let stale = crate::media_protocol::SpeakerPlaybackBinding {
        result_sha256: "0".repeat(64),
        ..binding.clone()
    };
    assert_eq!(
        jobs.choose_original_playback(stale, |_| panic!("stale result opened chooser"), &media),
        SpeakerPlaybackChoice::Unavailable
    );
    let result_path = output.parent().unwrap().join("result.json");
    let saved_result = fs::read(&result_path).unwrap();
    assert_eq!(
        jobs.choose_original_playback(
            binding,
            |_| {
                fs::write(&result_path, b"{}").unwrap();
                Ok(Some(renamed))
            },
            &media
        ),
        SpeakerPlaybackChoice::Retryable
    );
    fs::write(result_path, saved_result).unwrap();
    assert_eq!(media.active_admission_count_for_test(), 0);
    let playback = media.admit(&source_path, 0).unwrap();
    let timeline = jobs
        .speaker_playback_timeline(
            session,
            output_path,
            &expected_result_sha256,
            &playback.url,
            &media,
        )
        .unwrap()
        .unwrap();
    assert_eq!(timeline.source_result_sha256, expected_result_sha256);
    assert_eq!(timeline.duration_samples, 157);
    assert!(jobs
        .speaker_playback_timeline(session, output_path, &"0".repeat(64), &playback.url, &media)
        .unwrap()
        .is_none());
    assert!(media.release(&timeline.verified_playback_path));
    assert!(jobs
        .speaker_playback_timeline(
            session,
            output_path,
            &expected_result_sha256,
            &playback.url,
            &media
        )
        .unwrap()
        .is_none());
    drop(media);
    let loaded =
        timed_export::load_source(&jobs, output_path, session, &expected_result_sha256).unwrap();
    assert_eq!(loaded, speaker_transcript);
    for (requested_session, requested_hash) in [
        ("foreign-session", expected_result_sha256.as_str()),
        (session.as_str(), "invalid"),
        (session.as_str(), &"b".repeat(64)),
    ] {
        assert!(
            timed_export::load_source(&jobs, output_path, requested_session, requested_hash)
                .is_err()
        );
    }
    assert!(
        timed_export::load_source(&jobs, "unowned.txt", session, &expected_result_sha256).is_err()
    );
    let exported = dir.join("timed-speakers.json");
    timed_export::export_selected(
        &loaded,
        timed_export::TimedExportFormat::Json,
        &timed_export::serialize(&loaded, timed_export::TimedExportFormat::Json).unwrap(),
        &exported,
        &remote_jobs,
        || timed_export::load_source(&jobs, output_path, session, &expected_result_sha256),
    )
    .unwrap();
    let mut expected_export = serde_json::to_value(&speaker_transcript).unwrap();
    expected_export["schemaVersion"] = 1.into();
    assert_eq!(
        serde_json::from_slice::<serde_json::Value>(&std::fs::read(&exported).unwrap()).unwrap(),
        expected_export
    );

    let subtitles = dir.join("catalog.vtt");
    let format = timed_export::TimedExportFormat::WebVtt;
    timed_export::export_selected(
        &loaded,
        format,
        &timed_export::serialize(&loaded, format).unwrap(),
        &subtitles,
        &remote_jobs,
        || timed_export::load_source(&jobs, output_path, session, &expected_result_sha256),
    )
    .unwrap();
    assert_eq!(
        std::fs::read_to_string(&subtitles).unwrap(),
        "WEBVTT\n\nturn-000001\n00:00:00.000 --> 00:00:00.010\n<v speaker-1>Catalog result.</v>\n"
    );

    let status_corruption = rusqlite::Connection::open(&database).unwrap();
    status_corruption
        .execute(
            "UPDATE recording_jobs SET status = 'partial' WHERE job_id = 'job-completed-catalog'",
            [],
        )
        .unwrap();
    drop(status_corruption);
    let mismatched_status = jobs.published_remote_transcript_catalog().unwrap();
    assert!(mismatched_status.sessions.is_empty());
    assert_eq!(mismatched_status.maintenance_warnings.len(), 1);
    assert!(jobs
        .archivist_ingestion_source("job-completed-catalog")
        .is_err());
    assert!(jobs
        .reviewed_recording(origin, server_job_id, digest)
        .is_none());
    let restored_status = rusqlite::Connection::open(&database).unwrap();
    restored_status
        .execute(
            "UPDATE recording_jobs SET status = 'complete' WHERE job_id = 'job-completed-catalog'",
            [],
        )
        .unwrap();
    drop(restored_status);

    let result_directory = output.parent().unwrap();
    let canonical_speaker_bytes = serde_json::to_vec(&speaker_result).unwrap();
    let mut changed_speaker_bytes = canonical_speaker_bytes.clone();
    changed_speaker_bytes.push(b'\n');
    fs::write(
        result_directory.join("speaker-result.json"),
        &changed_speaker_bytes,
    )
    .unwrap();
    let metadata_only = remote::read_published_remote_result_bundle(&output, &remote_jobs).unwrap();
    assert!(metadata_only.load_speaker_result().is_err());
    fs::write(
        result_directory.join("speaker-result.json"),
        &canonical_speaker_bytes,
    )
    .unwrap();

    let mut forged_speaker_value = serde_json::to_value(&speaker_result).unwrap();
    forged_speaker_value["speakerTurns"][0]["supportingTrackIds"] =
        serde_json::json!(["other-track"]);
    let forged_speaker: crate::server_connector::batch::SpeakerResultRevision =
        serde_json::from_value(forged_speaker_value).unwrap();
    let mut forged_result = result.clone();
    forged_result.speaker_result_sha256 = forged_speaker.content_sha256();
    fs::write(
        result_directory.join("result.json"),
        serde_json::to_vec(&forged_result).unwrap(),
    )
    .unwrap();
    fs::write(
        result_directory.join("speaker-result.json"),
        serde_json::to_vec(&forged_speaker).unwrap(),
    )
    .unwrap();
    let request_mismatch = jobs.published_remote_transcript_catalog().unwrap();
    assert_eq!(request_mismatch.sessions.len(), 1);
    assert!(jobs
        .published_speaker_transcript(
            &request_mismatch.sessions[0].session_id,
            &request_mismatch.sessions[0].output_path,
        )
        .is_err());

    fs::write(
        result_directory.join("result.json"),
        serde_json::to_vec(&result).unwrap(),
    )
    .unwrap();
    fs::write(
        result_directory.join("speaker-result.json"),
        serde_json::to_vec(&speaker_result).unwrap(),
    )
    .unwrap();

    fs::write(&output, "tampered\n").unwrap();
    let rejected = jobs.published_remote_transcript_catalog().unwrap();
    assert!(rejected.sessions.is_empty());
    assert_eq!(rejected.maintenance_warnings.len(), 1);
    assert!(jobs
        .archivist_ingestion_source("job-completed-catalog")
        .is_err());

    assert!(jobs
        .snapshot(&MediaOwner::new(), 1_722_592_000_000)
        .unwrap()
        .is_empty());
    assert!(!remote_jobs.join("job-completed-catalog").exists());
    assert!(
        source_path.is_file(),
        "external source must never be deleted"
    );

    drop(jobs);
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn create_imports_validates_and_native_allowlists_a_canonical_recording() {
    let dir = temp_dir("create-import");
    let source = dir.join("meeting.wav");
    fs::write(&source, b"RIFF-command-fixture").unwrap();
    let jobs = RecordingJobs::from_ledger(JobLedger::open_in_memory().unwrap(), &dir);
    let media = MediaOwner::new();

    let created = jobs
        .create_imports(&media, vec![source.display().to_string()], 1_000)
        .unwrap();

    assert_eq!(created.len(), 1);
    assert_eq!(
        created[0].source_path.as_deref(),
        source.canonicalize().unwrap().to_str()
    );
    assert!(created[0]
        .playback_path
        .as_deref()
        .is_some_and(|path| path.starts_with("http://127.0.0.1:")));
    assert_eq!(created[0].id, jobs.snapshot(&media, 1_001).unwrap()[0].id);
    assert!(fs::read_to_string(&jobs.registry_path)
        .unwrap()
        .contains("meeting.wav"));
    assert!(!dir.join("recording-playback-registry.json").exists());

    drop(media);
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn per_job_language_override_is_frozen_when_a_source_is_admitted() {
    let dir = temp_dir("create-import-language");
    let source = dir.join("meeting.wav");
    fs::write(&source, b"RIFF-command-fixture").unwrap();
    let jobs = RecordingJobs::from_ledger(JobLedger::open_in_memory().unwrap(), &dir);
    let media = MediaOwner::new();
    let manual = crate::jobs::RecordingLanguageDecision::manual_override("fr-FR".into()).unwrap();

    let created = jobs
        .create_imports_with_language(
            &media,
            vec![source.display().to_string()],
            1_000,
            manual.clone(),
        )
        .unwrap();
    assert_eq!(created[0].language_decision, manual);

    let replayed = jobs
        .create_imports_with_language(
            &media,
            vec![source.display().to_string()],
            1_001,
            manual.clone(),
        )
        .unwrap();
    assert_eq!(replayed[0].id, created[0].id);
    assert_eq!(replayed[0].language_decision, manual);
    assert_eq!(
        jobs.snapshot(&media, 1_002).unwrap()[0].language_decision,
        manual
    );

    let conflict = jobs
        .create_imports_with_language(
            &media,
            vec![source.display().to_string()],
            1_003,
            crate::jobs::RecordingLanguageDecision::primary("en-US".into()).unwrap(),
        )
        .unwrap_err();
    assert_eq!(conflict.code, "LANGUAGE_DECISION_CONFLICT");
    assert_eq!(jobs.snapshot(&media, 1_004).unwrap().len(), 1);

    drop(media);
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn unsupported_batch_members_leave_the_import_queue_empty() {
    let dir = temp_dir("create-unsupported-remote-media");
    let allowed = dir.join("meeting.MP3");
    fs::copy(
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/tone-44k-stereo.mp3"),
        &allowed,
    )
    .unwrap();
    let jobs = RecordingJobs::from_ledger(JobLedger::open_in_memory().unwrap(), &dir);
    let media = MediaOwner::new();

    for name in ["video.mkv", "audio.aac", "no-extension"] {
        let unsupported = dir.join(name);
        fs::write(&unsupported, b"unsupported recording").unwrap();
        let error = jobs
            .create_imports(&media, vec![&allowed, &unsupported], 1_000)
            .unwrap_err();
        assert_eq!(error.code, "REMOTE_MEDIA_UNSUPPORTED");
        assert!(error.message.contains("16-bit PCM WAV"));
        assert!(error.message.contains("Ogg Vorbis/FLAC"));
        assert!(jobs.snapshot(&media, 1_001).unwrap().is_empty());
    }
    assert_eq!(
        jobs.create_imports(&media, vec![allowed], 1_002)
            .unwrap()
            .len(),
        1
    );

    drop(media);
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn flac_import_retains_native_selection_and_catalog_authority() {
    let dir = temp_dir("create-flac-import");
    let source = dir.join("meeting.FLAC");
    let fixture = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/tone-44k-stereo.flac");
    let original = fs::read(fixture).unwrap();
    fs::write(&source, &original).unwrap();
    let jobs = RecordingJobs::from_ledger(JobLedger::open_in_memory().unwrap(), &dir);
    let media = MediaOwner::new();
    let created = jobs
        .create_imports(&media, vec![source.clone()], 1_000)
        .unwrap();
    assert_eq!(created.len(), 1);
    assert_eq!(created[0].status, RecordingJobStatus::Preflighting);
    assert_eq!(
        created[0].source_path.as_deref(),
        source.canonicalize().unwrap().to_str()
    );
    assert!(created[0].playback_path.is_some());
    let record = jobs.ledger().get_job(&created[0].id).unwrap().unwrap();
    assert!(record.asr_catalog_binding.is_some());
    assert!(jobs.selection_registry_path.is_file());
    assert_eq!(jobs.snapshot(&media, 1_001).unwrap()[0].id, created[0].id);
    assert_eq!(fs::read(&source).unwrap(), original);
    drop(media);
    drop(jobs);
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn ogg_and_webm_audio_imports_retain_native_selection_and_catalog_authority() {
    for (fixture_name, filename) in [
        ("tone-44k-stereo.ogg", "meeting.OGG"),
        ("tone-44k-stereo.ogg", "meeting.oga"),
        ("tone-48k-flac-pages.ogg", "meeting.OGA"),
        ("tone-short-packets.opus", "meeting.oPuS"),
        ("tone-opus.webm", "meeting.WeBm"),
        ("tone-mono-vorbis.webm", "meeting.webm"),
    ] {
        let dir = temp_dir("create-audio-import");
        let source = dir.join(filename);
        let fixture = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures")
            .join(fixture_name);
        let original = fs::read(fixture).unwrap();
        fs::write(&source, &original).unwrap();
        let jobs = RecordingJobs::from_ledger(JobLedger::open_in_memory().unwrap(), &dir);
        let media = MediaOwner::new();
        let created = jobs
            .create_imports(&media, vec![source.clone()], 1_000)
            .unwrap();
        assert_eq!(created.len(), 1);
        assert_eq!(created[0].status, RecordingJobStatus::Preflighting);
        assert_eq!(
            created[0].source_path.as_deref(),
            source.canonicalize().unwrap().to_str()
        );
        assert!(created[0].playback_path.is_some());
        let record = jobs.ledger().get_job(&created[0].id).unwrap().unwrap();
        assert!(record.asr_catalog_binding.is_some());
        assert!(jobs.selection_registry_path.is_file());
        assert_eq!(jobs.snapshot(&media, 1_001).unwrap()[0].id, created[0].id);
        assert_eq!(fs::read(&source).unwrap(), original);
        drop(media);
        drop(jobs);
        fs::remove_dir_all(dir).unwrap();
    }
}

#[test]
fn aac_imports_retain_selection_catalog_and_original_files() {
    for (extension, fixture_name) in [("M4A", "tone-44k-stereo.m4a"), ("MP4", "tone-video.mp4")] {
        let dir = temp_dir(&format!("create-aac-{extension}"));
        let source = dir.join(format!("meeting.{extension}"));
        let fixture = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures")
            .join(fixture_name);
        let original = fs::read(fixture).unwrap();
        fs::write(&source, &original).unwrap();
        let jobs = RecordingJobs::from_ledger(JobLedger::open_in_memory().unwrap(), &dir);
        let media = MediaOwner::new();
        let created = jobs
            .create_imports(&media, vec![source.clone()], 1_000)
            .unwrap();
        assert_eq!(created.len(), 1);
        assert_eq!(created[0].status, RecordingJobStatus::Preflighting);
        let record = jobs.ledger().get_job(&created[0].id).unwrap().unwrap();
        assert!(record.asr_catalog_binding.is_some());
        assert!(jobs.selection_registry_path.is_file());
        assert!(created[0].playback_path.is_some());
        assert_eq!(jobs.snapshot(&media, 1_001).unwrap()[0].id, created[0].id);
        assert_eq!(fs::read(&source).unwrap(), original);
        drop(media);
        drop(jobs);
        fs::remove_dir_all(dir).unwrap();
    }
}

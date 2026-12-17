use super::*;
use crate::language::{
    live_diarization::{LanguageSpan, LanguageSpanDisposition},
    live_evidence::{LiveLanguageEvidence, LiveLanguageMode, LiveLanguageStatus},
};

#[test]
fn reserved_recording_session_is_canonical_for_worker_frames_gaps_and_commit() {
    let directory = std::env::temp_dir().join(format!(
        "yap-runtime-reserved-session-{}",
        std::process::id()
    ));
    std::fs::remove_dir_all(&directory).ok();
    std::fs::create_dir_all(&directory).unwrap();
    let reservation = allocate_recording_session(&directory).unwrap();
    let recording_session_id = reservation.session_id().clone();
    let (recording_sink, recording_rx) =
        bounded_sink(SinkKind::Recording, RECORDING_QUEUE_CAPACITY);
    let (local_asr, local_asr_rx) = bounded_sink(SinkKind::LocalAsr, 8);
    let recording = RecordingSinkHandle::spawn_reserved(
        reservation,
        local_asr.dropped_frame_counter(),
        recording_sink.clone(),
        recording_rx,
    );
    let coordinator = Arc::new(Mutex::new(capture_worker_coordinator(
        recording_session_id.clone(),
        recording_sink,
        local_asr,
        None,
    )));

    coordinator
        .lock()
        .unwrap()
        .consume(
            &CapturePacket {
                source_position_frames: 0,
                channels: 1,
                sample_rate_hz: 16_000,
                samples: vec![0.0; 4_000],
            },
            &LossAccumulator::new(),
        )
        .unwrap();
    let prepared = local_asr_rx.recv_timeout(Duration::from_secs(1)).unwrap();
    assert_eq!(prepared.metadata.session_id, recording_session_id);

    let mut crash_messages = Vec::new();
    assert!(!process_capture_loss(
        &coordinator,
        Ok(LossSnapshot {
            first_source_position_frames: 4_000,
            dropped_frames: 1_600,
            cause: GapCause::DeviceDiscontinuity,
            generation: 7,
        }),
        |message| crash_messages.push(message),
    ));
    assert!(crash_messages.is_empty());
    coordinator
        .lock()
        .unwrap()
        .consume(
            &CapturePacket {
                source_position_frames: 5_600,
                channels: 1,
                sample_rate_hz: 16_000,
                samples: vec![0.0; 400],
            },
            &LossAccumulator::new(),
        )
        .unwrap();
    coordinator.lock().unwrap().handoff_recording_completion();
    assert!(coordinator.lock().unwrap().has_capture_gaps());
    recording
        .append_language_evidence(
            LiveLanguageEvidence::try_new(
                6_000,
                "en-US".into(),
                LiveLanguageMode::FixedPrimary,
                LiveLanguageStatus::Complete,
                None,
                None,
                vec![LanguageSpan {
                    start_sample: 0,
                    end_sample: 6_000,
                    language_bcp47: "en-US".into(),
                    decision_revision: 1,
                    disposition: LanguageSpanDisposition::ConfirmedPrimary,
                    component_revision: None,
                    decision_evidence: None,
                }],
            )
            .unwrap(),
        )
        .unwrap();

    let result = recording.finalize().unwrap();
    assert_eq!(result.status, CaptureStatus::Complete, "{:?}", result.error);
    assert_eq!(result.session_id, recording_session_id);
    let commit: serde_json::Value = serde_json::from_slice(
        &std::fs::read(directory.join(format!("live-{recording_session_id}.commit.json"))).unwrap(),
    )
    .unwrap();
    let sidecar: serde_json::Value = serde_json::from_slice(
        &std::fs::read(directory.join(format!("live-{recording_session_id}.capture.json")))
            .unwrap(),
    )
    .unwrap();
    assert_eq!(commit["sessionId"], recording_session_id.as_str());
    assert_eq!(sidecar["sessionId"], recording_session_id.as_str());
    assert_eq!(sidecar["sequenceCoverage"][0]["firstSequence"], 0);
    assert_eq!(sidecar["sequenceCoverage"][0]["lastSequence"], 1);
    assert_eq!(sidecar["languageEvidence"]["sourceEndSample"], 6_000);
    assert_eq!(sidecar["languageEvidence"]["primaryLanguageBcp47"], "en-US");
    assert_eq!(sidecar["timelineGaps"].as_array().unwrap().len(), 1);
    let gap = &sidecar["timelineGaps"][0];
    assert_eq!(gap["sessionId"], recording_session_id.as_str());
    assert_eq!(gap["trackId"], "live-microphone");
    assert_eq!(gap["startMs"], 250);
    assert_eq!(gap["durationMs"], 100);
    assert_eq!(gap["sourcePositionFrames"], 4_000);
    assert_eq!(gap["droppedFrames"], 1_600);
    assert_eq!(gap["cause"], "device_discontinuity");
    assert_eq!(gap["generation"], 7);
    let scan = scan_recordings(&directory).unwrap();
    assert_eq!(scan.complete.len(), 1);
    assert_eq!(scan.complete[0].manifest.session_id, recording_session_id);

    crate::live::recordings::save_finalized_capture_to_dir_for_test(
        &directory,
        "recognized words",
        result,
    )
    .unwrap();
    let revision: serde_json::Value = serde_json::from_slice(
        &std::fs::read(directory.join(format!("live-{recording_session_id}.transcript.r1.json")))
            .unwrap(),
    )
    .unwrap();
    assert_eq!(revision["status"], "partial");
    assert_eq!(revision["transcript"], "recognized words");
    assert!(revision.get("correctionSegments").is_none());

    let reopened = crate::live::recordings::list_session_catalog_from_dir(&directory).unwrap();
    assert_eq!(reopened.sessions.len(), 1);
    assert_eq!(
        reopened.sessions[0].session_id,
        recording_session_id.as_str()
    );
    assert_eq!(
        reopened.sessions[0].warning.as_deref(),
        Some(concat!(
            "Live transcript may be incomplete. Audio was saved. ",
            "Some microphone audio is missing from this recording."
        ))
    );

    std::fs::remove_dir_all(directory).unwrap();
}

#[test]
fn trailing_asr_pressure_preserves_the_entire_recording_and_a_clean_restart() {
    let directory =
        std::env::temp_dir().join(format!("yap-runtime-asr-pressure-{}", std::process::id()));
    std::fs::remove_dir_all(&directory).ok();
    std::fs::create_dir_all(&directory).unwrap();
    for drop_last in [true, false] {
        let reservation = allocate_recording_session(directory.as_path()).unwrap();
        let session = reservation.session_id().clone();
        let (sink, rx) = bounded_sink(SinkKind::Recording, RECORDING_QUEUE_CAPACITY);
        let (asr, asr_rx) = bounded_sink(SinkKind::LocalAsr, 1);
        let recording = RecordingSinkHandle::spawn_reserved(
            reservation,
            asr.dropped_frame_counter(),
            sink.clone(),
            rx,
        );
        let mut capture = capture_worker_coordinator(session.clone(), sink, asr, None);
        let mut observed_samples = 0;
        for sequence in 0..2 {
            capture
                .consume(
                    &CapturePacket {
                        source_position_frames: sequence * 160,
                        channels: 1,
                        sample_rate_hz: 16_000,
                        samples: vec![if sequence == 0 { 0.25 } else { -0.5 }; 160],
                    },
                    &LossAccumulator::new(),
                )
                .unwrap();
            if !drop_last {
                observed_samples += asr_rx
                    .recv_timeout(Duration::from_secs(1))
                    .unwrap()
                    .samples
                    .len() as u64;
            }
        }
        capture.handoff_recording_completion();
        if drop_last {
            observed_samples += asr_rx
                .recv_timeout(Duration::from_secs(1))
                .unwrap()
                .samples
                .len() as u64;
        }
        assert_eq!(observed_samples, if drop_last { 160 } else { 320 });
        recording
            .append_language_evidence(
                LiveLanguageEvidence::try_new(
                    observed_samples,
                    "en-US".into(),
                    LiveLanguageMode::FixedPrimary,
                    LiveLanguageStatus::Complete,
                    None,
                    None,
                    vec![LanguageSpan {
                        start_sample: 0,
                        end_sample: observed_samples,
                        language_bcp47: "en-US".into(),
                        decision_revision: 1,
                        disposition: LanguageSpanDisposition::ConfirmedPrimary,
                        component_revision: None,
                        decision_evidence: None,
                    }],
                )
                .unwrap(),
            )
            .unwrap();
        let result = recording.finalize().unwrap();
        assert_eq!(result.status, CaptureStatus::Complete, "{:?}", result.error);
        let committed = result.committed.as_ref().unwrap();
        let wav = std::fs::read(directory.as_path().join(&committed.manifest.audio_file)).unwrap();
        let expected = crate::audio::preprocess::f32_to_i16_le_bytes(
            &[vec![0.25; 160], vec![-0.5; 160]].concat(),
        );
        assert_eq!(&wav[44..], expected);
        let sidecar: serde_json::Value = serde_json::from_slice(
            &std::fs::read(
                directory
                    .as_path()
                    .join(&committed.manifest.capture_sidecar_file),
            )
            .unwrap(),
        )
        .unwrap();
        if drop_last {
            assert!(sidecar["languageEvidence"].is_null());
            assert_eq!(sidecar["asrDroppedFrames"], 1);
        } else {
            assert_eq!(sidecar["languageEvidence"]["sourceEndSample"], 320);
            assert!(sidecar.get("asrDroppedFrames").is_none());
        }
        crate::live::recordings::save_finalized_capture_to_dir_for_test(
            directory.as_path(),
            "recognized words",
            result,
        )
        .unwrap();
        let catalog =
            crate::live::recordings::list_session_catalog_from_dir(directory.as_path()).unwrap();
        let row = catalog
            .sessions
            .iter()
            .find(|row| row.session_id == session.as_str())
            .unwrap();
        assert_eq!(
            row.warning.as_deref(),
            drop_last.then_some("Live transcript may be incomplete. Audio was saved.")
        );
    }
    std::fs::remove_dir_all(directory).unwrap();
}

#[test]
fn only_a_normal_stop_publishes_the_private_commit_and_local_audio_always_survives() {
    for stop in ["normal", "shutdown", "crash"] {
        let directory = tempfile::tempdir().unwrap();
        let reservation = allocate_recording_session(directory.path()).unwrap();
        let id = reservation.session_id().clone();
        let (recording, rx) = bounded_sink(SinkKind::Recording, 8);
        let (asr, _asr_rx) = bounded_sink(SinkKind::LocalAsr, 8);
        let (server, server_rx) = bounded_sink(SinkKind::ServerTransport, 8);
        let handle = RecordingSinkHandle::spawn_reserved(
            reservation,
            asr.dropped_frame_counter(),
            recording.clone(),
            rx,
        );
        let runtime = LiveRuntime::new();
        let (committed, mut result) = tokio::sync::oneshot::channel();
        runtime
            .inner
            .lock()
            .unwrap()
            .install_recording(handle, Some(committed));
        let mut worker = capture_worker_coordinator(id, recording, asr, Some(server));
        worker
            .consume(
                &CapturePacket {
                    source_position_frames: 0,
                    channels: 1,
                    sample_rate_hz: 16_000,
                    samples: vec![0.25; 160],
                },
                &LossAccumulator::new(),
            )
            .unwrap();
        worker.handoff_recording_completion();
        assert_eq!(
            server_rx
                .recv_timeout(Duration::ZERO)
                .unwrap()
                .samples
                .len(),
            160
        );
        assert!(matches!(
            result.try_recv(),
            Err(tokio::sync::oneshot::error::TryRecvError::Empty)
        ));
        if stop == "shutdown" {
            runtime.shutdown();
        } else {
            if stop == "crash" {
                runtime
                    .active_session
                    .store(1, std::sync::atomic::Ordering::Release);
                assert!(runtime.claim_stream_crash(1));
            }
            runtime.stop();
        }
        let saved = scan_recordings(directory.path()).unwrap().complete;
        assert_eq!(saved.len(), 1);
        if stop == "normal" {
            assert_eq!(result.try_recv().unwrap(), saved[0]);
        } else {
            assert!(matches!(
                result.try_recv(),
                Err(tokio::sync::oneshot::error::TryRecvError::Closed)
            ));
        }
    }
}

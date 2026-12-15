use super::*;
use crate::audio::{
    coordinator::{bounded_sink, SinkKind},
    recording::{CaptureStatus, RecordingSinkHandle},
};

#[test]
fn transcript_text_prefers_final_then_partial() {
    let mut view = live_view(Some("final"), Some("partial"));

    assert_eq!(transcript_text(&view).as_deref(), Some("final"));
    view.final_text = None;
    assert_eq!(transcript_text(&view).as_deref(), Some("partial"));
}

#[test]
fn completed_transcript_text_never_promotes_a_partial() {
    let mut view = live_view(None, Some("partial"));
    assert_eq!(completed_transcript_text(&view), None);

    view.final_text = Some("final".into());
    assert_eq!(completed_transcript_text(&view).as_deref(), Some("final"));
}

#[test]
fn transcript_correction_source_binds_exact_committed_text_and_revision() {
    let dir = test_dir("trusted-correction-source");
    let session = SessionId::new("s-trusted-correction-source").unwrap();
    let mut recording = StreamingRecording::create(&dir, session.clone()).unwrap();
    recording.append_pcm16(&[1, 0]).unwrap();
    let capture = recording.finalize().unwrap();
    save_finalized_capture_to_dir(
        &dir,
        &live_view(Some("Dose is 25 mg."), None),
        Some(capture),
        &[finalized_segment("Dose is 25 mg.")],
    )
    .unwrap();
    let transcript = dir.join(format!("live-{session}.txt"));

    let source =
        read_committed_live_transcript_correction_source_from_dir(&transcript, &dir).unwrap();
    let revision_name = format!("live-{session}.transcript.r1.json");
    let (_, expected_revision_sha256) =
        recording::read_and_hash_regular_artifact(&dir, &revision_name).unwrap();
    assert_eq!(source.text, "Dose is 25 mg.");
    assert_eq!(source.segments.len(), 1);
    assert_eq!(source.segments[0].start_milliseconds, 0);
    assert_eq!(source.segments[0].end_milliseconds, 1);
    assert_eq!(source.source_revision_sha256, expected_revision_sha256);

    std::fs::write(&transcript, "Dose is 250 mg.\n").unwrap();
    assert!(read_committed_live_transcript_correction_source_from_dir(&transcript, &dir).is_err());
    std::fs::remove_dir_all(dir).ok();
}

#[test]
fn long_dictation_reopens_when_its_finalized_segments_exceed_the_correction_limit() {
    let dir = test_dir("long-dictation-with-segments");
    let session = SessionId::new("s-long-dictation").unwrap();
    let text = "word ".repeat(7_000);
    let text = text.trim_end();
    let mut recording = StreamingRecording::create(&dir, session.clone()).unwrap();
    recording.append_pcm16(&[1, 0]).unwrap();
    save_finalized_capture_to_dir(
        &dir,
        &live_view(Some(text), None),
        Some(recording.finalize().unwrap()),
        &[finalized_segment(text)],
    )
    .unwrap();

    let saved = list_session_files_from_dir(&dir).unwrap().pop().unwrap();
    let path = dir.join(format!("live-{session}.txt"));
    assert_eq!(Path::new(&saved.output_path), path);
    let source = read_committed_live_transcript_correction_source_from_dir(&path, &dir).unwrap();
    assert_eq!(source.text, text);
    assert!(source.segments.is_empty());
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn timingless_committed_history_remains_raw_and_deletable_but_not_correctable() {
    let dir = test_dir("timingless-correction-source");
    let session = SessionId::new("s-timingless-correction-source").unwrap();
    let mut recording = StreamingRecording::create(&dir, session.clone()).unwrap();
    recording.append_pcm16(&[1, 0]).unwrap();
    let capture = recording.finalize().unwrap();
    save_finalized_capture_to_dir(
        &dir,
        &live_view(Some("Raw remains available."), None),
        Some(capture),
        &[],
    )
    .unwrap();
    let transcript = dir.join(format!("live-{session}.txt"));

    let source =
        read_committed_live_transcript_correction_source_from_dir(&transcript, &dir).unwrap();
    assert_eq!(source.text, "Raw remains available.");
    assert!(source.segments.is_empty());

    let saved = list_session_files_from_dir(&dir).unwrap().pop().unwrap();
    delete_saved_live_session_in_dir(
        &dir,
        session.to_string(),
        saved.output_path,
        saved.capture_commit_path.unwrap(),
    )
    .unwrap();
    assert!(recording::scan_recordings(&dir).unwrap().is_empty());
    std::fs::remove_dir_all(dir).ok();
}

#[test]
fn capture_without_recognition_reopens_as_audio_after_restart() {
    let dir = test_dir("audio-without-recognition");
    let session = SessionId::new("s-no-recognition").unwrap();
    let mut recording = StreamingRecording::create(&dir, session.clone()).unwrap();
    recording.append_pcm16(&[10, 0, 20, 0]).unwrap();
    let capture = recording.finalize().unwrap();
    let saved =
        save_finalized_capture_to_dir(&dir, &live_view(Some("  "), None), Some(capture), &[])
            .unwrap()
            .unwrap();

    let restored = list_session_files_from_dir(&dir).unwrap().pop().unwrap();
    assert_eq!(restored.output_path, saved.output_path);
    assert_eq!(saved.output_path, saved.source_path);
    assert_eq!(restored.capture_commit_path, saved.capture_commit_path);
    let samples: Vec<_> = hound::WavReader::open(saved.output_path)
        .unwrap()
        .into_samples::<i16>()
        .map(Result::unwrap)
        .collect();
    assert_eq!(samples, [10, 20]);
    assert!(!dir.join(format!("live-{session}.txt")).exists());
    assert!(!transcript_revision_path(&dir, &session, 1).exists());
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn capture_failure_without_words_keeps_the_recovery_artifact() {
    let dir = test_dir("partial-without-recognition");
    let session = SessionId::new("s-interrupted-mic").unwrap();
    let mut recording =
        StreamingRecording::create_with_fault(&dir, session.clone(), CommitFaultPoint::AudioSync)
            .unwrap();
    recording.append_pcm16(&[42, 0]).unwrap();
    let capture = recording.finalize().unwrap();
    let saved = save_finalized_capture_to_dir(&dir, &live_view(None, None), Some(capture), &[])
        .unwrap()
        .unwrap();
    assert_eq!(saved.recovery_state.as_deref(), Some("recoverable"));
    assert!(saved.capture_commit_path.is_none());
    let recovered =
        recover_live_session_in_dir(&dir, session.to_string(), saved.source_path).unwrap();
    assert!(recovered.capture_commit_path.is_some());
    assert_eq!(
        hound::WavReader::open(recovered.output_path)
            .unwrap()
            .into_samples::<i16>()
            .next()
            .unwrap()
            .unwrap(),
        42
    );
    assert!(!dir.join(format!("live-{session}.txt")).exists());
    assert!(!transcript_revision_path(&dir, &session, 1).exists());
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn unfinished_recognition_preserves_actual_words_as_partial() {
    let dir = test_dir("only-partial-words");
    let session = SessionId::new("s-partial-words").unwrap();
    let mut recording = StreamingRecording::create(&dir, session.clone()).unwrap();
    recording.append_pcm16(&[1, 0]).unwrap();
    let capture = recording.finalize().unwrap();
    let view = live_view(Some(" "), Some("No live transcript captured."));
    let saved = save_finalized_capture_to_dir(&dir, &view, Some(capture), &[])
        .unwrap()
        .unwrap();
    assert_eq!(
        std::fs::read_to_string(saved.output_path).unwrap(),
        "No live transcript captured.\n"
    );
    let revision: serde_json::Value = serde_json::from_slice(
        &std::fs::read(transcript_revision_path(&dir, &session, 1)).unwrap(),
    )
    .unwrap();
    assert_eq!(revision["status"], "partial");
    assert!(completed_transcript_text(&view).is_none());
    assert_eq!(saved.warning.as_deref(), Some(TRANSCRIPT_DEGRADED_WARNING));
    let restored = list_session_files_from_dir(&dir).unwrap().pop().unwrap();
    assert_eq!(restored.warning, saved.warning);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn timed_out_final_text_keeps_its_warning_after_catalog_reload() {
    let dir = test_dir("timed-out-final-text");
    let session = SessionId::new("s-timed-out-final-text").unwrap();
    let mut recording = StreamingRecording::create(&dir, session).unwrap();
    recording.append_pcm16(&[1, 0]).unwrap();
    let capture = recording.finalize().unwrap();
    let mut view = live_view(Some("Last known words."), None);
    view.transcription_degraded = true;
    let saved = save_finalized_capture_to_dir(&dir, &view, Some(capture), &[])
        .unwrap()
        .unwrap();

    let restored = list_session_files_from_dir(&dir).unwrap().pop().unwrap();
    assert!(restored.output_path.ends_with(".txt"));
    assert_eq!(restored.output_path, saved.output_path);
    assert_eq!(
        restored.warning.as_deref(),
        Some(TRANSCRIPT_DEGRADED_WARNING)
    );
    assert_eq!(restored.warning, saved.warning);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn header_only_live_capture_without_text_is_discarded() {
    let dir = test_dir("discard-header-only-capture");
    let session = SessionId::new("s-header-only-capture").unwrap();
    let mut recording = StreamingRecording::create(&dir, session).unwrap();
    let capture = recording.finalize().unwrap();

    assert!(!capture
        .committed
        .as_ref()
        .unwrap()
        .manifest
        .contains_pcm_audio());
    let saved =
        save_finalized_capture_to_dir(&dir, &live_view(None, None), Some(capture), &[]).unwrap();

    assert!(saved.is_none());
    assert!(recording::scan_recordings(&dir).unwrap().is_empty());
    assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0);
    std::fs::remove_dir_all(dir).ok();
}

#[test]
fn header_only_live_capture_preserves_existing_text_without_fabricating_audio() {
    let dir = test_dir("preserve-header-only-transcript");
    let session = SessionId::new("s-header-only-transcript").unwrap();
    let mut recording = StreamingRecording::create(&dir, session.clone()).unwrap();
    let capture = recording.finalize().unwrap();

    let saved = save_finalized_capture_to_dir(
        &dir,
        &live_view(None, Some("keep this transcript")),
        Some(capture),
        &[],
    )
    .unwrap()
    .unwrap();

    assert_eq!(saved.session_id, session.as_str());
    assert_eq!(saved.source_path, saved.output_path);
    assert!(saved.capture_commit_path.is_none());
    let warning = saved.warning.unwrap();
    assert!(warning.contains("no PCM audio"));
    assert!(warning.contains("may be incomplete"));
    assert!(!warning.contains("Audio was saved"));
    assert_eq!(
        std::fs::read_to_string(dir.join(format!("live-{session}.txt"))).unwrap(),
        "keep this transcript\n"
    );
    assert!(recording::scan_recordings(&dir).unwrap().is_empty());
    std::fs::remove_dir_all(dir).ok();
}

#[test]
fn cancelled_partial_capture_is_removed_from_recovery() {
    let dir = test_dir("discard-cancelled-partial-capture");
    let session = SessionId::new("s-cancelled-partial-capture").unwrap();
    let (sink, receiver) = bounded_sink(SinkKind::Recording, 1);
    let recording = RecordingSinkHandle::spawn(dir.clone(), session, sink, receiver);
    let capture = recording.abort("live start cancelled").unwrap();

    assert_eq!(capture.status, CaptureStatus::Partial);
    discard_cancelled_capture_in_dir(&dir, &capture).unwrap();

    assert!(recording::scan_recordings(&dir).unwrap().is_empty());
    assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0);
    std::fs::remove_dir_all(dir).ok();
}

#[test]
fn live_text_preserves_identifiers_ranges_paths_and_ellipses_after_restart() {
    let dir = tempfile::tempdir().unwrap();
    let session = SessionId::new("s-dictated-punctuation").unwrap();
    let mut recording = StreamingRecording::create(dir.path(), session).unwrap();
    recording.append_pcm16(&[1, 0]).unwrap();
    let spoken = r"Wait...  Use 2..4 in ../notes or ..\notes. Check IPv6 and OAuth2. Then stop..";
    let expected = r"Wait... Use 2..4 in ../notes or ..\notes. Check IPv6 and OAuth2. Then stop.";
    let view = live_view(Some(spoken), None);
    save_finalized_capture_to_dir(
        dir.path(),
        &view,
        Some(recording.finalize().unwrap()),
        &[finalized_segment(spoken)],
    )
    .unwrap();

    let saved = list_session_files_from_dir(dir.path())
        .unwrap()
        .pop()
        .unwrap();
    let source = read_committed_live_transcript_correction_source_from_dir(
        Path::new(&saved.output_path),
        dir.path(),
    )
    .unwrap();
    assert_eq!(source.text, expected);
    assert_eq!(source.segments[0].text, expected);
    assert_eq!(completed_transcript_text(&view).as_deref(), Some(expected));
}

#[test]
fn only_double_periods_after_letters_at_word_end_are_shortened() {
    let input = ".. ... .... 1..=5 2.. 3.14 one..two a...b Été.. 再见..";
    let expected = ".. ... .... 1..=5 2.. 3.14 one..two a...b Été. 再见.";
    assert_eq!(clean_transcript_text(input), expected);
    assert_eq!(
        transcript_text(&live_view(None, Some(input))).as_deref(),
        Some(expected)
    );
}

#[test]
fn streaming_cleanup_keeps_case_inside_identifiers() {
    let input = "THank you..  HEllo! IPv6, OAuth2. DDoS? IDs_by_team IDs-only IDs/notes IDs.txt";
    let expected = "Thank you. Hello! IPv6, OAuth2. DDoS? IDs_by_team IDs-only IDs/notes IDs.txt";
    assert_eq!(clean_transcript_text(input), expected);
    assert_eq!(
        transcript_text(&live_view(None, Some(input))).as_deref(),
        Some(expected)
    );
}

#[test]
fn short_tokens_keep_the_recognizers_case() {
    let input = "The server uses IPv four and IPv six. Check IDs, MHz and GHz.";
    assert_eq!(clean_transcript_text(input), input);
}

#[test]
fn transcript_text_cleans_streaming_artifacts() {
    let mut view = live_view(Some("  THank   you.. "), None);

    assert_eq!(transcript_text(&view).as_deref(), Some("Thank you."));
    view.final_text = Some("NASA called.".into());
    assert_eq!(transcript_text(&view).as_deref(), Some("NASA called."));
}

#[test]
fn transcript_revision_rejects_a_linked_prior_revision_when_supported() {
    let dir = test_dir("linked-transcript-revision");
    let session = SessionId::new("s-linked-transcript-revision").unwrap();
    let transcript = dir.join(format!("live-{session}.txt"));
    let transcript_receipt = write_new_text_file(&transcript, "first\n").unwrap();
    write_transcript_revision(
        &dir,
        &session,
        &"a".repeat(64),
        &transcript_receipt,
        "first",
        ResultStatus::Complete,
        &[],
    )
    .unwrap();
    let outside =
        std::env::temp_dir().join(format!("yap-linked-revision-target-{}", std::process::id()));
    std::fs::remove_file(&outside).ok();
    std::fs::write(&outside, "outside revision\n").unwrap();
    let first = transcript_revision_path(&dir, &session, 1);
    std::fs::remove_file(&first).unwrap();
    if let Err(error) = create_file_symlink_for_test(&outside, &first) {
        skip_link_test_or_panic(error);
        std::fs::remove_file(&outside).ok();
        std::fs::remove_dir_all(dir).ok();
        return;
    }

    assert!(write_transcript_revision(
        &dir,
        &session,
        &"a".repeat(64),
        &transcript_receipt,
        "second",
        ResultStatus::Complete,
        &[],
    )
    .is_err());
    assert!(!transcript_revision_path(&dir, &session, 2).exists());
    std::fs::remove_file(&first).ok();
    std::fs::remove_file(&outside).ok();
    std::fs::remove_dir_all(dir).ok();
}

#[test]
fn partial_capture_before_sidecar_publication_keeps_transcript_and_publishes_partial_revision() {
    assert_partial_capture_transcript(CommitFaultPoint::AudioSync);
}

#[test]
fn partial_capture_after_sidecar_publication_keeps_transcript_and_publishes_partial_revision() {
    assert_partial_capture_transcript(CommitFaultPoint::CommitSync);
}

#[test]
fn worker_panic_still_publishes_a_usable_transcript_without_fabricating_history() {
    assert_unavailable_recording_transcript("s-worker-panic", true);
}

#[test]
fn unavailable_worker_still_publishes_a_usable_transcript_without_fabricating_history() {
    assert_unavailable_recording_transcript("s-worker-unavailable", false);
}

#[test]
fn transcript_sync_failure_does_not_rename_the_partial_file() {
    let dir = test_dir("transcript-sync-failure");
    let transcript = dir.join("live-301.txt");
    let renamed = std::cell::Cell::new(false);

    let error = write_new_text_file_with(
        &transcript,
        "hello\n",
        |_| Err(std::io::Error::other("injected transcript sync failure")),
        |_, _, _| {
            renamed.set(true);
            Err("test publisher should not be called".into())
        },
    )
    .unwrap_err();

    assert!(error.contains("injected transcript sync failure"));
    assert!(!renamed.get());
    assert!(!transcript.exists());
    assert!(!partial_text_path(&transcript).unwrap().exists());
    std::fs::remove_dir_all(dir).ok();
}

#[test]
fn transcript_pre_link_replacement_keeps_the_attacker_staging_file_and_writes_no_revision() {
    let dir = test_dir("transcript-pre-link-replacement");
    let session = SessionId::new("s-transcript-pre-link-replacement").unwrap();
    let mut recording = StreamingRecording::create(&dir, session.clone()).unwrap();
    recording.append_pcm16(&[1, 0]).unwrap();
    let capture = recording.finalize().unwrap();
    let transcript = dir.join(format!("live-{session}.txt"));
    let partial = partial_text_path(&transcript).unwrap();

    let error = save_finalized_capture_to_dir_with_text_publisher(
        &dir,
        &live_view(Some("owned transcript"), None),
        Some(capture),
        &[],
        |source, destination, owned| {
            let displaced = source.with_extension("displaced");
            std::fs::rename(source, &displaced).map_err(|error| error.to_string())?;
            std::fs::write(source, b"attacker staging").map_err(|error| error.to_string())?;
            recording::publish_no_replace(source, destination, owned, "publish live transcript")
        },
    )
    .unwrap_err();

    assert!(error.contains("staging path no longer names the owned file"));
    assert_eq!(std::fs::read(&partial).unwrap(), b"attacker staging");
    assert!(!transcript.exists());
    assert!(!transcript_revision_path(&dir, &session, 1).exists());
    assert_eq!(recording::scan_recordings(&dir).unwrap().complete.len(), 1);
    std::fs::remove_dir_all(dir).ok();
}

#[test]
fn transcript_post_link_replacement_keeps_the_attacker_text_and_writes_no_revision() {
    let dir = test_dir("transcript-post-link-replacement");
    let session = SessionId::new("s-transcript-post-link-replacement").unwrap();
    let mut recording = StreamingRecording::create(&dir, session.clone()).unwrap();
    recording.append_pcm16(&[1, 0]).unwrap();
    let capture = recording.finalize().unwrap();
    let transcript = dir.join(format!("live-{session}.txt"));

    let error = save_finalized_capture_to_dir_with_text_publisher(
        &dir,
        &live_view(Some("owned transcript"), None),
        Some(capture),
        &[],
        |source, destination, owned| {
            recording::publish_no_replace_with_after_link_for_test(
                source,
                destination,
                owned,
                "publish live transcript",
                || {
                    let displaced = destination.with_extension("displaced");
                    std::fs::rename(destination, displaced).unwrap();
                    std::fs::write(destination, b"attacker text").unwrap();
                },
            )
        },
    )
    .unwrap_err();

    assert!(error.contains("published destination does not name the owned file"));
    assert_eq!(std::fs::read(&transcript).unwrap(), b"attacker text");
    assert!(!transcript_revision_path(&dir, &session, 1).exists());
    assert_eq!(recording::scan_recordings(&dir).unwrap().complete.len(), 1);
    std::fs::remove_dir_all(dir).ok();
}

#[test]
fn transcript_replacement_after_publication_preserves_independent_text_without_a_revision() {
    let dir = test_dir("transcript-post-publication-replacement");
    let session = SessionId::new("s-transcript-post-publication-replacement").unwrap();
    let mut recording = StreamingRecording::create(&dir, session.clone()).unwrap();
    recording.append_pcm16(&[1, 0]).unwrap();
    let capture = recording.finalize().unwrap();
    let transcript = dir.join(format!("live-{session}.txt"));

    let saved = save_finalized_capture_to_dir_with_text_publisher(
        &dir,
        &live_view(Some("owned transcript"), None),
        Some(capture),
        &[],
        |source, destination, owned| {
            let published = recording::publish_no_replace(
                source,
                destination,
                owned,
                "publish live transcript",
            )?;
            let displaced = destination.with_extension("displaced");
            std::fs::rename(destination, displaced).map_err(|error| error.to_string())?;
            std::fs::write(destination, b"attacker transcript")
                .map_err(|error| error.to_string())?;
            Ok(published)
        },
    )
    .unwrap()
    .unwrap();

    assert_eq!(std::fs::read(&transcript).unwrap(), b"attacker transcript");
    assert_eq!(saved.output_path, saved.source_path);
    assert!(saved
        .warning
        .as_deref()
        .unwrap_or_default()
        .contains("Transcript revision was not saved"));
    assert!(!transcript_revision_path(&dir, &session, 1).exists());
    let scan = recording::scan_recordings(&dir).unwrap();
    assert_eq!(scan.complete.len(), 1);
    assert_eq!(scan.complete[0].manifest.session_id, session);
    std::fs::remove_dir_all(dir).ok();
}

#[test]
fn transcript_receipt_allows_destination_move_and_revalidates_identity() {
    let dir = test_dir("transcript-receipt-handle-lifetime");
    let session = SessionId::new("s-transcript-receipt-handle-lifetime").unwrap();
    let transcript = dir.join(format!("live-{session}.txt"));

    let receipt = write_new_text_file(&transcript, "owned transcript\n").unwrap();

    receipt.revalidate().unwrap();
    let displaced = transcript.with_extension("displaced");
    std::fs::rename(&transcript, &displaced).unwrap();
    std::fs::write(&transcript, "replacement transcript\n").unwrap();
    assert!(displaced.is_file());
    assert!(transcript.is_file());
    assert!(receipt.revalidate().is_err());
    std::fs::remove_dir_all(dir).ok();
}

#[test]
fn transcript_replacement_before_revision_publication_writes_no_revision() {
    let dir = test_dir("transcript-revision-pre-publication-replacement");
    let session = SessionId::new("s-transcript-revision-pre-publication").unwrap();
    let mut recording_capture = StreamingRecording::create(&dir, session.clone()).unwrap();
    recording_capture.append_pcm16(&[1, 0]).unwrap();
    let manifest = recording_capture
        .finalize()
        .unwrap()
        .committed
        .unwrap()
        .manifest;
    let transcript = dir.join(format!("live-{session}.txt"));
    let receipt = write_new_text_file(&transcript, "owned transcript\n").unwrap();

    let error = write_transcript_revision_with_barrier(
        &dir,
        &session,
        TranscriptRevisionPublication {
            capture_sidecar_sha256: &manifest.capture_sidecar_sha256,
            transcript_receipt: &receipt,
            transcript: "owned transcript",
            status: ResultStatus::Complete,
            transcript_segments: &[],
        },
        |barrier| {
            if barrier == TranscriptRevisionPublicationBarrier::BeforePublication {
                let displaced = transcript.with_extension("displaced");
                std::fs::rename(&transcript, displaced).unwrap();
                std::fs::write(&transcript, "replacement transcript\n").unwrap();
            }
        },
    )
    .unwrap_err();

    assert!(error.contains("transcript path no longer names"));
    assert!(!transcript_revision_path(&dir, &session, 1).exists());
    assert_eq!(
        std::fs::read_to_string(&transcript).unwrap(),
        "replacement transcript\n"
    );
    std::fs::remove_dir_all(dir).ok();
}

#[test]
fn transcript_replacement_after_revision_publication_is_not_selected_by_history() {
    let dir = test_dir("transcript-revision-post-publication-replacement");
    let session = SessionId::new("s-transcript-revision-post-publication").unwrap();
    let mut recording_capture = StreamingRecording::create(&dir, session.clone()).unwrap();
    recording_capture.append_pcm16(&[1, 0]).unwrap();
    let manifest = recording_capture
        .finalize()
        .unwrap()
        .committed
        .unwrap()
        .manifest;
    let transcript = dir.join(format!("live-{session}.txt"));
    let receipt = write_new_text_file(&transcript, "owned transcript\n").unwrap();

    let error = write_transcript_revision_with_barrier(
        &dir,
        &session,
        TranscriptRevisionPublication {
            capture_sidecar_sha256: &manifest.capture_sidecar_sha256,
            transcript_receipt: &receipt,
            transcript: "owned transcript",
            status: ResultStatus::Complete,
            transcript_segments: &[],
        },
        |barrier| {
            if barrier == TranscriptRevisionPublicationBarrier::AfterPublication {
                let displaced = transcript.with_extension("displaced");
                std::fs::rename(&transcript, displaced).unwrap();
                std::fs::write(&transcript, "replacement transcript\n").unwrap();
            }
        },
    )
    .unwrap_err();

    assert!(error.contains("transcript path no longer names"));
    assert!(transcript_revision_path(&dir, &session, 1).is_file());
    assert!(!has_valid_transcript_revision(
        &dir,
        &session,
        &manifest.capture_sidecar_sha256,
    ));
    let sessions = list_session_files_from_dir(&dir).unwrap();
    assert_eq!(sessions.len(), 1);
    assert_eq!(sessions[0].output_path, sessions[0].source_path);
    std::fs::remove_dir_all(dir).ok();
}

#[test]
fn replaced_capture_sidecar_preserves_text_but_blocks_transcript_revision() {
    let dir = test_dir("transcript-sidecar-revalidation");
    let session = SessionId::new("s-transcript-sidecar-revalidation").unwrap();
    let mut recording = StreamingRecording::create(&dir, session.clone()).unwrap();
    recording.append_pcm16(&[1, 0]).unwrap();
    let capture = recording.finalize().unwrap();
    let sidecar = dir.join(format!("live-{session}.capture.json"));
    let displaced = sidecar.with_extension("displaced");
    std::fs::rename(&sidecar, displaced).unwrap();
    std::fs::write(&sidecar, b"attacker sidecar").unwrap();

    let saved =
        save_finalized_capture_to_dir(&dir, &live_view(Some("survives"), None), Some(capture), &[])
            .unwrap()
            .unwrap();

    assert_eq!(
        std::fs::read_to_string(dir.join(format!("live-{session}.txt"))).unwrap(),
        "survives\n"
    );
    assert!(saved
        .warning
        .unwrap()
        .contains("Transcript revision was not saved"));
    assert!(!transcript_revision_path(&dir, &session, 1).exists());
    assert!(recording::scan_recordings(&dir)
        .unwrap()
        .complete
        .is_empty());
    std::fs::remove_dir_all(dir).ok();
}

#[test]
fn transcript_revisions_are_create_new_and_monotonic() {
    let dir = test_dir("transcript-revisions");
    let session = SessionId::new("s-revisions").unwrap();
    let mut recording = StreamingRecording::create(&dir, session.clone()).unwrap();
    recording.append_pcm16(&[1, 0]).unwrap();
    let manifest = recording.finalize().unwrap().committed.unwrap().manifest;
    let text_path = dir.join(format!("live-{session}.txt"));
    let transcript_receipt = write_new_text_file(&text_path, "first\n").unwrap();

    write_transcript_revision(
        &dir,
        &manifest.session_id,
        &manifest.capture_sidecar_sha256,
        &transcript_receipt,
        "first",
        ResultStatus::Partial,
        &[],
    )
    .unwrap();
    let first = list_session_files_from_dir(&dir).unwrap().pop().unwrap();
    assert_eq!(first.warning.as_deref(), Some(TRANSCRIPT_DEGRADED_WARNING));
    let first_path = transcript_revision_path(&dir, &session, 1);
    let mut legacy: serde_json::Value =
        serde_json::from_slice(&std::fs::read(&first_path).unwrap()).unwrap();
    assert_eq!(legacy["modelRevision"], crate::stt::nemotron::REVISION);
    // Older clients stored "local" in both revision fields.
    legacy["modelRevision"] = "local".into();
    legacy["modelProvenance"][0]["revision"] = "local".into();
    let historical_bytes = serde_json::to_vec(&legacy).unwrap();
    std::fs::write(&first_path, &historical_bytes).unwrap();

    write_transcript_revision(
        &dir,
        &manifest.session_id,
        &manifest.capture_sidecar_sha256,
        &transcript_receipt,
        "second",
        ResultStatus::Complete,
        &[],
    )
    .unwrap();

    assert_eq!(std::fs::read(first_path).unwrap(), historical_bytes);
    let revision = std::fs::read_to_string(transcript_revision_path(&dir, &session, 2)).unwrap();
    let revision: serde_json::Value = serde_json::from_str(&revision).unwrap();
    assert_eq!(revision["textFile"], format!("live-{session}.txt"));
    assert_eq!(revision["textSha256"], transcript_receipt.sha256());
    assert_eq!(revision["modelId"], crate::stt::nemotron::MODEL_ID);
    assert_eq!(revision["modelRevision"], crate::stt::nemotron::REVISION);
    assert_eq!(
        revision["modelProvenance"][0]["modelId"],
        revision["modelId"]
    );
    assert_eq!(
        revision["modelProvenance"][0]["revision"],
        revision["modelRevision"]
    );
    let sessions = list_session_files_from_dir(&dir).unwrap();
    assert_eq!(sessions.len(), 1);
    assert_eq!(sessions[0].output_path, text_path.display().to_string());
    assert_eq!(sessions[0].warning, None);
    std::fs::remove_dir_all(dir).ok();
}

#[test]
fn highest_corrupt_revision_does_not_fall_back_to_a_valid_lower_revision() {
    let dir = test_dir("highest-corrupt-revision");
    let session = SessionId::new("s-highest-corrupt-revision").unwrap();
    let mut recording = StreamingRecording::create(&dir, session.clone()).unwrap();
    recording.append_pcm16(&[1, 0]).unwrap();
    let manifest = recording.finalize().unwrap().committed.unwrap().manifest;
    let transcript = dir.join(format!("live-{session}.txt"));
    let receipt = write_new_text_file(&transcript, "first\n").unwrap();
    write_transcript_revision(
        &dir,
        &session,
        &manifest.capture_sidecar_sha256,
        &receipt,
        "first",
        ResultStatus::Partial,
        &[],
    )
    .unwrap();
    write_transcript_revision(
        &dir,
        &session,
        &manifest.capture_sidecar_sha256,
        &receipt,
        "second",
        ResultStatus::Complete,
        &[],
    )
    .unwrap();
    std::fs::write(transcript_revision_path(&dir, &session, 2), "tampered").unwrap();

    assert!(!has_valid_transcript_revision(
        &dir,
        &session,
        &manifest.capture_sidecar_sha256,
    ));
    let saved = list_session_files_from_dir(&dir).unwrap().pop().unwrap();
    assert_eq!(saved.output_path, saved.source_path);
    let warning = saved.warning.unwrap();
    assert!(warning.contains("could not verify"));
    assert!(!warning.contains(TRANSCRIPT_DEGRADED_WARNING));
    std::fs::remove_dir_all(dir).ok();
}

#[test]
fn write_new_text_file_does_not_scan_partial_transcripts() {
    let dir = std::env::temp_dir().join(format!("yap-live-text-partial-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let transcript = dir.join("live-77.txt");
    let partial = partial_text_path(&transcript).unwrap();
    std::fs::write(&partial, "stale").unwrap();

    let sessions = list_session_files_from_dir(&dir).unwrap();

    assert!(sessions.is_empty());
    std::fs::remove_dir_all(dir).ok();
}

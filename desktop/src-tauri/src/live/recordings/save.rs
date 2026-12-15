use super::*;

pub(crate) fn save_stop_result(
    dir: &Path,
    live_runtime: &live::runtime::LiveRuntime,
    stop: &live::runtime::LiveStopResult,
    view: &live::state::LiveSessionView,
) -> Result<Option<SavedLiveSession>, String> {
    match &stop.recording {
        Ok(capture) => {
            save_finalized_capture_to_dir(dir, view, capture.clone(), &stop.transcript_segments)
        }
        Err(error) => {
            let (session_id, cached_error) = live_runtime
                .recording_finalization_failure()
                .ok_or_else(|| error.clone())?;
            save_unavailable_capture_transcript_to_dir(dir, view, session_id, cached_error)
        }
    }
}

pub(super) fn save_unavailable_capture_transcript_to_dir(
    dir: &std::path::Path,
    view: &live::state::LiveSessionView,
    session_id: crate::audio::session::SessionId,
    capture_error: String,
) -> Result<Option<SavedLiveSession>, String> {
    std::fs::create_dir_all(dir)
        .map_err(|err| format!("Failed to create live recordings folder: {err}"))?;
    let name = format!("live-{session_id}");
    let transcript_path = dir.join(format!("{name}.txt"));
    let Some(transcript) = transcript_text(view) else {
        return Err(capture_error);
    };
    write_new_text_file(&transcript_path, &format!("{transcript}\n"))
        .map_err(|error| format!("Failed to save live transcript: {error}"))?;
    let output_path = stable_existing_path_string(&transcript_path);
    let warning = combine_warning(
        view.completed_final_text()
            .is_none()
            .then(|| "Live transcript may be incomplete.".to_string()),
        AUDIO_SAVE_FAILED_WARNING,
    );
    Ok(Some(SavedLiveSession {
        session_id: session_id.to_string(),
        name,
        source_path: output_path.clone(),
        output_path,
        created_at_ms: unix_millis_now()?,
        warning: combine_warning(
            warning,
            format!("Capture finalization failed: {capture_error}"),
        ),
        capture_commit_path: None,
        recovery_state: None,
    }))
}

pub(super) fn save_finalized_capture_to_dir(
    dir: &std::path::Path,
    view: &live::state::LiveSessionView,
    capture: Option<RecordingFinalizeResult>,
    transcript_segments: &[crate::live::transcript_segments::FinalizedTranscriptSegment],
) -> Result<Option<SavedLiveSession>, String> {
    save_finalized_capture_to_dir_with_text_publisher(
        dir,
        view,
        capture,
        transcript_segments,
        |source, destination, owned| {
            recording::publish_no_replace(source, destination, owned, "publish live transcript")
        },
    )
}

#[cfg(test)]
pub(crate) fn save_finalized_capture_to_dir_for_test(
    dir: &std::path::Path,
    text: &str,
    capture: RecordingFinalizeResult,
) -> Result<(), String> {
    let view = live::state::LiveSessionView {
        visibility: live::state::LiveOverlayVisibility::Enabled,
        status: live::state::LiveSessionStatus::Idle,
        route: live::state::LiveRoute::None,
        capture_mode: live::state::LiveCaptureMode::PushToTalk,
        active_capture_mode: None,
        hotkey: String::new(),
        paste_hotkey: String::new(),
        overlay_focus_hotkey: crate::live::settings::OVERLAY_CONTROLS_HOTKEY.into(),
        input_device_id: None,
        input_device_label: None,
        preferred_input_device_label: None,
        level: None,
        partial_text: None,
        final_text: Some(text.to_string()),
        transcription_degraded: false,
        error: None,
        delivery: None,
    };
    let segment = crate::live::transcript_segments::FinalizedTranscriptSegment {
        text: text.to_owned(),
        start_ms: 0,
        end_ms: 1,
        language_bcp47: "en-US".into(),
    };
    save_finalized_capture_to_dir(dir, &view, Some(capture), &[segment]).map(|_| ())
}

pub(super) fn save_finalized_capture_to_dir_with_text_publisher<P>(
    dir: &std::path::Path,
    view: &live::state::LiveSessionView,
    capture: Option<RecordingFinalizeResult>,
    transcript_segments: &[crate::live::transcript_segments::FinalizedTranscriptSegment],
    publisher: P,
) -> Result<Option<SavedLiveSession>, String>
where
    P: FnOnce(&std::path::Path, &std::path::Path, &std::fs::File) -> Result<std::fs::File, String>,
{
    let Some(capture) = capture else {
        return Ok(None);
    };
    if capture
        .committed
        .as_ref()
        .is_some_and(|committed| !committed.manifest.contains_pcm_audio())
    {
        discard_cancelled_capture_in_dir(dir, &capture)?;
        return match transcript_text(view) {
            Some(_) => save_unavailable_capture_transcript_to_dir(
                dir,
                view,
                capture.session_id,
                "Live capture contained no PCM audio.".into(),
            ),
            None => Ok(None),
        };
    }
    let name = format!("live-{}", capture.session_id);
    let Some(transcript) = transcript_text(view) else {
        return saved_audio_without_transcript(dir, &capture, name).map(Some);
    };
    std::fs::create_dir_all(dir)
        .map_err(|err| format!("Failed to create live recordings folder: {err}"))?;
    let transcript_path = dir.join(format!("{name}.txt"));
    let transcript_receipt = write_new_text_file_with(
        &transcript_path,
        &format!("{transcript}\n"),
        |file| file.sync_all(),
        publisher,
    )
    .map_err(|error| format!("Failed to save live transcript: {error}"))?;

    let transcription_degraded = view.completed_final_text().is_none()
        || capture
            .committed
            .as_ref()
            .is_some_and(|capture| capture.has_capture_gaps);
    let warning = with_capture_warning(
        None,
        capture.committed.is_some() && transcription_degraded,
        capture.committed.as_ref(),
    );
    let created_at_ms = unix_millis_now()?;
    let output_path = stable_existing_path_string(&transcript_path);
    let status = if capture.status == recording::CaptureStatus::Partial
        || warning.is_some()
        || transcription_degraded
    {
        ResultStatus::Partial
    } else {
        ResultStatus::Complete
    };
    let revision_warning = capture
        .revalidate_capture_sidecar()
        .and_then(|_| {
            capture.capture_sidecar_sha256().ok_or_else(|| {
                "Capture lineage is unavailable for the transcript revision".to_string()
            })
        })
        .and_then(|capture_sidecar_sha256| {
            let correction_segments = if status == ResultStatus::Complete {
                transcript_segments
            } else {
                &[]
            };
            write_transcript_revision(
                dir,
                &capture.session_id,
                capture_sidecar_sha256,
                &transcript_receipt,
                &transcript,
                status,
                correction_segments,
            )
        })
        .err();
    let Some(committed) = capture.committed else {
        let recoverable = recovery::recoverable_session_from_dir(dir, &capture.session_id).ok();
        let recovery_artifact = recoverable
            .as_ref()
            .and_then(recovery::recoverable_session_artifact_path)
            .map(str::to_string);
        let recovery_state = recovery_artifact
            .as_ref()
            .map(|_| "recoverable".to_string());
        return Ok(Some(SavedLiveSession {
            session_id: capture.session_id.to_string(),
            name,
            source_path: recovery_artifact.unwrap_or_else(|| output_path.clone()),
            output_path,
            created_at_ms,
            warning: revision_warning.map_or_else(
                || combine_warning(warning.clone(), AUDIO_SAVE_FAILED_WARNING),
                |error| {
                    combine_warning(
                        combine_warning(warning.clone(), AUDIO_SAVE_FAILED_WARNING),
                        format!("Transcript revision was not saved: {error}"),
                    )
                },
            ),
            capture_commit_path: None,
            recovery_state,
        }));
    };
    let audio_path = stable_existing_path_string(&dir.join(&committed.manifest.audio_file));
    Ok(Some(SavedLiveSession {
        session_id: capture.session_id.to_string(),
        name,
        source_path: audio_path.clone(),
        output_path: if revision_warning.is_some() {
            audio_path
        } else {
            output_path
        },
        created_at_ms,
        warning: revision_warning.map_or(warning.clone(), |error| {
            combine_warning(
                warning,
                format!("Transcript revision was not saved: {error}"),
            )
        }),
        capture_commit_path: Some(stable_existing_path_string(
            &dir.join(format!("live-{}.commit.json", capture.session_id)),
        )),
        recovery_state: None,
    }))
}

fn saved_audio_without_transcript(
    dir: &Path,
    capture: &RecordingFinalizeResult,
    name: String,
) -> Result<SavedLiveSession, String> {
    let (path, commit, recovery_state, warning) = if let Some(committed) = &capture.committed {
        (
            stable_existing_path_string(&dir.join(&committed.manifest.audio_file)),
            Some(stable_existing_path_string(
                &dir.join(format!("{name}.commit.json")),
            )),
            None,
            "Recording saved without a transcript.",
        )
    } else {
        let recoverable = recovery::recoverable_session_from_dir(dir, &capture.session_id)?;
        let artifact = recovery::recoverable_session_artifact_path(&recoverable)
            .ok_or("No recording or transcript could be saved.")?;
        (
            artifact.to_owned(),
            None,
            Some("recoverable".to_owned()),
            "Recording needs recovery. No transcript was captured.",
        )
    };
    Ok(SavedLiveSession {
        session_id: capture.session_id.to_string(),
        name,
        source_path: path.clone(),
        output_path: path,
        created_at_ms: unix_millis_now()?,
        warning: with_capture_warning(Some(warning.into()), false, capture.committed.as_ref()),
        capture_commit_path: commit,
        recovery_state,
    })
}

pub(super) fn combine_warning(base: Option<String>, next: impl AsRef<str>) -> Option<String> {
    let next = next.as_ref();
    if next.is_empty() {
        return base;
    }
    match base {
        Some(base) if !base.is_empty() => Some(format!("{base} {next}")),
        _ => Some(next.to_string()),
    }
}

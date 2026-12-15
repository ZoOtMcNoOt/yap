use std::cell::RefCell;

use super::super::completion::{
    apply_injection_result, run_completion_effects_with, run_completion_effects_with_mode,
    CompletionMode,
};
use crate::live::{
    injection::InjectionOutcome,
    settings::LiveSettings,
    state::{LiveOverlayView, LiveSessionState, LiveSessionView, LiveTranscriptDelivery},
};

#[test]
fn paste_retry_requires_the_same_readable_saved_transcript() {
    use super::super::completion::retry_last_transcript;
    use crate::audio::{recording::StreamingRecording, session::SessionId};
    use crate::live::state::LiveCaptureMode;
    let dir = std::env::temp_dir().join(format!("yap-paste-recovery-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let text = "Saved words... See ../notes. Check IPv6 and OAuth2.";
    let path = dir.join("live-s-retry.txt");
    let mut capture = StreamingRecording::create(&dir, SessionId::new("s-retry").unwrap()).unwrap();
    capture.append_pcm16(&[1, 0]).unwrap();
    crate::live::recordings::save_finalized_capture_to_dir_for_test(
        &dir,
        text,
        capture.finalize().unwrap(),
    )
    .unwrap();
    let state = LiveSessionState::new(LiveSettings::default());
    let failed_copy = |words: &str| {
        assert_eq!(words, text);
        Err("Clipboard is busy.".to_owned())
    };
    let remember_saved = || {
        let remembered = state.remember_completed_transcript(text).unwrap();
        assert!(state.remember_home_path(&remembered, &path));
        remembered.notice_id
    };
    let first = remember_saved();
    assert_eq!(
        retry_last_transcript(&state, &dir, failed_copy)
            .unwrap()
            .delivery,
        Some(LiveTranscriptDelivery::copy_from_home(first))
    );
    let second = remember_saved();
    assert_ne!(first, second);
    retry_last_transcript(&state, &dir, failed_copy).unwrap();
    assert!(state
        .acknowledge_home_delivery(&first.to_string())
        .is_none());
    let current = state.snapshot().delivery.unwrap();
    assert_eq!(current, LiveTranscriptDelivery::copy_from_home(second));
    let other_error = "The microphone disconnected.";
    state.update(|view| view.error = Some(other_error.to_owned()));
    let acknowledged = state
        .acknowledge_home_delivery(&second.to_string())
        .unwrap();
    assert!(acknowledged.delivery.is_none());
    assert_eq!(acknowledged.error.as_deref(), Some(other_error));
    std::fs::write(&path, "Changed words.\n").unwrap();
    assert_eq!(
        retry_last_transcript(&state, &dir, failed_copy)
            .unwrap()
            .delivery,
        Some(LiveTranscriptDelivery::UNAVAILABLE)
    );
    std::fs::write(&path, format!("{text}\n")).unwrap();
    assert_eq!(
        retry_last_transcript(&state, &dir, failed_copy)
            .unwrap()
            .delivery,
        Some(LiveTranscriptDelivery::UNAVAILABLE)
    );

    remember_saved();
    state
        .try_begin_local_start(LiveCaptureMode::Toggle)
        .unwrap();
    state.try_begin_saving(false).unwrap();
    state.finish_saving();
    // Audio-only completion keeps the paste buffer, without its prior Home proof.
    assert_eq!(
        retry_last_transcript(&state, &dir, failed_copy)
            .unwrap()
            .delivery,
        Some(LiveTranscriptDelivery::UNAVAILABLE)
    );
    remember_saved();
    let newer = retry_last_transcript(&state, &dir, |words| {
        state
            .try_begin_local_start(LiveCaptureMode::Toggle)
            .unwrap();
        state.try_begin_saving(false).unwrap();
        state.remember_completed_transcript(words).unwrap();
        state.finish_saving();
        failed_copy(words)
    });
    assert!(newer.is_none());
    assert_eq!(
        retry_last_transcript(&state, &dir, failed_copy)
            .unwrap()
            .delivery,
        Some(LiveTranscriptDelivery::UNAVAILABLE)
    );

    #[cfg(unix)]
    {
        // A different, fully committed recording can contain the same final words.
        let mut other =
            StreamingRecording::create(&dir, SessionId::new("s-other").unwrap()).unwrap();
        other.append_pcm16(&[2, 0]).unwrap();
        crate::live::recordings::save_finalized_capture_to_dir_for_test(
            &dir,
            text,
            other.finalize().unwrap(),
        )
        .unwrap();
        remember_saved();
        let original = dir.join("original.txt");
        std::fs::rename(&path, &original).unwrap();
        std::os::unix::fs::symlink(dir.join("live-s-other.txt"), &path).unwrap();
        assert_eq!(
            retry_last_transcript(&state, &dir, failed_copy)
                .unwrap()
                .delivery,
            Some(LiveTranscriptDelivery::UNAVAILABLE)
        );
        std::fs::remove_file(&path).unwrap();
        std::fs::rename(original, &path).unwrap();
    }

    remember_saved();
    std::fs::remove_file(&path).unwrap();
    assert_eq!(
        retry_last_transcript(&state, &dir, failed_copy)
            .unwrap()
            .delivery,
        Some(LiveTranscriptDelivery::UNAVAILABLE)
    );
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn saved_final_text_can_be_copied_from_home_after_clipboard_failure() {
    let state = LiveSessionState::new(LiveSettings::default());
    let saved = apply_injection_result(&state, Err("clipboard unavailable".into()), Some(7));
    let overlay = LiveOverlayView::from(&saved);
    assert_eq!(
        overlay.delivery,
        Some(LiveTranscriptDelivery::copy_from_home(7))
    );
    assert!(overlay.error.is_none());

    let started = state
        .try_begin_local_start(crate::live::state::LiveCaptureMode::Toggle)
        .unwrap();
    assert!(LiveOverlayView::from(&started).delivery.is_none());
}

#[test]
fn a_clipboard_retry_preserves_a_separate_save_failure() {
    let state = LiveSessionState::new(LiveSettings::default());
    let save_error = "Couldn't save this recording to Home.";
    state.update(|view| view.error = Some(save_error.into()));
    let failed = apply_injection_result(&state, Err("clipboard busy".into()), None);
    assert_eq!(failed.delivery, Some(LiveTranscriptDelivery::UNAVAILABLE));
    assert_eq!(failed.error.as_deref(), Some(save_error));
    let copied = apply_injection_result(
        &state,
        Ok(Some(InjectionOutcome::CopiedOnly("focus changed".into()))),
        None,
    );
    assert_eq!(copied.delivery, Some(LiveTranscriptDelivery::COPIED));
    assert_eq!(copied.error.as_deref(), Some(save_error));
    let delivered = apply_injection_result(&state, Ok(Some(InjectionOutcome::Injected)), None);
    assert!(delivered.delivery.is_none());
    assert_eq!(delivered.error.as_deref(), Some(save_error));
}

#[test]
fn completed_transcript_is_sent_to_the_injection_port() {
    let mut view = LiveSessionView::from_settings(&LiveSettings::default());
    view.final_text = Some("  Wait... Use 2..4. Check IPv6 and OAuth2. Thank you..  ".into());
    let injected = RefCell::new(Vec::new());

    let effects = run_completion_effects_with(
        &view,
        |_| {},
        |text| {
            injected.borrow_mut().push(text.to_string());
            Ok(())
        },
        || Ok(()),
    );

    assert_eq!(effects.injection, Ok(Some(())));
    assert_eq!(effects.save, Ok(()));
    assert_eq!(
        injected.into_inner(),
        vec!["Wait... Use 2..4. Check IPv6 and OAuth2. Thank you.".to_string()]
    );
}

#[test]
fn quit_completion_remembers_and_saves_without_injecting() {
    let mut view = LiveSessionView::from_settings(&LiveSettings::default());
    view.final_text = Some("Finished words".into());
    let events = RefCell::new(Vec::<String>::new());

    let effects = run_completion_effects_with_mode(
        &view,
        CompletionMode::Quit,
        |text| events.borrow_mut().push(format!("remember:{text}")),
        |_| -> Result<(), String> {
            events.borrow_mut().push("inject".into());
            Ok(())
        },
        || {
            events.borrow_mut().push("save".into());
            Ok(())
        },
    );

    assert_eq!(effects.injection, Ok(None));
    assert_eq!(effects.save, Ok(()));
    assert_eq!(events.into_inner(), vec!["remember:Finished words", "save"]);
}

#[test]
fn only_the_saving_claim_holder_runs_completion_effects() {
    let state = LiveSessionState::new(LiveSettings::default());
    state
        .try_begin_local_start(crate::live::state::LiveCaptureMode::PushToTalk)
        .unwrap();
    state
        .try_begin_listening_from_armed(Default::default())
        .unwrap();
    state.update_final("Finished words");
    let first = state.try_begin_saving(true).unwrap();
    assert!(state.try_begin_saving(true).is_none());
    let effects = RefCell::new(Vec::new());

    let _ = run_completion_effects_with(
        &first,
        |_| effects.borrow_mut().push("remember"),
        |_| {
            effects.borrow_mut().push("inject");
            Ok(())
        },
        || {
            effects.borrow_mut().push("save");
            Ok(())
        },
    );

    assert_eq!(effects.into_inner(), vec!["remember", "inject", "save"]);
}

#[test]
fn injection_failure_does_not_skip_save() {
    let mut view = LiveSessionView::from_settings(&LiveSettings::default());
    view.final_text = Some("Finished words".into());
    let events = RefCell::new(Vec::<String>::new());

    let effects = run_completion_effects_with(
        &view,
        |_| {},
        |_| -> Result<(), String> {
            events.borrow_mut().push("inject".into());
            Err("blocked".into())
        },
        || {
            events.borrow_mut().push("save".into());
            Ok(())
        },
    );

    assert_eq!(effects.injection, Err("blocked".into()));
    assert_eq!(effects.save, Ok(()));
    assert_eq!(events.into_inner(), vec!["inject", "save"]);
}

#[test]
fn empty_transcript_does_not_synthesize_input() {
    let view = LiveSessionView::from_settings(&LiveSettings::default());

    let effects = run_completion_effects_with(
        &view,
        |_| panic!("empty sessions must not update paste-last"),
        |_| -> Result<(), String> { panic!("empty sessions must not invoke the injection port") },
        || Ok(()),
    );

    assert_eq!(effects.injection, Ok(None));
    assert_eq!(effects.save, Ok(()));
}

#[test]
fn partial_transcript_does_not_synthesize_input() {
    let mut view = LiveSessionView::from_settings(&LiveSettings::default());
    view.partial_text = Some("not finalized".into());

    let effects = run_completion_effects_with(
        &view,
        |_| panic!("partial sessions must not update paste-last"),
        |_| -> Result<(), String> { panic!("partial sessions must not invoke the injection port") },
        || Ok(()),
    );

    assert_eq!(effects.injection, Ok(None));
    assert_eq!(effects.save, Ok(()));
}

#[test]
fn degraded_final_words_stay_available_for_save_without_replacing_paste_last() {
    use crate::live::state::LiveCaptureMode;
    let state = LiveSessionState::new(LiveSettings::default());
    state
        .remember_completed_transcript("Previous complete result.")
        .unwrap();
    state
        .try_begin_local_start(LiveCaptureMode::Toggle)
        .unwrap();
    state
        .try_begin_listening_from_armed(Default::default())
        .unwrap();
    state.update_final("Earlier segment.");
    state.try_begin_saving(true).unwrap();
    let view = state.mark_transcription_degraded();

    let effects = run_completion_effects_with(
        &view,
        |text| {
            state.remember_completed_transcript(text).unwrap();
        },
        |_| -> Result<(), String> { panic!("incomplete words must not reach the clipboard") },
        || Ok(crate::live::recordings::transcript_text(&view)),
    );

    assert_eq!(effects.injection, Ok(None));
    assert_eq!(effects.save.unwrap().as_deref(), Some("Earlier segment."));
    assert_eq!(
        state.last_completed_transcript().unwrap().text.as_ref(),
        "Previous complete result."
    );
    assert!(!LiveOverlayView::from(&state.finish_saving()).has_final_text);
}

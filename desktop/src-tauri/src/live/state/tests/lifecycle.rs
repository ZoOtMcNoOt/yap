use super::super::*;
use crate::{live::settings::LiveSettings, runtime};

#[test]
fn a_delayed_microphone_check_cannot_clear_a_newer_start_failure() {
    let state = LiveSessionState::new(LiveSettings::default());
    let checking = state.snapshot();
    let blocked = state.block_with_error("Model unavailable.");
    assert!(state
        .update_if_unchanged(&checking, |view| view.error = None)
        .is_none());
    assert_eq!(state.snapshot(), blocked);
}

#[test]
fn listening_reports_the_opened_input_and_keeps_the_saved_preference() {
    let state = LiveSessionState::new(LiveSettings {
        input_device_id: Some("1:USB mic".into()),
        ..LiveSettings::default()
    });
    for (label, recovered) in [("Built-in mic", true), ("USB mic", false)] {
        let armed = state
            .try_begin_local_start(LiveCaptureMode::Toggle)
            .unwrap();
        assert_eq!(armed.input_device_id.as_deref(), Some("1:USB mic"));
        assert!(armed.input_device_label.is_none());
        let view = state
            .try_begin_listening_from_armed(crate::live::devices::ResolvedInputDevice {
                label: Some(label.into()),
                recovered,
            })
            .unwrap();
        assert_eq!(view.input_device_label.as_deref(), Some(label));
        assert_eq!(
            view.preferred_input_device_label.as_deref(),
            Some("USB mic")
        );
        assert_eq!(view.input_device_id, armed.input_device_id);
        assert_eq!(
            view.error.as_deref(),
            recovered.then_some("Selected microphone unavailable. Using another input.")
        );
        state.try_begin_saving(false).unwrap();
        state.finish_saving();
    }
}

#[test]
fn capture_start_cannot_overwrite_a_saving_lease() {
    let state = LiveSessionState::new(LiveSettings::default());
    state.update(|view| view.status = LiveSessionStatus::Armed);
    state.try_begin_saving(false).unwrap();

    assert!(state
        .try_begin_listening_from_armed(Default::default())
        .is_none());
    assert_eq!(state.snapshot().status, LiveSessionStatus::Saving);
}

#[test]
fn route_loss_downgrades_server_to_fallback() {
    let state = LiveSessionState::new(LiveSettings {
        overlay_enabled: true,
        hotkey: Some("Ctrl+Shift+Space".into()),
        paste_hotkey: None,
        capture_mode: LiveCaptureMode::PushToTalk,
        input_device_id: None,
    });
    state.update(|view| {
        view.route = LiveRoute::ServerLive;
        view.status = LiveSessionStatus::Listening;
    });

    let view = state.route_loss(true);

    assert_eq!(view.route, LiveRoute::LocalFallback);
    assert_eq!(
        view.error.as_deref(),
        Some("Server unavailable. Using local fallback.")
    );
}

#[test]
fn toggle_stops_active_capture() {
    let state = LiveSessionState::new(LiveSettings {
        overlay_enabled: true,
        hotkey: Some("Ctrl+Shift+Space".into()),
        paste_hotkey: None,
        capture_mode: LiveCaptureMode::Toggle,
        input_device_id: None,
    });
    state.start(runtime::state::SetupState::FallbackReady, false);

    let view = state.toggle(runtime::state::SetupState::FallbackReady, false);

    assert_eq!(view.status, LiveSessionStatus::Idle);
    assert_eq!(view.route, LiveRoute::None);
}

#[test]
fn start_arms_without_claiming_mic_capture() {
    let state = LiveSessionState::new(LiveSettings {
        overlay_enabled: true,
        hotkey: Some("Ctrl+Shift+Space".into()),
        paste_hotkey: None,
        capture_mode: LiveCaptureMode::PushToTalk,
        input_device_id: None,
    });

    let view = state.start(runtime::state::SetupState::FallbackReady, false);

    assert_eq!(view.status, LiveSessionStatus::Armed);
    assert!(!is_live_capture_active(view.status));
}

#[test]
fn stopping_during_microphone_start_cannot_republish_previous_words() {
    let state = LiveSessionState::new(LiveSettings::default());
    state.update(|view| {
        view.final_text = Some("previous dictation".into());
        view.partial_text = Some("older partial".into());
    });
    state
        .remember_completed_transcript("previous dictation")
        .unwrap();
    state
        .try_begin_local_start(LiveCaptureMode::Toggle)
        .unwrap();
    let saving = state.try_begin_saving(false).unwrap();
    assert!(crate::live::recordings::transcript_text(&saving).is_none());
    assert_eq!(
        state
            .last_completed_transcript()
            .as_deref()
            .map(|last| last.text.as_ref()),
        Some("previous dictation")
    );
}

#[test]
fn only_an_armed_local_start_can_be_cancelled_back_to_idle() {
    let state = LiveSessionState::new(LiveSettings::default());
    state
        .try_begin_local_start(LiveCaptureMode::Toggle)
        .unwrap();

    let cancelled = state.try_cancel_armed_local_start().unwrap();

    assert_eq!(cancelled.status, LiveSessionStatus::Idle);
    assert_eq!(cancelled.route, LiveRoute::None);
    assert_eq!(cancelled.active_capture_mode, None);
    assert!(state.try_cancel_armed_local_start().is_none());

    state
        .try_begin_local_start(LiveCaptureMode::Toggle)
        .unwrap();
    state
        .try_begin_listening_from_armed(Default::default())
        .unwrap();
    assert!(state.try_cancel_armed_local_start().is_none());
    assert_eq!(state.snapshot().status, LiveSessionStatus::Listening);
}

#[test]
fn stop_preserves_final_text() {
    let state = LiveSessionState::new(LiveSettings {
        overlay_enabled: true,
        hotkey: Some("Ctrl+Shift+Space".into()),
        paste_hotkey: None,
        capture_mode: LiveCaptureMode::PushToTalk,
        input_device_id: None,
    });
    state.update(|view| view.status = LiveSessionStatus::Speaking);
    state.update_final("hello.");

    let view = state.stop();

    assert_eq!(view.final_text.as_deref(), Some("hello."));
}

#[test]
fn stream_crash_blocks_without_losing_final_text() {
    let state = LiveSessionState::new(LiveSettings {
        overlay_enabled: true,
        hotkey: Some("Ctrl+Shift+Space".into()),
        paste_hotkey: None,
        capture_mode: LiveCaptureMode::PushToTalk,
        input_device_id: None,
    });
    state.update(|view| view.status = LiveSessionStatus::Speaking);
    state.update_final("kept.");

    let view = state.block_with_error("Live stream stopped.");

    assert_eq!(view.status, LiveSessionStatus::Blocked);
    assert_eq!(view.final_text.as_deref(), Some("kept."));
}

use tauri::Manager;
use tauri_plugin_global_shortcut::Shortcut;

use crate::server_connector::{
    transcribe_microphone, DictationError, DictationResult, MicrophoneInput, ServerConnector,
};
use crate::{live, runtime, runtime_policy, stt};
use tokio::sync::oneshot;

use super::{
    completion::append_error,
    stop::{stop_live_from_app, stop_live_runtime},
};

pub(crate) fn start_live_from_app(app: &tauri::AppHandle) {
    let mode = app
        .state::<live::LiveSessionState>()
        .snapshot()
        .capture_mode;
    let intent = app
        .state::<live::runtime::LiveRuntime>()
        .capture_start_intent();
    start_live_runtime_with_intent(app, mode, intent);
}

/// Start a new local dictation and share only that capture with the approved
/// server. Stop through the ordinary live controls. Cancellation, including
/// dropping the sender, ends only the remote attempt. Previews are replaceable.
pub async fn start_private_dictation(
    app: tauri::AppHandle,
    approved_origin: &str,
    language: &str,
    cancel: oneshot::Receiver<()>,
    on_partial: impl FnMut(&str),
) -> Result<DictationResult, DictationError> {
    let intent = app
        .state::<live::runtime::LiveRuntime>()
        .capture_start_intent();
    let mode = app
        .state::<live::LiveSessionState>()
        .snapshot()
        .capture_mode;
    let connector = app.state::<ServerConnector>();
    let connect = connector.prepare_live_connection(approved_origin)?;
    let worker = app.clone();
    transcribe_microphone(
        connect,
        move |ready| {
            tauri::async_runtime::spawn_blocking(move || {
                start_capture(&worker, mode, intent, Some(ready));
            });
        },
        language,
        cancel,
        on_partial,
    )
    .await
}

enum StartLifecycleResult {
    Complete(Box<live::state::LiveSessionView>),
    CaptureInstalled(live::runtime::LocalCaptureStart),
}

pub(crate) fn configured_hotkey_matches_shortcut(configured: &str, shortcut: &Shortcut) -> bool {
    !configured.trim().is_empty()
        && live::hotkeys::parse_hotkey(configured)
            .map(|configured| configured == *shortcut)
            .unwrap_or(false)
}

pub(crate) fn warm_on_intent(app: &tauri::AppHandle, live_runtime: &live::runtime::LiveRuntime) {
    if app.state::<super::QuitCoordinator>().exit_authorized() {
        return;
    }
    if let Err(error) = live_runtime.request_warm() {
        crate::diagnostics::log(&format!("live warmup skipped: {error}"));
    }
}

pub(crate) fn handle_live_shortcut_action(
    app: tauri::AppHandle,
    action: live::hotkeys::LiveShortcutAction,
) -> Option<live::state::LiveCaptureMode> {
    match action {
        live::hotkeys::LiveShortcutAction::None
        | live::hotkeys::LiveShortcutAction::ScheduleHold(_) => None,
        live::hotkeys::LiveShortcutAction::Start(capture_mode) => {
            let intent = app
                .state::<live::runtime::LiveRuntime>()
                .capture_start_intent();
            let view = start_live_runtime_with_intent(&app, capture_mode, intent);
            view.active_capture_mode
        }
        live::hotkeys::LiveShortcutAction::Stop => {
            stop_live_from_app(&app);
            None
        }
    }
}

pub(crate) fn start_live_runtime_with_intent(
    app: &tauri::AppHandle,
    mode: live::state::LiveCaptureMode,
    intent: live::runtime::StartIntent,
) -> live::state::LiveSessionView {
    start_capture(app, mode, intent, None)
}

fn start_capture(
    app: &tauri::AppHandle,
    active_capture_mode: live::state::LiveCaptureMode,
    intent: live::runtime::StartIntent,
    private: Option<oneshot::Sender<MicrophoneInput>>,
) -> live::state::LiveSessionView {
    let live = app.state::<live::LiveSessionState>();
    let live_runtime = app.state::<live::runtime::LiveRuntime>();
    let result = live_runtime.run_start_lifecycle(intent, || {
        start_live_runtime_serialized(
            app.clone(),
            &live,
            &live_runtime,
            active_capture_mode,
            intent,
            private,
        )
    });
    match result {
        None => live.snapshot(),
        Some(StartLifecycleResult::Complete(view)) => *view,
        Some(StartLifecycleResult::CaptureInstalled(start)) => {
            match live_runtime.complete_local_start(app.clone(), start, intent) {
                Ok(_) => live.snapshot(),
                Err(failure) => {
                    let Some(message) = live_runtime.claim_start_failure(failure) else {
                        return live.snapshot();
                    };
                    let _ = stop_live_runtime(app.clone(), &live, &live_runtime);
                    let view = live.update(|view| {
                        view.error = Some(append_error(view.error.take(), &message));
                        view.route = live::state::LiveRoute::Blocked;
                        view.status = live::state::LiveSessionStatus::Blocked;
                        view.active_capture_mode = None;
                    });
                    if let Err(error) = live::overlay_window::ensure_active(app) {
                        crate::diagnostics::log(&format!(
                            "live overlay model failure show failed: {error}"
                        ));
                    }
                    live::events::emit_session(app, &view);
                    view
                }
            }
        }
    }
}

fn start_live_runtime_serialized(
    app: tauri::AppHandle,
    live: &live::LiveSessionState,
    live_runtime: &live::runtime::LiveRuntime,
    active_capture_mode: live::state::LiveCaptureMode,
    intent: live::runtime::StartIntent,
    private: Option<oneshot::Sender<MicrophoneInput>>,
) -> StartLifecycleResult {
    if live::state::is_live_session_started(live.snapshot().status) || live_runtime.is_active() {
        return StartLifecycleResult::Complete(Box::new(live.snapshot()));
    }

    if app.state::<stt::dispatch::SttState>().is_transcribing() {
        let view = live.block_with_error(stt::error::SttError::Busy.user_message());
        if view.visibility == live::state::LiveOverlayVisibility::Enabled {
            if let Err(error) = live::overlay_window::ensure_active(&app) {
                crate::diagnostics::log(&format!("live overlay busy show failed: {error}"));
            }
        }
        live::events::emit_session(&app, &view);
        return StartLifecycleResult::Complete(Box::new(view));
    }

    let setup = runtime_policy::current_setup_status().runtime_setup_state();
    if live::state::live_route_for(setup, false) == live::state::LiveRoute::Blocked {
        let view = block_for_setup(live, setup);
        if view.visibility == live::state::LiveOverlayVisibility::Enabled {
            if let Err(error) = live::overlay_window::ensure_active(&app) {
                crate::diagnostics::log(&format!("live overlay blocked show failed: {error}"));
            }
        }
        live::events::emit_session(&app, &view);
        return StartLifecycleResult::Complete(Box::new(view));
    }

    let Some(armed) = live.try_begin_local_start(active_capture_mode) else {
        return StartLifecycleResult::Complete(Box::new(live.snapshot()));
    };
    if let Err(error) = live::overlay_window::ensure_active(&app) {
        crate::diagnostics::log(&format!("live overlay initializing show failed: {error}"));
    }
    live::events::emit_session(&app, &armed);

    match live_runtime.start_local_capture(
        app.clone(),
        armed.input_device_id,
        active_capture_mode,
        intent,
        private,
    ) {
        Ok(Some(start)) => {
            let view = live.snapshot();
            if live::state::is_live_capture_active(view.status) {
                if let Err(error) = live::overlay_window::ensure_active(&app) {
                    crate::diagnostics::log(&format!("live overlay start show failed: {error}"));
                }
                live::events::emit_session(&app, &view);
            }
            StartLifecycleResult::CaptureInstalled(start)
        }
        Ok(None) => StartLifecycleResult::Complete(Box::new(live.snapshot())),
        Err(failure) => {
            let Some(message) = live_runtime.claim_start_failure(failure) else {
                return StartLifecycleResult::Complete(Box::new(live.snapshot()));
            };
            let view = live.block_with_error(&message);
            if let Err(error) = live::overlay_window::ensure_active(&app) {
                crate::diagnostics::log(&format!(
                    "live overlay start failure show failed: {error}"
                ));
            }
            live::events::emit_session(&app, &view);
            StartLifecycleResult::Complete(Box::new(view))
        }
    }
}

pub(super) fn block_for_setup(
    live: &live::LiveSessionState,
    setup: runtime::state::SetupState,
) -> live::state::LiveSessionView {
    live.start(setup, false)
}

use tauri::Manager;

use crate::live;

use super::completion::{
    append_error, apply_injection_result, run_completion_effects_with_mode, CompletionMode,
};

pub(crate) fn stop_live_from_app(app: &tauri::AppHandle) {
    let live = app.state::<live::LiveSessionState>();
    let live_runtime = app.state::<live::runtime::LiveRuntime>();
    let _ = stop_live_runtime(app.clone(), &live, &live_runtime);
}

pub(super) struct FinalizationOutcome {
    pub(super) view: live::state::LiveSessionView,
    pub(super) save_error: Option<String>,
}

pub(crate) fn stop_live_runtime(
    app: tauri::AppHandle,
    live: &live::LiveSessionState,
    live_runtime: &live::runtime::LiveRuntime,
) -> live::state::LiveSessionView {
    live_runtime.cancel_pending_start();
    live_runtime.run_stop_lifecycle(|| finalize_live_runtime(app, live, live_runtime, None, None))
}

pub(crate) fn stop_live_runtime_after_crash(
    app: tauri::AppHandle,
    live: &live::LiveSessionState,
    live_runtime: &live::runtime::LiveRuntime,
    session: u64,
    message: &str,
) -> live::state::LiveSessionView {
    live_runtime.run_stop_lifecycle(|| {
        finalize_live_runtime(app, live, live_runtime, Some(session), Some(message))
    })
}

fn finalize_live_runtime(
    app: tauri::AppHandle,
    live: &live::LiveSessionState,
    live_runtime: &live::runtime::LiveRuntime,
    expected_session: Option<u64>,
    completion_error: Option<&str>,
) -> live::state::LiveSessionView {
    finalize_live_runtime_with_mode(
        app,
        live,
        live_runtime,
        expected_session,
        completion_error,
        CompletionMode::Normal,
    )
    .view
}

#[allow(clippy::too_many_arguments)]
pub(super) fn finalize_live_runtime_with_mode(
    app: tauri::AppHandle,
    live: &live::LiveSessionState,
    live_runtime: &live::runtime::LiveRuntime,
    expected_session: Option<u64>,
    completion_error: Option<&str>,
    mode: CompletionMode,
) -> FinalizationOutcome {
    if expected_session.is_some_and(|session| !live_runtime.is_session_current(session)) {
        return FinalizationOutcome {
            view: live.snapshot(),
            save_error: None,
        };
    }
    let Some(saving) = live.try_begin_saving(live_runtime.is_active()) else {
        if let Some(message) = completion_error {
            if let Some(view) = live.update_if_saving(|view| {
                view.transcription_degraded = true;
                view.error = Some(append_error(view.error.take(), message));
            }) {
                live::events::emit_session(&app, &view);
                return FinalizationOutcome {
                    view,
                    save_error: None,
                };
            }
        }
        return FinalizationOutcome {
            view: live.snapshot(),
            save_error: None,
        };
    };
    let injection_target = (mode == CompletionMode::Normal)
        .then(live::injection::capture_target)
        .flatten();

    live::events::emit_session(&app, &saving);
    let finish_report = live_runtime.stop_stream();
    let finish_status = finish_report.status;
    if finish_status.should_report() {
        crate::diagnostics::log(&format!(
            "live stream stop completed with {finish_status:?}"
        ));
    }
    let before_stop = if finish_status.should_report() || completion_error.is_some() {
        live.mark_transcription_degraded()
    } else {
        live.snapshot()
    };
    let mut remembered = None;
    let effects = run_completion_effects_with_mode(
        &before_stop,
        mode,
        |text| remembered = live.remember_completed_transcript(text),
        |text| live::injection::inject_text(&app, injection_target, text),
        || {
            let stop = live_runtime.finish_stop(finish_report);
            live::recordings::save_stop_result(
                &live::recordings::recordings_dir(),
                live_runtime,
                &stop,
                &before_stop,
            )
        },
    );
    let home_path = effects
        .save
        .as_ref()
        .ok()
        .and_then(Option::as_ref)
        .and_then(live::recordings::SavedLiveSession::committed_transcript_path);
    let home_notice_id = remembered
        .as_ref()
        .zip(home_path)
        .and_then(|(remembered, path)| {
            live.remember_home_path(remembered, path)
                .then_some(remembered.notice_id)
        });
    apply_injection_result(live, effects.injection, home_notice_id);
    if let Some(message) = completion_error {
        live.update(|view| {
            view.error = Some(append_error(view.error.take(), message));
        });
    } else if home_path.is_some() && before_stop.completed_final_text().is_none() {
        live.update(|view| {
            view.error
                .get_or_insert_with(|| "Partial transcript saved in Home.".into());
        });
    }
    match effects.save {
        Ok(Some(saved)) => {
            live::events::emit_saved(&app, &saved);
            // The first saved dictation ends the first-run island hold: the
            // user has found dictation, so the island may start tucking away.
            live::overlay_window::end_first_run_hold(&app);
        }
        Ok(None) => {}
        Err(error) => {
            crate::diagnostics::log(&format!("live save failed: {error}"));
            live.update(|view| {
                let save_error = "Couldn't save this recording to Home.";
                view.error = Some(append_error(view.error.take(), save_error));
            });
            return finish_live_finalization(app, live, Some(error));
        }
    }
    finish_live_finalization(app, live, None)
}

fn finish_live_finalization(
    app: tauri::AppHandle,
    live: &live::LiveSessionState,
    save_error: Option<String>,
) -> FinalizationOutcome {
    let view = live.finish_saving();
    if let Err(error) = live::overlay_window::present_completion(&app, &view) {
        crate::diagnostics::log(&format!("live completion overlay update failed: {error}"));
    }
    live::events::emit_session(&app, &view);
    FinalizationOutcome { view, save_error }
}

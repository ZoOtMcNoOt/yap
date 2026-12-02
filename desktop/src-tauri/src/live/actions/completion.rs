use tauri::Manager;

use crate::live;
use crate::live::state::LiveTranscriptDelivery;

pub(super) fn append_error(existing: Option<String>, message: &str) -> String {
    match existing {
        Some(existing) if existing.contains(message) => existing,
        Some(existing) => format!("{existing} {message}"),
        None => message.into(),
    }
}

pub(super) struct CompletionEffects<I, S> {
    pub(super) injection: Result<Option<I>, String>,
    pub(super) save: Result<S, String>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum CompletionMode {
    Normal,
    Quit,
}

#[cfg(test)]
pub(super) fn run_completion_effects_with<I, S>(
    view: &live::state::LiveSessionView,
    remember: impl FnOnce(&str),
    inject: impl FnOnce(&str) -> Result<I, String>,
    save: impl FnOnce() -> Result<S, String>,
) -> CompletionEffects<I, S> {
    run_completion_effects_with_mode(view, CompletionMode::Normal, remember, inject, save)
}

pub(super) fn run_completion_effects_with_mode<I, S>(
    view: &live::state::LiveSessionView,
    mode: CompletionMode,
    remember: impl FnOnce(&str),
    inject: impl FnOnce(&str) -> Result<I, String>,
    save: impl FnOnce() -> Result<S, String>,
) -> CompletionEffects<I, S> {
    let text = live::recordings::completed_transcript_text(view);
    if let Some(text) = text.as_deref() {
        remember(text);
    }
    let injection = match (mode, text) {
        (CompletionMode::Normal, Some(text)) => inject(&text).map(Some),
        (CompletionMode::Normal | CompletionMode::Quit, None) | (CompletionMode::Quit, Some(_)) => {
            Ok(None)
        }
    };
    CompletionEffects {
        injection,
        save: save(),
    }
}

pub(crate) fn inject_last_live_transcript(
    app: &tauri::AppHandle,
    target: Option<live::injection::InjectionTarget>,
) {
    let live = app.state::<live::LiveSessionState>();
    let Some(view) = retry_last_transcript(&live, &live::recordings::recordings_dir(), |text| {
        live::injection::inject_text(app, target, text)
    }) else {
        return;
    };
    if let Err(error) = live::overlay_window::present_completion(app, &view) {
        crate::diagnostics::log(&format!("live paste overlay update failed: {error}"));
    }
    live::events::emit_session(app, &view);
}

pub(super) fn retry_last_transcript(
    live: &live::LiveSessionState,
    recordings_dir: &std::path::Path,
    inject: impl FnOnce(&str) -> Result<live::injection::InjectionOutcome, String>,
) -> Option<live::state::LiveSessionView> {
    let remembered = live.last_completed_transcript()?;
    let result = inject(&remembered.text);
    let keep_home = result.is_ok()
        || remembered.home_path.as_ref().is_some_and(|path| {
            live::recordings::open_committed_live_transcript_from_dir(path, recordings_dir)
                .and_then(crate::file_actions::transcripts::read_open_transcript)
                .is_ok_and(|text| text.strip_suffix('\n') == Some(remembered.text.as_ref()))
        });
    let home_notice_id =
        (keep_home && remembered.home_path.is_some()).then_some(remembered.notice_id);
    update_injection_feedback(result.map(Some), home_notice_id, |delivery| {
        live.finish_paste_retry(&remembered, keep_home, delivery)
    })
}

pub(super) fn apply_injection_result(
    live: &live::LiveSessionState,
    result: Result<Option<live::injection::InjectionOutcome>, String>,
    home_notice_id: Option<u64>,
) -> live::state::LiveSessionView {
    update_injection_feedback(result, home_notice_id, |delivery| {
        Some(live.update(|view| view.delivery = delivery))
    })
    .unwrap_or_else(|| live.snapshot())
}

fn update_injection_feedback(
    result: Result<Option<live::injection::InjectionOutcome>, String>,
    home_notice_id: Option<u64>,
    update: impl FnOnce(Option<LiveTranscriptDelivery>) -> Option<live::state::LiveSessionView>,
) -> Option<live::state::LiveSessionView> {
    let delivery = match result {
        Ok(Some(live::injection::InjectionOutcome::Injected)) => None,
        Ok(Some(live::injection::InjectionOutcome::CopiedOnly(reason))) => {
            crate::diagnostics::log(&format!("live injection copied fallback: {reason}"));
            Some(LiveTranscriptDelivery::COPIED)
        }
        Ok(Some(live::injection::InjectionOutcome::Ignored)) | Ok(None) => {
            return None;
        }
        Err(error) => {
            crate::diagnostics::log(&format!("live transcript injection failed: {error}"));
            Some(home_notice_id.map_or(
                LiveTranscriptDelivery::UNAVAILABLE,
                LiveTranscriptDelivery::copy_from_home,
            ))
        }
    };
    update(delivery)
}

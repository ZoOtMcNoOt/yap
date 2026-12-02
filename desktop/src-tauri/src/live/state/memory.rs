use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
};

#[derive(Clone)]
pub(crate) struct RememberedTranscript {
    pub(crate) text: Arc<str>,
    pub(crate) home_path: Option<PathBuf>,
    pub(crate) notice_id: u64,
}

#[derive(Default)]
pub(super) struct SessionMemory {
    last_completed_transcript: Mutex<Option<Arc<RememberedTranscript>>>,
    startup_shortcut_failures: Mutex<StartupShortcutFailures>,
}

#[derive(Default)]
struct StartupShortcutFailures {
    dictation: bool,
    paste_last: bool,
}

impl SessionMemory {
    pub(super) fn mark_startup_shortcut_failure(&self, is_paste: bool) {
        let mut failures = self
            .startup_shortcut_failures
            .lock()
            .expect("live startup shortcut state poisoned");
        if is_paste {
            failures.paste_last = true;
        } else {
            failures.dictation = true;
        }
    }

    pub(super) fn take_startup_shortcut_failure(&self, is_paste: bool) -> bool {
        let mut failures = self
            .startup_shortcut_failures
            .lock()
            .expect("live startup shortcut state poisoned");
        let failed = if is_paste {
            &mut failures.paste_last
        } else {
            &mut failures.dictation
        };
        std::mem::take(failed)
    }

    pub(super) fn clear_startup_shortcut_failure(&self, is_paste: bool) {
        let _ = self.take_startup_shortcut_failure(is_paste);
    }

    pub(super) fn last_completed_transcript(&self) -> Option<Arc<RememberedTranscript>> {
        self.last_completed_transcript
            .lock()
            .expect("live completed transcript state poisoned")
            .clone()
    }

    pub(super) fn remember_completed_transcript(
        &self,
        text: &str,
    ) -> Option<Arc<RememberedTranscript>> {
        let text = text.trim();
        if text.is_empty() {
            return None;
        }
        let mut slot = self
            .last_completed_transcript
            .lock()
            .expect("live completed transcript state poisoned");
        let remembered = Arc::new(RememberedTranscript {
            text: Arc::from(text),
            home_path: None,
            notice_id: slot
                .as_ref()
                .map_or(0, |last| last.notice_id.wrapping_add(1)),
        });
        *slot = Some(remembered.clone());
        Some(remembered)
    }

    pub(super) fn set_home_path_if_current(
        &self,
        expected: &Arc<RememberedTranscript>,
        path: Option<PathBuf>,
    ) -> bool {
        let mut slot = self
            .last_completed_transcript
            .lock()
            .expect("live completed transcript state poisoned");
        let Some(current) = slot.as_mut() else {
            return false;
        };
        if !Arc::ptr_eq(current, expected) {
            return false;
        }
        if current.home_path != path {
            Arc::make_mut(current).home_path = path;
        }
        true
    }

    pub(super) fn new_capture(&self) {
        let mut slot = self
            .last_completed_transcript
            .lock()
            .expect("live completed transcript state poisoned");
        if let Some(previous) = slot.as_mut() {
            // Preserve Paste last's words, but retire their recovery and all pending retries.
            *previous = Arc::new(RememberedTranscript {
                text: previous.text.clone(),
                home_path: None,
                notice_id: previous.notice_id,
            });
        }
    }
}

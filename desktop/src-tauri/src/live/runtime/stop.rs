#[cfg(test)]
use crate::audio::{
    coordinator::{bounded_sink, SinkKind},
    recording::RecordingSinkHandle,
};
use crate::audio::{recording::RecordingFinalizeResult, session::SessionId};
use std::sync::atomic::Ordering;

use super::{
    log_worker_shutdown_errors, stream_session::StreamFinisher, LiveRuntime, LiveStopResult,
    StreamFinishReport, StreamFinishStatus,
};

impl LiveRuntime {
    pub fn stop(&self) -> LiveStopResult {
        self.cancel_pending_start();
        self.run_stop_lifecycle(|| {
            let stream = self.stop_stream();
            self.finish_stop(stream)
        })
    }

    pub(crate) fn stop_stream(&self) -> StreamFinishReport {
        let (finisher, adapter_status, shutdown_errors) = {
            let mut inner = self.inner.lock().expect("live runtime poisoned");
            let (shutdown_errors, adapter_status) = inner.stop_capture();
            if self.active_session.load(Ordering::Acquire)
                & super::session_identity::CRASH_CLAIM_BIT
                != 0
            {
                inner.notify_commit(None);
            }
            (
                adapter_status
                    .is_none()
                    .then(|| inner.stream_finisher())
                    .flatten(),
                adapter_status,
                shutdown_errors,
            )
        };
        log_worker_shutdown_errors(shutdown_errors);
        let finish_report = adapter_status
            .map(StreamFinishReport::from)
            .unwrap_or_else(|| {
                finisher
                    .as_ref()
                    .map(StreamFinisher::finish_session_report)
                    .unwrap_or_else(|| StreamFinishStatus::NoStream.into())
            });
        let mut inner = self.inner.lock().expect("live runtime poisoned");
        if let Some(evidence) = finish_report.language_evidence.clone() {
            if let Err(error) = inner.append_language_evidence(evidence) {
                crate::diagnostics::log(&format!(
                    "live language evidence persistence failed code=recording_sink message={error}"
                ));
            }
        }
        if finish_report.status.should_retire_stream() {
            inner.retire_stream_detached_reader();
        }
        self.active_session.store(0, Ordering::SeqCst);
        inner.mark_used();
        finish_report
    }

    pub(crate) fn finish_stop(&self, stream: StreamFinishReport) -> LiveStopResult {
        self.stop_completion.complete_with(|| LiveStopResult {
            stream: stream.status,
            transcript_segments: stream.transcript_segments,
            recording: self.finalize_recording(),
        })
    }

    pub(crate) fn finalize_recording(&self) -> Result<Option<RecordingFinalizeResult>, String> {
        self.recording_finalization
            .finalize_with(|| match self.inner.lock() {
                Ok(mut inner) => {
                    let recording = inner.take_recording();
                    let session_id = recording
                        .as_ref()
                        .map(|recording| recording.session_id().clone());
                    let result = recording.map(|recording| recording.finalize()).transpose();
                    inner.notify_commit(match &result {
                        Ok(Some(recording)) => recording.committed.as_ref(),
                        _ => None,
                    });
                    (result, session_id)
                }
                Err(_) => (Err("live runtime became unavailable".into()), None),
            })
    }

    pub(crate) fn recording_finalization_failure(&self) -> Option<(SessionId, String)> {
        self.recording_finalization.failure()
    }

    pub(super) fn ensure_recording_ready_to_start(&self) -> Result<(), String> {
        let prior_recording = self
            .inner
            .lock()
            .map_err(|_| "live runtime became unavailable")?
            .recording_is_present();
        if prior_recording {
            return Err("Previous live recording must be finalized before starting again.".into());
        }
        self.recording_finalization.prepare_for_new_recording()?;
        self.stop_completion.reset()
    }

    #[cfg(test)]
    pub(crate) fn install_unavailable_recording_for_test(&self, session_id: SessionId) {
        let (sink, _receiver) = bounded_sink(SinkKind::Recording, 1);
        self.inner.lock().unwrap().set_recording_for_test(
            RecordingSinkHandle::spawn_unavailable_for_test(sink, session_id),
        );
    }

    #[cfg(test)]
    pub(crate) fn install_panicking_recording_for_test(&self, session_id: SessionId) {
        let (sink, receiver) = bounded_sink(SinkKind::Recording, 1);
        self.inner.lock().unwrap().set_recording_for_test(
            RecordingSinkHandle::spawn_panicking_for_test(sink, receiver, session_id),
        );
    }
}

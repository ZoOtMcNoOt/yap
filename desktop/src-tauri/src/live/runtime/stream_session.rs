use std::sync::{
    atomic::{AtomicBool, AtomicU64, Ordering},
    mpsc, Arc,
};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use crate::language::live_evidence::LiveLanguageEvidence;
use crate::live::transcript_segments::FinalizedTranscriptSegment;

use super::super::stream::StreamMessage;
use super::inference::LiveInferenceBundle;
use super::session_identity::active_session_matches;
use super::stream_events::{LiveStreamEventSink, TauriLiveStreamEventSink};
use super::warmup::SharedWarmup;
use super::worker::join_worker;

mod recognition;

// These are sequential stop phases after the adapter has finished forwarding:
// first wait for FIFO space to enqueue `Finish`, then wait for the stream
// worker to finish its tail and acknowledge it.
const FINISH_ENQUEUE_TIMEOUT: Duration = Duration::from_millis(6000);
const FINISH_ACK_TIMEOUT: Duration = Duration::from_millis(6000);

pub(super) struct SessionStream {
    session: Arc<AtomicU64>,
    samples_tx: mpsc::SyncSender<StreamMessage>,
    cancelled: Arc<AtomicBool>,
    worker: Option<JoinHandle<()>>,
    model_warmup: Option<Arc<SharedWarmup<LiveInferenceBundle>>>,
}

pub(super) struct StreamFinisher {
    samples_tx: mpsc::SyncSender<StreamMessage>,
    session: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StreamFinishStatus {
    Completed,
    BackedUp,
    Disconnected,
    NoStream,
    TimedOut,
}

#[derive(Debug, Clone, PartialEq)]
pub(crate) struct StreamFinishReport {
    pub(crate) status: StreamFinishStatus,
    pub(super) language_evidence: Option<LiveLanguageEvidence>,
    pub(super) processing: Option<StreamProcessingSummary>,
    pub(super) transcript_segments: Vec<FinalizedTranscriptSegment>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct StreamProcessingSummary {
    pub(super) audio_samples: usize,
    pub(super) chunks: usize,
    pub(super) language_switches: usize,
    pub(super) decode_ms: u128,
    pub(super) first_text_ms: Option<u128>,
}

impl From<StreamFinishStatus> for StreamFinishReport {
    fn from(status: StreamFinishStatus) -> Self {
        Self {
            status,
            language_evidence: None,
            processing: None,
            transcript_segments: Vec::new(),
        }
    }
}

impl SessionStream {
    pub(super) fn start(
        inference: LiveInferenceBundle,
        session: u64,
        active_session: Arc<AtomicU64>,
        app: tauri::AppHandle,
        model_warmup: Arc<SharedWarmup<LiveInferenceBundle>>,
    ) -> Self {
        Self::start_with_event_sink(
            inference,
            session,
            active_session,
            Box::new(TauriLiveStreamEventSink::new(app)),
            Some(model_warmup),
        )
    }

    pub(super) fn start_with_event_sink(
        inference: LiveInferenceBundle,
        session: u64,
        active_session: Arc<AtomicU64>,
        events: Box<dyn LiveStreamEventSink>,
        model_warmup: Option<Arc<SharedWarmup<LiveInferenceBundle>>>,
    ) -> Self {
        let (samples_tx, samples_rx) = mpsc::sync_channel::<StreamMessage>(1);
        let cancelled = Arc::new(AtomicBool::new(false));
        let stream_session = Arc::new(AtomicU64::new(session));
        let worker_cancelled = Arc::clone(&cancelled);
        let worker_session = Arc::clone(&stream_session);
        let worker = std::thread::spawn(move || {
            recognition::run(
                inference,
                events,
                active_session,
                worker_session,
                samples_rx,
                worker_cancelled,
            );
        });

        Self {
            session: stream_session,
            samples_tx,
            cancelled,
            worker: Some(worker),
            model_warmup,
        }
    }

    pub(super) fn retarget(&self, session: u64) {
        self.session.store(session, Ordering::SeqCst);
    }

    pub(super) fn sender(&self) -> mpsc::SyncSender<StreamMessage> {
        self.samples_tx.clone()
    }

    pub(super) fn is_running(&self) -> bool {
        self.worker
            .as_ref()
            .is_some_and(|worker| !worker.is_finished())
    }

    pub(super) fn is_finished(&self) -> bool {
        self.worker.as_ref().is_none_or(JoinHandle::is_finished)
    }

    pub(super) fn cancel_reader(&self) {
        self.cancelled.store(true, Ordering::Release);
    }

    pub(super) fn finisher(&self) -> StreamFinisher {
        StreamFinisher::new(self.samples_tx.clone(), self.session.load(Ordering::SeqCst))
    }

    pub(super) fn shutdown(mut self, join_reader: bool) -> Result<(), String> {
        self.cancelled.store(true, Ordering::SeqCst);
        drop(self.samples_tx);
        let result = if join_reader {
            if let Some(handle) = self.worker.take() {
                join_worker(handle)
            } else {
                Ok(())
            }
        } else {
            Ok(())
        };
        if let Some(warmup) = self.model_warmup.take() {
            warmup.release_in_use();
        }
        result
    }

    #[cfg(test)]
    pub(super) fn from_worker_for_test(
        session: u64,
        worker: JoinHandle<()>,
        cancelled: bool,
    ) -> Self {
        let (samples_tx, _samples_rx) = mpsc::sync_channel(1);
        Self {
            session: Arc::new(AtomicU64::new(session)),
            samples_tx,
            cancelled: Arc::new(AtomicBool::new(cancelled)),
            worker: Some(worker),
            model_warmup: None,
        }
    }

    #[cfg(test)]
    pub(super) fn from_channel_for_test(
        session: u64,
        samples_tx: mpsc::SyncSender<StreamMessage>,
        worker: JoinHandle<()>,
    ) -> Self {
        Self {
            session: Arc::new(AtomicU64::new(session)),
            samples_tx,
            cancelled: Arc::new(AtomicBool::new(false)),
            worker: Some(worker),
            model_warmup: None,
        }
    }
}

impl StreamFinisher {
    pub(super) fn new(samples_tx: mpsc::SyncSender<StreamMessage>, session: u64) -> Self {
        Self {
            samples_tx,
            session,
        }
    }

    #[cfg(test)]
    pub(super) fn finish_session(&self) -> StreamFinishStatus {
        self.finish_session_report().status
    }

    pub(super) fn finish_session_report(&self) -> StreamFinishReport {
        self.finish_session_report_with_timeouts(FINISH_ENQUEUE_TIMEOUT, FINISH_ACK_TIMEOUT)
    }

    #[cfg(test)]
    pub(super) fn finish_session_report_for_test(
        &self,
        enqueue_timeout: Duration,
        acknowledgement_timeout: Duration,
    ) -> StreamFinishReport {
        self.finish_session_report_with_timeouts(enqueue_timeout, acknowledgement_timeout)
    }

    fn finish_session_report_with_timeouts(
        &self,
        enqueue_timeout: Duration,
        acknowledgement_timeout: Duration,
    ) -> StreamFinishReport {
        let (done_tx, done_rx) = mpsc::channel();
        let mut message = StreamMessage::Finish {
            session: self.session,
            done: done_tx,
        };
        let started = Instant::now();

        loop {
            match self.samples_tx.try_send(message) {
                Ok(()) => {
                    return match done_rx.recv_timeout(acknowledgement_timeout) {
                        Ok(report) => report,
                        Err(mpsc::RecvTimeoutError::Timeout) => StreamFinishStatus::TimedOut.into(),
                        Err(mpsc::RecvTimeoutError::Disconnected) => {
                            StreamFinishStatus::Disconnected.into()
                        }
                    };
                }
                Err(mpsc::TrySendError::Full(returned)) => {
                    if started.elapsed() >= enqueue_timeout {
                        return StreamFinishStatus::BackedUp.into();
                    }
                    message = returned;
                    std::thread::sleep(Duration::from_millis(10));
                }
                Err(mpsc::TrySendError::Disconnected(_)) => {
                    return StreamFinishStatus::Disconnected.into();
                }
            }
        }
    }
}

impl StreamFinishStatus {
    pub(super) fn should_retire_stream(self) -> bool {
        !matches!(
            self,
            StreamFinishStatus::Completed | StreamFinishStatus::NoStream
        )
    }

    pub(crate) fn should_report(self) -> bool {
        !matches!(
            self,
            StreamFinishStatus::Completed | StreamFinishStatus::NoStream
        )
    }
}

pub(super) fn should_accept_stream_samples(
    message_session: u64,
    active_session: u64,
    stream_session: u64,
) -> bool {
    active_session_matches(active_session, message_session) && message_session == stream_session
}

use std::{sync::atomic::Ordering, time::Duration};

use super::super::stream::{LiveStreamEngine, StreamMessage};
use super::{
    inference::LiveInferenceBundle, log_worker_shutdown_errors, LiveRuntime, ModelMutationLease,
    StartIntent,
};

const LIVE_MODEL_CLEANUP_TIMEOUT: Duration = Duration::from_secs(2);

impl LiveRuntime {
    pub fn is_active(&self) -> bool {
        self.inner
            .lock()
            .expect("live runtime poisoned")
            .is_capturing()
    }

    pub(crate) fn capture_start_intent(&self) -> StartIntent {
        StartIntent(self.start_generation.load(Ordering::Acquire))
    }

    pub(crate) fn start_intent_is_current(&self, intent: StartIntent) -> bool {
        self.start_generation.load(Ordering::Acquire) == intent.0
    }

    pub(crate) fn cancel_pending_start(&self) {
        self.invalidate_pending_start();
        // A normal stop invalidates only the waiting capture start. The shared
        // warmup remains reusable; mutation, idle eviction, and shutdown own
        // the explicit model-cancellation paths.
        self.model_warmup.notify_waiters();
    }

    pub(super) fn cancel_pending_start_and_clear_warmup(&self) -> Result<(), String> {
        self.invalidate_pending_start();
        self.model_warmup
            .clear_idle_with_timeout(LIVE_MODEL_CLEANUP_TIMEOUT)
    }

    fn invalidate_pending_start(&self) {
        self.start_generation.fetch_add(1, Ordering::AcqRel);
    }

    pub(crate) fn run_start_lifecycle<T>(
        &self,
        intent: StartIntent,
        run: impl FnOnce() -> T,
    ) -> Option<T> {
        if self.model_mutation_active.load(Ordering::Acquire) {
            return None;
        }
        let _operation = self.transition.begin_start();
        self.start_intent_is_current(intent).then(run)
    }

    pub(crate) fn run_installed_capture_lifecycle<T>(
        &self,
        intent: StartIntent,
        run: impl FnOnce() -> T,
    ) -> Option<T> {
        let _operation = self.transition.begin_start();
        self.start_intent_is_current(intent).then(run)
    }

    pub(crate) fn run_stop_lifecycle<T>(&self, run: impl FnOnce() -> T) -> T {
        let _operation = self.transition.begin_stop();
        run()
    }

    pub(crate) fn begin_model_mutation(&self) -> Result<ModelMutationLease, String> {
        self.begin_local_runtime_mutation("Stop live before changing local fallback.")
    }

    pub(crate) fn begin_primary_language_mutation(&self) -> Result<ModelMutationLease, String> {
        self.begin_local_runtime_mutation("Stop live before changing the primary language.")
    }

    pub(crate) fn begin_language_support_mutation(&self) -> Result<ModelMutationLease, String> {
        self.begin_local_runtime_mutation("Stop live before changing local language support.")
    }

    fn begin_local_runtime_mutation(
        &self,
        active_message: &'static str,
    ) -> Result<ModelMutationLease, String> {
        self.model_mutation_active
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .map_err(|_| "Another local model change is already in progress.".to_string())?;
        let operation = self.transition.begin_stop_owned();
        let mut lease = ModelMutationLease {
            runtime: self.clone(),
            _operation: operation,
            cancel_pending_start_on_drop: false,
        };

        let mut inner = self.inner.lock().expect("live runtime poisoned");
        if inner.is_capturing() {
            return Err(active_message.to_string());
        }
        self.cancel_pending_start();
        inner.retire_stream();
        drop(inner);
        self.model_warmup
            .clear_idle_with_timeout(LIVE_MODEL_CLEANUP_TIMEOUT)?;
        lease.cancel_pending_start_on_drop = true;
        Ok(lease)
    }

    pub(crate) fn request_warm(&self) -> Result<bool, String> {
        let mut inner = self.inner.lock().expect("live runtime poisoned");
        if self.model_mutation_active.load(Ordering::Acquire) || inner.has_running_stream() {
            return Ok(false);
        }

        // Setup can finish after the previous idle deadline. Start a fresh
        // idle interval while excluding eviction and model mutation.
        let started = self.request_model_warmup()?;
        inner.mark_used();
        Ok(started)
    }

    pub(super) fn request_model_warmup(&self) -> Result<bool, String> {
        self.model_warmup.request("live-model-warmup", || {
            let started = std::time::Instant::now();
            let model = LiveInferenceBundle::load()?;
            crate::diagnostics::log(&format!(
                "live inference bundle loaded elapsed_ms={}",
                started.elapsed().as_millis()
            ));
            Ok(model)
        })
    }

    pub(crate) fn with_replay_engine(
        &self,
        language: &str,
        cancelled: impl Fn() -> bool + Send + 'static,
        decode: impl FnOnce(&mut LiveStreamEngine, &dyn Fn() -> bool) -> Result<String, String>
            + Send
            + 'static,
    ) -> Result<String, String> {
        let busy = "Stop dictation or wait for the local model to finish updating.";
        let _operation = self.transition.try_begin_replay().ok_or(busy)?;
        let sender = {
            let mut inner = self.inner.lock().expect("live runtime poisoned");
            if inner.is_capturing()
                || inner.recording_is_present()
                || self.model_mutation_active.load(Ordering::Acquire)
            {
                return Err(busy.into());
            }
            inner.mark_used();
            inner.replay_sender()?
        };
        let transition = self.transition.clone();
        let interrupted = move || cancelled() || transition.replay_interrupted();
        let stopped = "Transcription stopped. Your recording is unchanged.";
        if interrupted() {
            return Err(stopped.into());
        }
        let language = language.to_owned();
        let replay = move |engine: &mut LiveStreamEngine,
                           primary: &str,
                           interrupted: &dyn Fn() -> bool| {
            if primary != language || engine.language_bcp47() != primary {
                return Err("Primary language changed. Reopen the recording and try again.".into());
            }
            if interrupted() {
                return Err(stopped.into());
            }
            engine.reset();
            let result = decode(engine, interrupted);
            engine.reset();
            if interrupted() {
                return Err(stopped.into());
            }
            result
        };

        if let Some(sender) = sender {
            // The live worker owns the recognizer between dictations. Keep the
            // replay gate until it has reset the engine, including on cancellation.
            let (done, result) = std::sync::mpsc::channel();
            sender
                .try_send(StreamMessage::Replay {
                    run: Box::new(move |engine, primary| replay(engine, primary, &interrupted)),
                    done,
                })
                .map_err(|_| busy)?;
            return result.recv().map_err(|_| stopped)?;
        }

        self.request_model_warmup()?;
        let mut lease = self
            .model_warmup
            .wait_cancellable(&interrupted)?
            .ok_or(stopped)?;
        let bundle = lease.value_mut();
        replay(
            &mut bundle.engine,
            &bundle.primary_language_bcp47,
            &interrupted,
        )
    }

    pub fn unload_if_idle(&self, threshold: Duration) {
        if self.transition.replay_active() {
            return;
        }
        self.run_stop_lifecycle(|| {
            let mut inner = self.inner.lock().expect("live runtime poisoned");
            if inner.is_idle_for(threshold) {
                inner.retire_stream();
                // Periodic lifecycle work must never wait for a native model
                // loader or destructor. This cancels an active load or hands
                // a ready bundle to the model-retirement worker.
                let _ = self.model_warmup.request_idle_clear();
            }
        });
    }

    pub fn shutdown(&self) {
        self.invalidate_pending_start();
        self.model_warmup.cancel_loading();
        self.run_stop_lifecycle(|| {
            let mut inner = self.inner.lock().expect("live runtime poisoned");
            inner.notify_commit(None);
            let (shutdown_errors, _) = inner.stop_capture();
            inner.retire_stream();
            self.active_session.store(0, Ordering::SeqCst);
            drop(inner);
            if let Err(error) = self
                .model_warmup
                .clear_idle_with_timeout(LIVE_MODEL_CLEANUP_TIMEOUT)
            {
                crate::diagnostics::log(&format!(
                    "live model shutdown continued after bounded model cleanup: {error}"
                ));
            }
            let _ = self.finalize_recording();
            log_worker_shutdown_errors(shutdown_errors);
        });
    }
}

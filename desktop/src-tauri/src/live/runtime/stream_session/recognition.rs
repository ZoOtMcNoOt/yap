//! One resident recognizer serves successive dictations and idle replay.
//! Only a matching finish consumes a dictation. Dropping one also drops its
//! undecoded samples, counters and segments before another can start.

use std::sync::{
    atomic::{AtomicBool, AtomicU64, Ordering},
    mpsc, Arc,
};
use std::time::{Duration, Instant};

use crate::audio::frame::PreparedFrame;
use crate::language::live_evidence::LiveLanguageEvidence;
use crate::live::{
    language_router::LanguageAudioAction,
    stream::{self, LiveStreamEngine, StreamLanguageTransition, StreamMessage},
    transcript_segments::FinalizedTranscriptSegment,
};

use super::super::language_session::{LanguageFramePlan, ResidentLanguageSession};
use super::{
    active_session_matches, should_accept_stream_samples, LiveInferenceBundle, LiveStreamEventSink,
    StreamFinishReport, StreamFinishStatus, StreamProcessingSummary,
};

mod chunks;
use chunks::DecodeBuffer;

const TARGET_SAMPLE_RATE: u64 = 16_000;

struct Recognizer {
    engine: LiveStreamEngine,
    language: ResidentLanguageSession,
    events: Box<dyn LiveStreamEventSink>,
    active_session: Arc<AtomicU64>,
}

struct Dictation {
    id: u64,
    phase: Phase,
    buffer: DecodeBuffer,
    profile: StreamProfile,
    segments: Vec<FinalizedTranscriptSegment>,
    segment_start: u64,
}

#[derive(PartialEq)]
enum Phase {
    Running,
    // No engine stream belongs to this dictation, so it must never be flushed.
    StartFailed,
    // Stop accepting frames but finish the audio already routed to the engine.
    RoutingFailed,
}

pub(super) fn run(
    inference: LiveInferenceBundle,
    events: Box<dyn LiveStreamEventSink>,
    active_session: Arc<AtomicU64>,
    stream_session: Arc<AtomicU64>,
    samples: mpsc::Receiver<StreamMessage>,
    cancelled: Arc<AtomicBool>,
) {
    let mut recognizer = Recognizer {
        engine: inference.engine,
        language: ResidentLanguageSession::new(
            inference.language_pipeline,
            inference.primary_language_bcp47,
            inference.initial_language_degradation,
            inference.language_mode,
        ),
        events,
        active_session,
    };
    let mut current: Option<Dictation> = None;
    while !cancelled.load(Ordering::Relaxed) {
        let message = match samples.recv_timeout(Duration::from_millis(100)) {
            Ok(message) => message,
            Err(mpsc::RecvTimeoutError::Timeout) => continue,
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        };
        match message {
            StreamMessage::PreparedFrames { session, frames } => {
                recognizer.process_batch(&mut current, session, frames, &stream_session);
            }
            StreamMessage::Replay { run, done } => {
                let result = if current.is_none()
                    && recognizer.active_session.load(Ordering::Acquire) == 0
                {
                    run(
                        &mut recognizer.engine,
                        recognizer.language.primary_language_bcp47(),
                    )
                } else {
                    Err("Stop dictation before transcribing a recording.".into())
                };
                let _ = done.send(result);
            }
            StreamMessage::Finish { session, done } => {
                let report = match current.take_if(|d| d.id == session) {
                    Some(dictation) => recognizer.finish(dictation),
                    None => StreamFinishStatus::NoStream.into(),
                };
                let _ = done.send(report);
            }
        }
    }
}

impl Recognizer {
    fn process_batch(
        &mut self,
        current: &mut Option<Dictation>,
        session: u64,
        frames: Vec<PreparedFrame>,
        stream_session: &AtomicU64,
    ) {
        // Capture can change owners in the middle of a batch.
        for frame in frames {
            if !should_accept_stream_samples(
                session,
                self.active_session.load(Ordering::SeqCst),
                stream_session.load(Ordering::SeqCst),
            ) {
                break;
            }
            if current.as_ref().is_some_and(|d| d.id != session) {
                *current = None;
            }
            let dictation = current.get_or_insert_with(|| self.begin(session));
            if dictation.phase != Phase::Running {
                break;
            }
            if let Err(error) = self.process_frame(dictation, frame) {
                crate::diagnostics::log(&format!(
                    "live language routing failed code=runtime_contract message={error}"
                ));
                dictation.phase = Phase::RoutingFailed;
                self.events.mark_transcription_unavailable();
                break;
            }
        }
    }

    fn begin(&mut self, id: u64) -> Dictation {
        let profile = StreamProfile::new();
        let phase = match self
            .engine
            .reset_for_language(self.language.primary_language_bcp47())
        {
            Ok(()) => {
                if self.language.begin_session() {
                    self.events.mark_language_routing_degraded();
                }
                Phase::Running
            }
            Err(error) => {
                crate::diagnostics::log(&format!(
                    "live language session initialization failed code={}",
                    error.code()
                ));
                self.events.mark_transcription_unavailable();
                Phase::StartFailed
            }
        };
        Dictation {
            id,
            phase,
            buffer: DecodeBuffer::new(stream::chunk_samples()),
            profile,
            segments: Vec::new(),
            segment_start: 0,
        }
    }

    fn process_frame(
        &mut self,
        dictation: &mut Dictation,
        frame: PreparedFrame,
    ) -> Result<(), String> {
        let LanguageFramePlan {
            actions,
            direct_primary_frame,
            return_to_primary,
            degradation_started,
        } = self.language.push(frame)?;
        self.apply_language_actions(dictation, actions)?;
        let primary = self.language.primary_language_bcp47();
        if (return_to_primary || direct_primary_frame.is_some())
            && self.engine.language_bcp47() != primary
        {
            let primary = primary.to_owned();
            self.switch_language(dictation, &primary)?;
        }
        if let Some(frame) = direct_primary_frame {
            self.feed(dictation, &frame.samples);
        }
        if degradation_started {
            self.events.mark_language_routing_degraded();
        }
        Ok(())
    }

    fn finish(&mut self, mut dictation: Dictation) -> StreamFinishReport {
        let evidence = match dictation.phase {
            Phase::Running => self.finish_language(&mut dictation),
            Phase::StartFailed | Phase::RoutingFailed => Err(()),
        };
        if dictation.phase != Phase::StartFailed {
            self.flush(&mut dictation);
            let started = Instant::now();
            let text = self.engine.finish();
            dictation.profile.decode_elapsed += started.elapsed();
            if let Some(text) = text {
                self.publish_final(&mut dictation, &text, self.engine.language_bcp47());
            }
        }
        if let Err(error) = self
            .engine
            .reset_for_language(self.language.primary_language_bcp47())
        {
            crate::diagnostics::log(&format!(
                "live stream primary-language reset failed code={}",
                error.code()
            ));
        }
        let Ok(language_evidence) = evidence else {
            return StreamFinishStatus::Disconnected.into();
        };
        crate::stt::log_stt(&dictation.profile.summary(dictation.id));
        StreamFinishReport {
            status: StreamFinishStatus::Completed,
            language_evidence,
            processing: Some(dictation.profile.processing_summary()),
            transcript_segments: dictation.segments,
        }
    }

    fn finish_language(
        &mut self,
        dictation: &mut Dictation,
    ) -> Result<Option<LiveLanguageEvidence>, ()> {
        let plan = self.language.finish().map_err(|error| {
            crate::diagnostics::log(&format!(
                "live language evidence finalization failed code=invalid_evidence message={error}"
            ));
            self.events.mark_language_routing_degraded();
        })?;
        self.apply_language_actions(dictation, plan.actions)
            .map_err(|error| {
                crate::diagnostics::log(&format!(
                    "live language tail routing failed code=runtime_contract message={error}"
                ));
                self.events.mark_language_routing_degraded();
            })?;
        Ok(plan.evidence)
    }

    fn apply_language_actions(
        &mut self,
        dictation: &mut Dictation,
        actions: Vec<LanguageAudioAction>,
    ) -> Result<(), String> {
        for action in actions {
            match action {
                LanguageAudioAction::Feed {
                    language_bcp47,
                    audio,
                } => {
                    if self.engine.language_bcp47() != language_bcp47 {
                        return Err("language audio did not match the active ASR stream".into());
                    }
                    self.feed(dictation, &audio.samples);
                }
                LanguageAudioAction::Switch(transition) => {
                    if self.engine.language_bcp47() != transition.from_language_bcp47 {
                        return Err(
                            "language transition did not match the active ASR stream".into()
                        );
                    }
                    self.switch_language(dictation, &transition.to_language_bcp47)?;
                }
            }
        }
        Ok(())
    }

    fn switch_language(&mut self, dictation: &mut Dictation, next: &str) -> Result<(), String> {
        self.flush(dictation);
        let previous = self.engine.language_bcp47().to_owned();
        let started = Instant::now();
        let transition = self
            .engine
            .transition_language(next)
            .map_err(|error| error.to_string())?;
        dictation.profile.decode_elapsed += started.elapsed();
        if let StreamLanguageTransition::Switched { finalized_text } = transition {
            dictation.profile.language_switches += 1;
            if let Some(text) = finalized_text {
                self.publish_final(dictation, &text, &previous);
            }
            dictation.segment_start = dictation.profile.audio_samples as u64;
        }
        Ok(())
    }

    fn feed(&mut self, dictation: &mut Dictation, samples: &[f32]) {
        dictation.buffer.push(samples, |chunk| {
            self.decode(dictation.id, &mut dictation.profile, chunk);
        });
    }

    fn flush(&mut self, dictation: &mut Dictation) {
        dictation
            .buffer
            .flush(|chunk| self.decode(dictation.id, &mut dictation.profile, chunk));
    }

    fn decode(&mut self, session: u64, profile: &mut StreamProfile, samples: &[f32]) {
        profile.audio_samples += samples.len();
        profile.chunks += 1;
        let started = Instant::now();
        let text = self.engine.accept_samples(samples);
        profile.decode_elapsed += started.elapsed();
        if let Some(text) = text {
            profile.mark_first_text();
            if active_session_matches(self.active_session.load(Ordering::SeqCst), session) {
                self.events.publish_partial(&text);
            }
        }
    }

    fn publish_final(&self, dictation: &mut Dictation, text: &str, language: &str) {
        if !active_session_matches(self.active_session.load(Ordering::SeqCst), dictation.id) {
            return;
        }
        dictation.record_segment(text, language);
        self.events.publish_final(text);
        self.events.return_to_listening();
    }
}

impl Dictation {
    fn record_segment(&mut self, text: &str, language_bcp47: &str) {
        let text = text.trim();
        let end_sample = self.profile.audio_samples as u64;
        if text.is_empty() || end_sample <= self.segment_start {
            return;
        }
        let start_ms = self.segment_start * 1_000 / TARGET_SAMPLE_RATE;
        let end_ms = end_sample * 1_000 / TARGET_SAMPLE_RATE;
        if end_ms <= start_ms {
            return;
        }
        self.segments.push(FinalizedTranscriptSegment {
            text: text.to_owned(),
            start_ms,
            end_ms,
            language_bcp47: language_bcp47.to_owned(),
        });
    }
}

struct StreamProfile {
    started: Instant,
    first_text: Option<Duration>,
    decode_elapsed: Duration,
    audio_samples: usize,
    chunks: usize,
    language_switches: usize,
}

impl StreamProfile {
    fn new() -> Self {
        Self {
            started: Instant::now(),
            first_text: None,
            decode_elapsed: Duration::ZERO,
            audio_samples: 0,
            chunks: 0,
            language_switches: 0,
        }
    }

    fn mark_first_text(&mut self) {
        self.first_text
            .get_or_insert_with(|| self.started.elapsed());
    }

    fn summary(&self, session: u64) -> String {
        let audio_ms = self.audio_samples as u64 * 1000 / TARGET_SAMPLE_RATE;
        let first_text_ms = self
            .first_text
            .map(|duration| duration.as_millis().to_string())
            .unwrap_or_else(|| "none".into());
        format!(
            "live nemotron profile session={} chunks={} language_switches={} audio_ms={} decode_ms={} first_text_ms={}",
            session,
            self.chunks,
            self.language_switches,
            audio_ms,
            self.decode_elapsed.as_millis(),
            first_text_ms
        )
    }

    fn processing_summary(&self) -> StreamProcessingSummary {
        StreamProcessingSummary {
            audio_samples: self.audio_samples,
            chunks: self.chunks,
            language_switches: self.language_switches,
            decode_ms: self.decode_elapsed.as_millis(),
            first_text_ms: self.first_text.map(|duration| duration.as_millis()),
        }
    }
}

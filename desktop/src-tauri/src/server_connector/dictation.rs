//! Explicit private dictation from a new live capture or a selected local recording.
//! This module owns the wire exchange. It never writes recording artifacts.
use std::{fmt, future::Future, time::Duration};

use tokio::{sync::oneshot, time::timeout};

use super::{
    hex_sha256, AuthenticatedLiveConnection as Connection, AuthenticatedLiveError,
    AuthenticatedLiveMessage as Message, ServerConnector,
};
use crate::audio::{
    recording::{CommittedCapture, DictationAudio},
    session::{validate_bcp47_hint, SessionId, SessionMetadata},
};

mod exchange;
mod microphone;
pub(crate) use microphone::MicrophoneInput;
mod packets;
mod replies;
use packets::MAX_SAMPLES;

const REPLY_TIMEOUT: Duration = Duration::from_secs(10);

/// A verified remote result. The original recording and local text are unchanged.
pub struct DictationResult {
    pub capture_session_id: SessionId,
    pub capture_manifest_sha256: String,
    pub language_bcp47: String,
    pub transcript: String,
    pub model_id: String,
    pub model_revision: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DictationError {
    InvalidSelection,
    Cancelled,
    Interrupted,
    Connection(AuthenticatedLiveError),
    Busy,
    Rejected,
    Protocol,
}

impl From<AuthenticatedLiveError> for DictationError {
    fn from(error: AuthenticatedLiveError) -> Self {
        Self::Connection(error)
    }
}

impl fmt::Display for DictationError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::InvalidSelection => {
                "Select a complete, short microphone dictation and a fixed language."
            }
            Self::Interrupted => "Private dictation could not verify a continuous local recording.",
            Self::Cancelled => "Private dictation cancelled.",
            Self::Connection(error) => return error.fmt(f),
            Self::Busy => "The private dictation service is busy.",
            Self::Rejected => "The private server declined this dictation.",
            Self::Protocol => "The private server returned an inconsistent dictation result.",
        })
    }
}

impl std::error::Error for DictationError {}

impl ServerConnector {
    /// Send one selected local recording to the explicitly approved origin.
    /// Sending or dropping the cancellation sender stops this attempt. The
    /// callback receives replaceable previews and should return promptly.
    pub async fn transcribe_selected_dictation(
        &self,
        approved_origin: &str,
        selected: &CommittedCapture,
        language: &str,
        cancel: oneshot::Receiver<()>,
        on_partial: impl FnMut(&str),
    ) -> Result<DictationResult, DictationError> {
        let connect = self.prepare_live_connection(approved_origin)?;
        transcribe(connect, selected, language, cancel, on_partial).await
    }
}

pub(super) async fn transcribe(
    connect: impl Future<Output = Result<Connection, AuthenticatedLiveError>>,
    selected: &CommittedCapture,
    language: &str,
    cancel: oneshot::Receiver<()>,
    on_partial: impl FnMut(&str),
) -> Result<DictationResult, DictationError> {
    let prepare = async {
        let selected = selected.clone();
        tokio::task::spawn_blocking(move || selected.dictation_audio(MAX_SAMPLES))
            .await
            .map_err(|_| DictationError::InvalidSelection)?
            .map_err(|_| DictationError::InvalidSelection)
    };
    run(connect, prepare, language, cancel, on_partial).await
}

pub(crate) async fn transcribe_microphone(
    connect: impl Future<Output = Result<Connection, AuthenticatedLiveError>>,
    start: impl FnOnce(oneshot::Sender<MicrophoneInput>),
    language: &str,
    cancel: oneshot::Receiver<()>,
    on_partial: impl FnMut(&str),
) -> Result<DictationResult, DictationError> {
    let prepare = async {
        let (ready, installed) = oneshot::channel();
        start(ready);
        installed.await.map_err(|_| DictationError::Interrupted)
    };
    run(connect, prepare, language, cancel, on_partial).await
}

async fn run<S: AudioSource>(
    connect: impl Future<Output = Result<Connection, AuthenticatedLiveError>>,
    prepare: impl Future<Output = Result<S, DictationError>>,
    language: &str,
    mut cancel: oneshot::Receiver<()>,
    on_partial: impl FnMut(&str),
) -> Result<DictationResult, DictationError> {
    if language.eq_ignore_ascii_case("auto")
        || language.eq_ignore_ascii_case("und")
        || validate_bcp47_hint(language).is_err()
    {
        return Err(DictationError::InvalidSelection);
    }
    // Bind the origin first, but never poll for credentials before local readiness.
    let establish = async {
        let source = prepare.await?;
        let connection = timeout(REPLY_TIMEOUT, connect)
            .await
            .map_err(|_| AuthenticatedLiveError::Timeout)??;
        Ok::<_, DictationError>((connection, source))
    };
    let (connection, source) = tokio::select! {
        biased;
        _ = &mut cancel => return Err(DictationError::Cancelled),
        ready = establish => ready?,
    };
    exchange::stream(connection, source, language, cancel, on_partial).await
}

pub(super) trait AudioSource {
    fn metadata(&self) -> &SessionMetadata;
    async fn next_packet(&mut self, start: usize) -> Result<Option<Vec<u8>>, DictationError>;
    async fn verify(self) -> Result<DictationAudio, DictationError>;
}

impl AudioSource for DictationAudio {
    fn metadata(&self) -> &SessionMetadata {
        &self.metadata
    }

    async fn next_packet(&mut self, start: usize) -> Result<Option<Vec<u8>>, DictationError> {
        let samples = self.pcm().len() / 2;
        if start == samples {
            return Ok(None);
        }
        if start > 0 {
            tokio::time::sleep(packets::INTERVAL).await;
        }
        let end = packets::next_end(start).min(samples);
        Ok(Some(self.pcm()[start * 2..end * 2].to_vec()))
    }

    async fn verify(self) -> Result<DictationAudio, DictationError> {
        Ok(self)
    }
}

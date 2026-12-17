//! One explicit replay of an already committed dictation at microphone speed.
//! This module owns the wire exchange. It never writes recording artifacts.
use std::{fmt, time::Duration};

use serde_json::{json, Value};
use tokio::{
    sync::oneshot,
    time::{timeout, Instant},
};

use super::{
    hex_sha256, AuthenticatedLiveConnection as Connection, AuthenticatedLiveError,
    AuthenticatedLiveMessage as Message, ServerConnector,
};
use crate::audio::{
    recording::{CommittedCapture, DictationAudio},
    session::{validate_bcp47_hint, SessionId},
};

mod packets;
mod replies;
use packets::{packets, MAX_SAMPLES};
use replies::{Event, Replies};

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
    connect: impl std::future::Future<Output = Result<Connection, AuthenticatedLiveError>>,
    selected: &CommittedCapture,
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
    let selected = selected.clone();
    let prepare = async move {
        let audio = tokio::task::spawn_blocking(move || selected.dictation_audio(MAX_SAMPLES))
            .await
            .map_err(|_| DictationError::InvalidSelection)?
            .map_err(|_| DictationError::InvalidSelection)?;
        let connection = timeout(REPLY_TIMEOUT, connect)
            .await
            .map_err(|_| AuthenticatedLiveError::Timeout)??;
        Ok::<_, DictationError>((connection, audio))
    };
    let (connection, audio) = tokio::select! {
        biased;
        _ = &mut cancel => return Err(DictationError::Cancelled),
        ready = prepare => ready?,
    };
    stream(connection, audio, language, cancel, on_partial).await
}

async fn stream(
    mut connection: Connection,
    audio: DictationAudio,
    language: &str,
    mut cancel: oneshot::Receiver<()>,
    mut on_partial: impl FnMut(&str),
) -> Result<DictationResult, DictationError> {
    // A fresh attempt must never inherit a retained decoder or terminal reply.
    let id = SessionId::generate().map_err(|_| DictationError::InvalidSelection)?;
    let mut replies = Replies::new(&id);
    let start = start_event(&id, &audio, language);
    send(&connection, start).await?;
    let mut sequence = 1;
    tokio::select! {
        biased;
        _ = &mut cancel => return cancel_session(&connection, &id, sequence).await,
        reply = timeout(REPLY_TIMEOUT, replies.next(&mut connection)) => {
            if !matches!(reply.map_err(|_| AuthenticatedLiveError::Timeout)??, Event::Accepted) {
                return Err(DictationError::Protocol);
            }
        }
    }

    for packet in packets(audio.pcm()) {
        if packet.sequence > 1 {
            let next = Instant::now() + packets::INTERVAL;
            loop {
                tokio::select! {
                    biased;
                    _ = &mut cancel => return cancel_session(&connection, &id, sequence).await,
                    reply = replies.next(&mut connection) => match reply? {
                        Event::Partial(text) => on_partial(&text),
                        _ => return Err(DictationError::Protocol),
                    },
                    _ = tokio::time::sleep_until(next) => break,
                }
            }
        }
        // Complete a declaration and its bytes together. A cancel between
        // them would be interpreted as malformed audio by the server.
        send(&connection, packet.declaration(&id)).await?;
        connection
            .send(Message::Binary(packet.payload.to_vec()))
            .await?;
        sequence = packet.sequence + 1;
    }
    if !matches!(cancel.try_recv(), Err(oneshot::error::TryRecvError::Empty)) {
        return cancel_session(&connection, &id, sequence).await;
    }
    let finish = json!({
        "schemaVersion": 1,
        "sessionId": id,
        "eventType": "session.finish",
        "eventSequence": sequence,
        "lastAudioEventSequence": sequence - 1,
        "captureManifestSha256": audio.manifest_sha256,
    });
    send(&connection, finish).await?;
    tokio::select! {
        biased;
        _ = cancel => cancel_session(&connection, &id, sequence + 1).await,
        reply = timeout(REPLY_TIMEOUT, replies.finish(&mut connection, &audio, language, on_partial)) =>
            reply.map_err(|_| AuthenticatedLiveError::Timeout)?,
    }
}

fn start_event(id: &SessionId, audio: &DictationAudio, language: &str) -> Value {
    let mut metadata = audio.metadata.clone();
    metadata.session_id = id.clone();
    metadata.locale_hint_bcp47 = None;
    metadata.country_code_hint = None;
    metadata.preferred_languages_bcp47.clear();
    json!({
        "schemaVersion": 1,
        "sessionId": id,
        "eventSequence": 0,
        "eventType": "session.start",
        "route": "server_live",
        "languageBcp47": language,
        "metadata": metadata,
        "tracks": [{
            "trackId": "mic",
            "source": {"kind": "captured", "source": "microphone"},
            "deviceId": null,
            "originalSampleRateHz": 16_000,
            "originalChannels": 1,
        }],
    })
}

async fn send(connection: &Connection, event: Value) -> Result<(), DictationError> {
    connection.send(Message::Text(event.to_string())).await?;
    Ok(())
}

async fn cancel_session(
    connection: &Connection,
    id: &SessionId,
    sequence: usize,
) -> Result<DictationResult, DictationError> {
    let _ = send(
        connection,
        json!({
            "schemaVersion": 1,
            "sessionId": id,
            "eventSequence": sequence,
            "eventType": "session.cancel",
            "reason": "cancelled",
        }),
    )
    .await;
    Err(DictationError::Cancelled)
}

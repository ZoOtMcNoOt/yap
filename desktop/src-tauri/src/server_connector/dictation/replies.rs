//! Validate server order and bind the terminal pair to the selected local commit.
use serde::Deserialize;
use time::{format_description::well_known::Rfc3339, OffsetDateTime};

use super::{
    AuthenticatedLiveError, Connection, DictationAudio, DictationError, DictationResult, Message,
    SessionId,
};
use crate::server_connector::batch::{
    validate_transcript_identity, AlignmentStatus, AlignmentUnavailableReason,
    TranscriptResultRevision,
};

const MAX_TEXT_BYTES: usize = 8192;
// Pinned to the server serving lock. The signed cross-language test compares
// the returned provenance against this independently built client.
const MODEL: &str = "nvidia/nemotron-3.5-asr-streaming-0.6b";
const MODEL_REVISION: &str = "f3d333391852ba876df169dcc9ba902d25b6ab0b";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Envelope {
    schema_version: u16,
    session_id: String,
    event_sequence: u64,
    #[serde(flatten)]
    event: WireEvent,
}

#[derive(Deserialize)]
#[serde(
    tag = "eventType",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
enum WireEvent {
    #[serde(rename = "session.accepted")]
    Accepted { accepted_at_utc: String },
    #[serde(rename = "transcript.partial")]
    Partial {
        revision: u64,
        text: String,
        stable_through_ms: u64,
    },
    #[serde(rename = "transcript.final")]
    Final {
        final_event_id: String,
        result: Box<TranscriptResultRevision>,
    },
    #[serde(rename = "session.finished")]
    Finished {
        final_event_id: String,
        status: String,
    },
    #[serde(rename = "session.error")]
    Error {
        error: ErrorCode,
        #[serde(rename = "final")]
        terminal: bool,
    },
}

#[derive(Deserialize)]
struct ErrorCode {
    code: String,
}

pub(super) enum Event {
    Accepted,
    Partial(String),
    Final(String, Box<TranscriptResultRevision>),
    Finished(String),
}

pub(super) struct Replies<'a> {
    id: &'a SessionId,
    sequence: u64,
    revision: u64,
}

impl<'a> Replies<'a> {
    pub(super) fn new(id: &'a SessionId) -> Self {
        Self {
            id,
            sequence: 0,
            revision: 0,
        }
    }

    pub(super) async fn next(
        &mut self,
        connection: &mut Connection,
    ) -> Result<Event, DictationError> {
        let message = connection
            .receive()
            .await?
            .ok_or(AuthenticatedLiveError::Closed)?;
        let Message::Text(text) = message else {
            return Err(DictationError::Protocol);
        };
        self.validate(&text)
    }

    fn validate(&mut self, text: &str) -> Result<Event, DictationError> {
        let event: Envelope = serde_json::from_str(text).map_err(|_| DictationError::Protocol)?;
        if event.schema_version != 1
            || event.session_id != self.id.as_str()
            || event.event_sequence != self.sequence
        {
            return Err(DictationError::Protocol);
        }
        self.sequence += 1;
        match event.event {
            WireEvent::Accepted { accepted_at_utc }
                if event.event_sequence == 0
                    && accepted_at_utc.ends_with('Z')
                    && OffsetDateTime::parse(&accepted_at_utc, &Rfc3339).is_ok() =>
            {
                Ok(Event::Accepted)
            }
            WireEvent::Partial {
                revision,
                text,
                stable_through_ms: 0,
            } if revision > self.revision
                && revision < super::packets::MAX_FRAMES as u64
                && text.len() <= MAX_TEXT_BYTES
                && !text.contains('\0') =>
            {
                self.revision = revision;
                Ok(Event::Partial(text))
            }
            WireEvent::Final {
                final_event_id,
                result,
            } if SessionId::new(&final_event_id).is_ok() => {
                Ok(Event::Final(final_event_id, result))
            }
            WireEvent::Finished {
                final_event_id,
                status,
            } if status == "complete" && SessionId::new(&final_event_id).is_ok() => {
                Ok(Event::Finished(final_event_id))
            }
            WireEvent::Error {
                error,
                terminal: true,
            } => Err(if error.code == "LIVE_CAPACITY_EXCEEDED" {
                DictationError::Busy
            } else {
                DictationError::Rejected
            }),
            _ => Err(DictationError::Protocol),
        }
    }

    pub(super) async fn finish(
        &mut self,
        connection: &mut Connection,
        audio: &DictationAudio,
        language: &str,
        mut on_partial: impl FnMut(&str),
    ) -> Result<DictationResult, DictationError> {
        let (final_id, result) = loop {
            match self.next(connection).await? {
                Event::Partial(text) => on_partial(&text),
                Event::Final(id, result) => break (id, result),
                _ => return Err(DictationError::Protocol),
            }
        };
        let samples = audio.pcm().len() as u64 / 2;
        validate_transcript_identity(
            &result,
            self.id.as_str(),
            &audio.manifest_sha256,
            language,
            samples,
            samples.div_ceil(16),
        )
        .map_err(|_| DictationError::Protocol)?;
        let [model] = result.model_provenance.as_slice() else {
            return Err(DictationError::Protocol);
        };
        if result.status != "complete"
            || result.requires_speaker_result()
            || result.transcript.len() > MAX_TEXT_BYTES
            || result.alignment.status != AlignmentStatus::Unavailable
            || result.alignment.reason != Some(AlignmentUnavailableReason::ProviderUnsupported)
            || model.model_id != MODEL
            || model.revision != MODEL_REVISION
            || model.calibration_revision != "asr-not-applicable"
        {
            return Err(DictationError::Protocol);
        }
        if !matches!(self.next(connection).await?, Event::Finished(id) if id != final_id) {
            return Err(DictationError::Protocol);
        }
        Ok(DictationResult {
            capture_session_id: audio.metadata.session_id.clone(),
            capture_manifest_sha256: audio.manifest_sha256.clone(),
            language_bcp47: language.to_owned(),
            transcript: result.transcript,
            model_id: model.model_id.clone(),
            model_revision: model.revision.clone(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn previews_may_coalesce_but_never_rewind_or_skip_server_events() {
        let id = SessionId::generate().unwrap();
        let accepted = json!({
            "schemaVersion": 1, "sessionId": id, "eventSequence": 0,
            "eventType": "session.accepted", "acceptedAtUtc": "2026-10-01T00:00:00Z"
        })
        .to_string();
        let partial = |sequence, revision, stable| {
            json!({
                "schemaVersion": 1, "sessionId": id, "eventSequence": sequence,
                "eventType": "transcript.partial", "revision": revision, "stableThroughMs": stable,
                "text": "draft"
            })
            .to_string()
        };
        for invalid in [
            partial(2, 3, 0),
            partial(2, 2, 0),
            partial(3, 4, 0),
            partial(2, 4, 1),
        ] {
            let mut replies = Replies::new(&id);
            assert!(matches!(replies.validate(&accepted), Ok(Event::Accepted)));
            assert!(matches!(
                replies.validate(&partial(1, 3, 0)),
                Ok(Event::Partial(_))
            ));
            assert!(matches!(
                replies.validate(&invalid),
                Err(DictationError::Protocol)
            ));
        }
    }
}

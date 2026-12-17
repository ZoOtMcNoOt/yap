//! One ordered wire exchange shared by live capture and paced replay.
use std::future::Future;

use serde_json::{json, Value};
use tokio::{sync::oneshot, time::timeout};

use super::{
    packets::Packet,
    replies::{Event, Replies},
    AudioSource, AuthenticatedLiveError, Connection, DictationError, DictationResult, Message,
    SessionId, SessionMetadata, REPLY_TIMEOUT,
};

pub(super) async fn stream(
    connection: Connection,
    source: impl AudioSource,
    language: &str,
    cancel: oneshot::Receiver<()>,
    on_partial: impl FnMut(&str),
) -> Result<DictationResult, DictationError> {
    // Each attempt needs a fresh decoder and terminal replay identity.
    let id = SessionId::generate().map_err(|_| DictationError::InvalidSelection)?;
    let mut exchange = Exchange {
        id: &id,
        connection,
        replies: Replies::new(&id),
        sequence: 0,
        cancel,
        on_partial,
    };
    let result = exchange.run(source, language).await;
    if matches!(
        result,
        Err(DictationError::Cancelled | DictationError::Interrupted)
    ) {
        let _ = exchange
            .send(json!({
                "schemaVersion": 1,
                "sessionId": id,
                "eventSequence": exchange.sequence,
                "eventType": "session.cancel",
                "reason": "cancelled",
            }))
            .await;
    }
    result
}

struct Exchange<'a, F> {
    id: &'a SessionId,
    connection: Connection,
    replies: Replies<'a>,
    sequence: usize,
    cancel: oneshot::Receiver<()>,
    on_partial: F,
}

impl<F: FnMut(&str)> Exchange<'_, F> {
    async fn run(
        &mut self,
        mut source: impl AudioSource,
        language: &str,
    ) -> Result<DictationResult, DictationError> {
        self.send(start_event(self.id, source.metadata(), language))
            .await?;
        self.sequence += 1;
        tokio::select! {
            biased;
            _ = &mut self.cancel => return Err(DictationError::Cancelled),
            reply = timeout(REPLY_TIMEOUT, self.replies.next(&mut self.connection)) => {
                if !matches!(reply.map_err(|_| AuthenticatedLiveError::Timeout)??, Event::Accepted) {
                    return Err(DictationError::Protocol);
                }
            }
        }

        let mut start = 0;
        while let Some(payload) = self.with_previews(source.next_packet(start)).await? {
            let packet = Packet {
                sequence: self.sequence,
                start,
                payload,
            };
            // A cancel between declaration and binary would corrupt the pair.
            self.send(packet.declaration(self.id)).await?;
            start += packet.payload.len() / 2;
            self.connection
                .send(Message::Binary(packet.payload))
                .await?;
            self.sequence += 1;
        }
        let audio = self
            .with_previews(async {
                timeout(REPLY_TIMEOUT, source.verify())
                    .await
                    .map_err(|_| DictationError::Interrupted)?
            })
            .await?;
        self.send(json!({
            "schemaVersion": 1,
            "sessionId": self.id,
            "eventType": "session.finish",
            "eventSequence": self.sequence,
            "lastAudioEventSequence": self.sequence - 1,
            "captureManifestSha256": audio.manifest_sha256,
        }))
        .await?;
        self.sequence += 1;
        tokio::select! {
            biased;
            _ = &mut self.cancel => Err(DictationError::Cancelled),
            reply = timeout(REPLY_TIMEOUT, self.replies.finish(&mut self.connection, &audio, language, &mut self.on_partial)) =>
                reply.map_err(|_| AuthenticatedLiveError::Timeout)?,
        }
    }

    /// Keep the same read in flight across previews so pacing and timeouts
    /// never restart and a partly assembled packet stays intact.
    async fn with_previews<T>(
        &mut self,
        pending: impl Future<Output = Result<T, DictationError>>,
    ) -> Result<T, DictationError> {
        tokio::pin!(pending);
        loop {
            tokio::select! {
                biased;
                _ = &mut self.cancel => return Err(DictationError::Cancelled),
                reply = self.replies.next(&mut self.connection) => match reply? {
                    Event::Partial(text) => (self.on_partial)(&text),
                    _ => return Err(DictationError::Protocol),
                },
                result = &mut pending => return result,
            }
        }
    }

    async fn send(&mut self, event: Value) -> Result<(), DictationError> {
        self.connection
            .send(Message::Text(event.to_string()))
            .await?;
        Ok(())
    }
}

fn start_event(id: &SessionId, metadata: &SessionMetadata, language: &str) -> Value {
    let mut metadata = metadata.clone();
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

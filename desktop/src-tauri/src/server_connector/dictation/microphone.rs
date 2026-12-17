//! Match the continuous PCM sent during capture to the durable local recording.
use sha2::{Digest, Sha256};
use tokio::sync::oneshot;

use crate::audio::{
    coordinator::{
        bounded_sink, BoundedReceiver, BoundedSink, SinkKind, SERVER_TRANSPORT_QUEUE_CAPACITY,
    },
    frame::PreparedFrame,
    preprocess::f32_to_i16_le_bytes,
    recording::{CommittedCapture, DictationAudio},
    session::SessionMetadata,
};

use super::{
    packets::{next_end, MAX_SAMPLES},
    AudioSource, DictationError,
};
use DictationError::Interrupted;

pub(crate) struct MicrophonePorts {
    pub(crate) frames: BoundedSink<PreparedFrame>,
    pub(crate) committed: oneshot::Sender<CommittedCapture>,
}

pub(crate) struct MicrophoneInput {
    metadata: SessionMetadata,
    frames: BoundedReceiver<PreparedFrame>,
    committed: oneshot::Receiver<CommittedCapture>,
    sequence: u64,
    pending: Vec<u8>,
    digest: Sha256,
}

impl MicrophoneInput {
    pub(crate) fn new(metadata: SessionMetadata) -> (Self, MicrophonePorts) {
        let (frames, receiver) =
            bounded_sink(SinkKind::ServerTransport, SERVER_TRANSPORT_QUEUE_CAPACITY);
        let (committed, commit) = oneshot::channel();
        (
            Self {
                metadata,
                frames: receiver,
                committed: commit,
                sequence: 0,
                pending: Vec::new(),
                digest: Sha256::new(),
            },
            MicrophonePorts { frames, committed },
        )
    }

    fn append(&mut self, frame: PreparedFrame, remaining: usize) -> Result<(), DictationError> {
        let header = &frame.metadata;
        if header.session_id != self.metadata.session_id
            || header.track_id.as_str() != "live-microphone"
            || header.sequence != self.sequence
            || header.sample_rate_hz != 16_000
            || header.channels != 1
            || header.sample_count != frame.samples.len()
            || frame.samples.is_empty()
            || frame.samples.len() > remaining
        {
            return Err(Interrupted);
        }
        self.sequence += 1;
        self.pending.extend(f32_to_i16_le_bytes(&frame.samples));
        Ok(())
    }
}

impl AudioSource for MicrophoneInput {
    fn metadata(&self) -> &SessionMetadata {
        &self.metadata
    }

    async fn next_packet(&mut self, start: usize) -> Result<Option<Vec<u8>>, DictationError> {
        let bytes = (next_end(start) - start) * 2;
        while self.pending.len() < bytes {
            let Some(frame) = self
                .frames
                .recv_continuous()
                .await
                .map_err(|_| Interrupted)?
            else {
                break;
            };
            self.append(frame, MAX_SAMPLES - start - self.pending.len() / 2)?;
        }
        if self.pending.is_empty() {
            return Ok(None);
        }
        let tail = self.pending.split_off(bytes.min(self.pending.len()));
        let payload = std::mem::replace(&mut self.pending, tail);
        self.digest.update(&payload);
        Ok(Some(payload))
    }

    async fn verify(self) -> Result<DictationAudio, DictationError> {
        let capture = self.committed.await.map_err(|_| Interrupted)?;
        let expected = self.digest.finalize();
        tokio::task::spawn_blocking(move || {
            let audio = capture
                .dictation_audio(MAX_SAMPLES)
                .map_err(|_| Interrupted)?;
            if audio.metadata != self.metadata || Sha256::digest(audio.pcm()) != expected {
                return Err(Interrupted);
            }
            Ok(audio)
        })
        .await
        .map_err(|_| Interrupted)?
    }
}

//! Partition the canonical PCM into disjoint sample ranges. The decoder waits
//! for one sample past a frame boundary before treating that frame as nonfinal.
use std::{ops::Range, time::Duration};

use serde_json::{json, Value};

use super::{hex_sha256, SessionId};

const SAMPLE_RATE: usize = 16_000;
const FRAME: usize = 17_920;
pub(super) const MAX_FRAMES: usize = 128;
pub(super) const MAX_SAMPLES: usize = MAX_FRAMES * FRAME;
pub(super) const INTERVAL: Duration = Duration::from_millis((FRAME * 1000 / SAMPLE_RATE) as u64);

fn ranges(samples: usize) -> impl Iterator<Item = Range<usize>> {
    // Packet k covers everything through sample k*FRAME (inclusive).
    let mut start = 0;
    std::iter::from_fn(move || {
        if start == samples {
            return None;
        }
        let end = (start + FRAME + usize::from(start == 0)).min(samples);
        let range = start..end;
        start = end;
        Some(range)
    })
}

pub(super) struct Packet<'a> {
    pub sequence: usize,
    pub payload: &'a [u8],
    start: usize,
}

pub(super) fn packets(pcm: &[u8]) -> impl Iterator<Item = Packet<'_>> {
    ranges(pcm.len() / 2)
        .enumerate()
        .map(|(index, range)| Packet {
            sequence: index + 1,
            payload: &pcm[2 * range.start..2 * range.end],
            start: range.start,
        })
}

impl Packet<'_> {
    pub(super) fn declaration(&self, id: &SessionId) -> Value {
        json!({
            "schemaVersion": 1,
            "sessionId": id,
            "eventType": "audio.chunk",
            "eventSequence": self.sequence,
            "replayKey": {
                "schemaVersion": 1,
                "sessionId": id,
                "trackId": "mic",
                "sequenceStart": self.start,
                "sequenceEnd": self.start + self.payload.len() / 2 - 1
            },
            "contentIdentity": {
                "byteLength": self.payload.len(),
                "sha256": hex_sha256(self.payload),
            },
            "audioCodec": "pcm_s16le",
            "sampleRateHz": SAMPLE_RATE,
            "channels": 1,
            "binaryFollows": true,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_frame_boundary_conserves_samples_and_respects_the_range_budget() {
        for boundary in 0..=MAX_FRAMES {
            for samples in
                (boundary * FRAME).saturating_sub(1)..=(boundary * FRAME + 2).min(MAX_SAMPLES)
            {
                let mut consumed = 0;
                let mut count = 0;
                for range in ranges(samples) {
                    count += 1;
                    assert_eq!(range.start, consumed);
                    assert!(!range.is_empty());
                    assert!(range.len() * 2 <= 256 * 1024);
                    consumed = range.end;
                    if consumed < samples {
                        assert_eq!(consumed, count * FRAME + 1);
                    }
                }
                assert_eq!(consumed, samples);
                assert!(count <= MAX_FRAMES);
                assert_eq!(
                    count,
                    samples
                        .saturating_sub(1)
                        .div_ceil(FRAME)
                        .max(usize::from(samples > 0))
                );
            }
        }
    }
}

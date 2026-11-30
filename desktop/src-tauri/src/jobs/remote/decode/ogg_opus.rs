//! Ogg Opus granules include the identification header's pre-skip. The
//! container reader already trims end padding from the last packets.
use super::{opus::OpusHead, PreparationError};
use symphonia::core::{codecs::audio::AudioCodecParameters, formats::Track, packet::Packet};

pub(super) struct OpusContent {
    pub(super) frames: u64,
    head: OpusHead,
    next_frame: u64,
}

impl OpusContent {
    pub(super) fn from_track(
        track: &Track,
        params: &AudioCodecParameters,
    ) -> Result<Self, PreparationError> {
        if params
            .channels
            .as_ref()
            .is_some_and(|channels| channels.count() > 2)
        {
            return Err(PreparationError::RequiresMonoOrStereo);
        }
        let head = OpusHead::parse(params.extra_data.as_deref().unwrap_or_default())?;
        if params.sample_rate != Some(48_000)
            || params.channels.as_ref().map(|channels| channels.count()) != Some(head.channels)
        {
            return Err("Inconsistent Ogg Opus audio parameters.".into());
        }
        if track.start_ts.get() != 0 {
            return Err(PreparationError::NonzeroOpusStart);
        }
        let frames = track
            .num_frames
            .and_then(|end| end.checked_sub(head.pre_skip))
            .filter(|frames| *frames > 0)
            .ok_or_else(|| "Ogg Opus has no complete zero-origin audio timeline.".to_string())?;
        Ok(Self {
            frames,
            head,
            next_frame: 0,
        })
    }

    pub(super) fn content<'a>(
        &mut self,
        packet: &Packet,
        samples: &'a mut [f32],
        channels: usize,
    ) -> Result<&'a [f32], String> {
        let frames = (samples.len() / channels) as u64;
        if u64::try_from(packet.pts.get()).ok() != Some(self.next_frame)
            || packet.dur.get() != frames
        {
            return Err("Ogg Opus audio packets do not match their declared timeline.".into());
        }
        self.next_frame = self
            .next_frame
            .checked_add(frames)
            .ok_or("Ogg Opus duration is out of range.")?;
        Ok(self.head.content(samples))
    }
}

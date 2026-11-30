//! Ogg Opus granules include the identification header's pre-skip. The
//! container reader already trims end padding from the last packets.
use super::PreparationError;
use symphonia::core::{
    codecs::{
        audio::{AudioCodecParameters, AudioDecoder, AudioDecoderOptions},
        registry::RegisterableAudioDecoder,
    },
    formats::Track,
    packet::Packet,
};
use symphonia_adapter_libopus::OpusDecoder;

pub(super) struct OpusContent {
    pub(super) frames: u64,
    skip_remaining: u64,
    next_frame: u64,
    gain: f32,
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
        let header = params.extra_data.as_deref().unwrap_or_default();
        if header.len() != 19
            || &header[..8] != b"OpusHead"
            || header[8] != 1
            || !(1..=2).contains(&header[9])
            || header[18] != 0
            || params.sample_rate != Some(48_000)
            || params.channels.as_ref().map(|channels| channels.count())
                != Some(usize::from(header[9]))
        {
            return Err(
                "Ogg Opus import requires a mono or stereo mapping-family-0 recording.".into(),
            );
        }
        let pre_skip = u64::from(u16::from_le_bytes([header[10], header[11]]));
        if track.start_ts.get() != 0 {
            return Err(PreparationError::NonzeroOpusStart);
        }
        let frames = track
            .num_frames
            .and_then(|end| end.checked_sub(pre_skip))
            .filter(|frames| *frames > 0)
            .ok_or_else(|| "Ogg Opus has no complete zero-origin audio timeline.".to_string())?;
        let gain_q8 = i16::from_le_bytes([header[16], header[17]]);
        Ok(Self {
            frames,
            skip_remaining: pre_skip,
            next_frame: 0,
            gain: 10_f32.powf(f32::from(gain_q8) / (20.0 * 256.0)),
        })
    }

    pub(super) fn decoder(
        &self,
        params: &AudioCodecParameters,
    ) -> Result<Box<dyn AudioDecoder>, String> {
        // The adapter applies pre-skip to the first packet only. Own the full
        // declared pre-skip here so it can span packets without being applied twice.
        let mut codec = params.clone();
        codec.extra_data = None;
        OpusDecoder::try_registry_new(&codec, &AudioDecoderOptions::default())
            .map_err(|error| format!("Failed to initialize the Opus decoder: {error}"))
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
        let skip = self.skip_remaining.min(frames);
        self.skip_remaining -= skip;
        let content = &mut samples[skip as usize * channels..];
        if self.gain != 1.0 {
            for sample in content.iter_mut() {
                *sample *= self.gain;
            }
        }
        Ok(content)
    }
}

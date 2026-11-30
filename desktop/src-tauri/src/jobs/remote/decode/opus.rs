//! Opus identification and sample trimming shared by both import containers.
use symphonia::core::codecs::{
    audio::{AudioCodecParameters, AudioDecoder, AudioDecoderOptions},
    registry::RegisterableAudioDecoder,
};
use symphonia_adapter_libopus::OpusDecoder;

pub(super) struct OpusHead {
    pub(super) channels: usize,
    pub(super) pre_skip: u64,
    gain: f32,
}

impl OpusHead {
    pub(super) fn parse(bytes: &[u8]) -> Result<Self, String> {
        if bytes.len() != 19
            || &bytes[..8] != b"OpusHead"
            || bytes[8] != 1
            || !(1..=2).contains(&bytes[9])
            || bytes[18] != 0
        {
            return Err("Opus import requires a mono or stereo mapping-family-0 recording.".into());
        }
        let gain_q8 = i16::from_le_bytes([bytes[16], bytes[17]]);
        Ok(Self {
            channels: bytes[9] as usize,
            pre_skip: u16::from_le_bytes([bytes[10], bytes[11]]) as u64,
            gain: 10_f32.powf(f32::from(gain_q8) / (20.0 * 256.0)),
        })
    }

    pub(super) fn content<'a>(&mut self, samples: &'a mut [f32]) -> &'a [f32] {
        let skip = self.pre_skip.min((samples.len() / self.channels) as u64);
        self.pre_skip -= skip;
        let content = &mut samples[skip as usize * self.channels..];
        if self.gain != 1.0 {
            for sample in content.iter_mut() {
                *sample *= self.gain;
            }
        }
        content
    }
}

pub(super) fn decoder(params: &AudioCodecParameters) -> Result<Box<dyn AudioDecoder>, String> {
    // The adapter applies pre-skip to the first packet only. Own the full
    // declared pre-skip here so it can span packets without being applied twice.
    let mut codec = params.clone();
    codec.extra_data = None;
    OpusDecoder::try_registry_new(&codec, &AudioDecoderOptions::default())
        .map_err(|e| format!("Failed to initialize the Opus decoder: {e}"))
}

use super::{
    ebml::{float, uint, Fields},
    invalid, ns_to_frames, PreparationError,
};
use crate::jobs::remote::decode::opus::{self, OpusHead};
use symphonia::core::{
    audio::layouts::{CHANNEL_LAYOUT_MONO, CHANNEL_LAYOUT_STEREO},
    codecs::audio::{
        well_known::{CODEC_ID_OPUS, CODEC_ID_VORBIS},
        AudioCodecParameters, AudioDecoder, AudioDecoderOptions,
    },
};

pub(super) enum Codec {
    Opus(OpusHead),
    Vorbis,
}

pub(super) struct Track {
    pub number: u8,
    pub codec: Codec,
    pub rate: u32,
    pub channels: usize,
    pub decoder: Box<dyn AudioDecoder>,
}

impl Track {
    pub fn read(mut bytes: &[u8]) -> Result<Self, PreparationError> {
        let mut entry_bytes = None;
        while !bytes.is_empty() {
            let (id, data) = super::ebml::next(&mut bytes)?;
            match id {
                0xec => continue, // Void padding.
                0xae if entry_bytes.is_none() => entry_bytes = Some(data),
                0xae => return Err(PreparationError::MultipleTracks),
                _ => return Err(invalid()),
            }
        }
        let entry = Fields::parse(
            entry_bytes.ok_or_else(invalid)?,
            &[
                0xd7, 0x73c5, 0x83, 0xb9, 0x88, 0x55aa, 0x9c, 0x536e, 0x22b59c, 0x22b59d, 0x86,
                0x258688, 0x56aa, 0x56bb, 0x63a2, 0xe1,
            ],
        )?;
        if entry.get(0xb9).map(uint).transpose()?.unwrap_or(1) != 1
            || uint(entry.require(0x83)?)? != 2
        {
            return Err(invalid());
        }
        let number = uint(entry.require(0xd7)?)?;
        let audio = Fields::parse(entry.require(0xe1)?, &[0x9f, 0xb5, 0x6264, 0x78b5])?;
        let channels = audio.get(0x9f).map(uint).transpose()?.unwrap_or(1);
        if channels > 2 {
            return Err(PreparationError::RequiresMonoOrStereo);
        }
        let nominal_rate = float(audio.require(0xb5)?)?;
        if !(1..=126).contains(&number)
            || channels == 0
            || !(8_000.0..=192_000.0).contains(&nominal_rate)
            || nominal_rate.fract() != 0.0
        {
            return Err(invalid());
        }
        let codec_id = entry.require(0x86)?;
        // Opus timestamps and pre-skip always use 48 kHz. WebM muxers may
        // write the encoder input rate in SamplingFrequency.
        let rate = if codec_id == b"A_OPUS" {
            48_000
        } else {
            nominal_rate as u32
        };
        if audio
            .get(0x78b5)
            .map(float)
            .transpose()?
            .is_some_and(|output| output != f64::from(rate))
        {
            return Err(invalid());
        }
        let delay = entry.get(0x56aa).map(uint).transpose()?.unwrap_or(0);
        let private = entry.require(0x63a2)?;
        let mut params = AudioCodecParameters::new();
        params
            .with_sample_rate(rate)
            .with_channels(if channels == 1 {
                CHANNEL_LAYOUT_MONO
            } else {
                CHANNEL_LAYOUT_STEREO
            });
        let (codec, decoder) = match codec_id {
            b"A_OPUS" => {
                let head = OpusHead::parse(private).map_err(|_| invalid())?;
                if head.channels != channels as usize || ns_to_frames(delay, rate)? != head.pre_skip
                {
                    return Err(invalid());
                }
                params.for_codec(CODEC_ID_OPUS);
                (Codec::Opus(head), opus::decoder(&params)?)
            }
            b"A_VORBIS" if delay == 0 => {
                validate_vorbis_headers(private, channels as u8, rate)?;
                params
                    .for_codec(CODEC_ID_VORBIS)
                    .with_extra_data(private.into());
                // Request the first window length from the decoder. The WebM
                // timeline owns the priming interval and final DiscardPadding.
                let decoder = symphonia::default::get_codecs()
                    .make_audio_decoder(&params, &AudioDecoderOptions::default().gapless(false))
                    .map_err(|_| invalid())?;
                (Codec::Vorbis, decoder)
            }
            _ => return Err(invalid()),
        };
        Ok(Self {
            number: number as u8,
            channels: channels as usize,
            rate,
            codec,
            decoder,
        })
    }
}

// WebM carries three Xiph-laced headers. The identification header is always
// 30 bytes. Cross-check its layout with TrackEntry before configuring the decoder.
fn validate_vorbis_headers(
    private: &[u8],
    channels: u8,
    rate: u32,
) -> Result<(), PreparationError> {
    let mut data = private.strip_prefix(&[2, 30]).ok_or_else(invalid)?;
    let mut comment_len = 0usize;
    loop {
        let (&size, rest) = data.split_first().ok_or_else(invalid)?;
        data = rest;
        comment_len += usize::from(size);
        if size < 255 {
            break;
        }
    }
    let (ident, tail) = data.split_at_checked(30).ok_or_else(invalid)?;
    let (comment, setup) = tail.split_at_checked(comment_len).ok_or_else(invalid)?;
    if !ident.starts_with(b"\x01vorbis")
        || ident[11] != channels
        || u32::from_le_bytes(ident[12..16].try_into().unwrap()) != rate
        || !comment.starts_with(b"\x03vorbis")
        || !setup.starts_with(b"\x05vorbis")
    {
        return Err(invalid());
    }
    Ok(())
}

//! Normalize only the admitted RIFF data chunk, in bounded whole-frame reads.
use super::{canonical::CanonicalAudio, DecodedSource, MAX_INPUT_CHUNK_FRAMES};
use crate::jobs::remote::wav::WavData;
use std::{
    fs::File,
    io::{Read, Seek, SeekFrom},
};

pub(super) fn normalize(
    mut source: File,
    wav: WavData,
    destination: &mut File,
    active: &mut impl FnMut() -> Result<(), String>,
) -> Result<DecodedSource, String> {
    source
        .seek(SeekFrom::Start(wav.data_offset))
        .map_err(|e| e.to_string())?;
    let channels = usize::from(wav.channels);
    // Keep PCM16 sample units through downmix and resampling so every input level can round-trip.
    let mut output = CanonicalAudio::new(destination, wav.sample_rate, channels, |sample| {
        sample.round() as i16
    })?;
    let mut bytes = vec![0; MAX_INPUT_CHUNK_FRAMES * channels * 2];
    let mut samples = Vec::with_capacity(bytes.len() / 2);
    let mut remaining = wav.data_bytes;
    while remaining > 0 {
        active()?;
        let size = remaining.min(bytes.len() as u64) as usize;
        source
            .read_exact(&mut bytes[..size])
            .map_err(|e| format!("failed to read WAV audio: {e}"))?;
        samples.clear();
        samples.extend(
            bytes[..size]
                .as_chunks::<2>()
                .0
                .iter()
                .map(|b| f32::from(i16::from_le_bytes(*b))),
        );
        output.push(&samples, active)?;
        remaining -= size as u64;
    }
    output.finish("pcm_s16le".into())
}

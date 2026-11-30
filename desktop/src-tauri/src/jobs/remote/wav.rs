use std::{
    fs::File,
    io::{Read, Seek, SeekFrom},
};

use super::decode::{CANONICAL_SAMPLE_RATE_HZ, MAX_SOURCE_DURATION_SECONDS};
use super::PreparationError;

pub(super) const MAX_WAV_CONTAINER_OVERHEAD_BYTES: u64 = 1024 * 1024;
pub(super) const MAX_WAV_CHUNKS: usize = 4_096;

pub(super) struct WavData {
    pub(super) sample_rate: u32,
    pub(super) channels: u16,
    pub(super) data_offset: u64,
    pub(super) data_bytes: u64,
    pub(super) source_bytes: u64,
}

impl WavData {
    pub(super) fn is_canonical(&self) -> bool {
        self.channels == 1 && self.sample_rate == CANONICAL_SAMPLE_RATE_HZ
    }
}

pub(super) fn inspect_pcm_wav(
    source: &mut File,
    ensure_active: &mut impl FnMut() -> Result<(), String>,
) -> Result<WavData, String> {
    let data = inspect_pcm16_source(source, ensure_active).map_err(|error| error.to_string())?;
    if !data.is_canonical() {
        return Err("Imported recordings require mono signed PCM16 WAV at 16 kHz".into());
    }
    Ok(data)
}

pub(super) fn inspect_pcm16_source(
    source: &mut File,
    ensure_active: &mut impl FnMut() -> Result<(), String>,
) -> Result<WavData, PreparationError> {
    ensure_active()?;
    let length = source
        .metadata()
        .map_err(|error| format!("failed to inspect imported WAV: {error}"))?
        .len();
    source
        .seek(SeekFrom::Start(0))
        .map_err(|error| format!("failed to seek imported WAV: {error}"))?;
    if length < 12 {
        return Err(PreparationError::IncompleteWav(
            "imported recording is shorter than a WAV header",
        ));
    }
    let mut header = [0_u8; 12];
    source
        .read_exact(&mut header)
        .map_err(|_| "imported recording is shorter than a WAV header".to_string())?;
    if &header[0..4] != b"RIFF" || &header[8..12] != b"WAVE" {
        return Err(PreparationError::UnsupportedWav);
    }
    let declared_end = u64::from(u32::from_le_bytes(header[4..8].try_into().unwrap())) + 8;
    if declared_end < 44 {
        return Err(PreparationError::IncompleteWav(
            "imported WAV has an invalid RIFF length",
        ));
    }
    if declared_end != length {
        return Err(PreparationError::IncompleteWav(
            "imported WAV file length does not match its RIFF boundary",
        ));
    }
    let mut pcm_format = None;
    let mut data = None;
    let mut position = 12_u64;
    let mut container_overhead = 12_u64;
    let mut chunk_count = 0_usize;
    while position
        .checked_add(8)
        .is_some_and(|end| end <= declared_end)
    {
        ensure_active()?;
        chunk_count = chunk_count
            .checked_add(1)
            .ok_or_else(|| "imported WAV RIFF chunk count overflowed".to_string())?;
        if chunk_count > MAX_WAV_CHUNKS {
            return Err("imported WAV contains too many RIFF chunks".into());
        }
        source
            .seek(SeekFrom::Start(position))
            .map_err(|error| format!("failed to seek WAV chunk: {error}"))?;
        let mut chunk_header = [0_u8; 8];
        source
            .read_exact(&mut chunk_header)
            .map_err(|_| "imported WAV chunk header is truncated".to_string())?;
        let chunk_size = u64::from(u32::from_le_bytes(chunk_header[4..8].try_into().unwrap()));
        let chunk_start = position + 8;
        let chunk_end = chunk_start
            .checked_add(chunk_size)
            .ok_or_else(|| "imported WAV chunk length overflowed".to_string())?;
        if chunk_end > declared_end || chunk_end > length {
            return Err(PreparationError::IncompleteWav(
                "imported WAV chunk exceeds the RIFF boundary",
            ));
        }
        container_overhead = container_overhead
            .checked_add(8)
            .ok_or_else(|| "imported WAV container overhead overflowed".to_string())?;
        if &chunk_header[0..4] == b"fmt " {
            container_overhead = container_overhead
                .checked_add(chunk_size)
                .and_then(|value| value.checked_add(chunk_size % 2))
                .ok_or_else(|| "imported WAV container overhead overflowed".to_string())?;
            if chunk_size < 16 {
                return Err(PreparationError::IncompleteWav(
                    "imported WAV format chunk is truncated",
                ));
            }
            let mut format = [0_u8; 16];
            source
                .read_exact(&mut format)
                .map_err(|_| "imported WAV format chunk is truncated".to_string())?;
            let channels = u16::from_le_bytes(format[2..4].try_into().unwrap());
            let rate = u32::from_le_bytes(format[4..8].try_into().unwrap());
            if pcm_format.is_some() {
                return Err(PreparationError::IncompleteWav(
                    "imported WAV contains multiple format chunks",
                ));
            }
            if u16::from_le_bytes(format[0..2].try_into().unwrap()) != 1
                || !(1..=2).contains(&channels)
                || !(8_000..=192_000).contains(&rate)
                || u16::from_le_bytes(format[14..16].try_into().unwrap()) != 16
            {
                return Err(PreparationError::UnsupportedWav);
            }
            if u32::from_le_bytes(format[8..12].try_into().unwrap())
                != rate * u32::from(channels) * 2
                || u16::from_le_bytes(format[12..14].try_into().unwrap()) != channels * 2
            {
                return Err(PreparationError::IncompleteWav(
                    "inconsistent WAV byte rate or frame size",
                ));
            }
            pcm_format = Some((rate, channels));
        } else if &chunk_header[0..4] == b"data" {
            if data.is_some() {
                return Err(PreparationError::IncompleteWav(
                    "imported WAV contains multiple data chunks",
                ));
            }
            container_overhead = container_overhead
                .checked_add(chunk_size % 2)
                .ok_or_else(|| "imported WAV container overhead overflowed".to_string())?;
            data = Some((chunk_start, chunk_size));
        } else {
            container_overhead = container_overhead
                .checked_add(chunk_size)
                .and_then(|value| value.checked_add(chunk_size % 2))
                .ok_or_else(|| "imported WAV container overhead overflowed".to_string())?;
        }
        if container_overhead > MAX_WAV_CONTAINER_OVERHEAD_BYTES {
            return Err("imported WAV container metadata is too large".into());
        }
        position = chunk_end
            .checked_add(chunk_size % 2)
            .ok_or_else(|| "imported WAV padding overflowed".to_string())?;
    }
    let (sample_rate, channels) = pcm_format.ok_or(PreparationError::IncompleteWav(
        "imported WAV has no format chunk",
    ))?;
    let (data_offset, data_bytes) = data.ok_or(PreparationError::IncompleteWav(
        "imported WAV has no data chunk",
    ))?;
    validate_pcm_data_bytes(data_bytes, sample_rate, channels)?;
    let exact_container_overhead = declared_end - data_bytes;
    if exact_container_overhead != container_overhead
        || exact_container_overhead > MAX_WAV_CONTAINER_OVERHEAD_BYTES
    {
        return Err("imported WAV container metadata is too large".into());
    }
    Ok(WavData {
        sample_rate,
        channels,
        data_offset,
        data_bytes,
        source_bytes: declared_end,
    })
}

pub(super) fn validate_pcm_data_bytes(
    data_bytes: u64,
    rate: u32,
    channels: u16,
) -> Result<(), PreparationError> {
    let frame_bytes = u64::from(channels) * 2;
    if data_bytes == 0 || !data_bytes.is_multiple_of(frame_bytes) {
        return Err(PreparationError::IncompleteWav(
            "imported WAV audio must contain whole PCM16 frames",
        ));
    }
    if data_bytes / frame_bytes > u64::from(rate) * MAX_SOURCE_DURATION_SECONDS {
        return Err(PreparationError::WavTooLong);
    }
    Ok(())
}

//! Normalize selected recordings to mono PCM16 at 16 kHz. Canonical WAV uses the identity path.

use super::PreparationError;
use std::{
    io::{Seek, SeekFrom},
    path::Path,
};

use symphonia::core::{
    codecs::audio::{
        well_known::{CODEC_ID_AAC, CODEC_ID_FLAC, CODEC_ID_OPUS},
        AudioCodecParameters, AudioDecoderOptions,
    },
    errors::Error as SymphoniaError,
    formats::{probe::Hint, FormatReader, Track},
    io::{MediaSource, MediaSourceStream, ReadOnlySource},
};

mod canonical;
mod flac;
pub(in crate::jobs) use flac::OriginalFlac;
mod mpeg4_timing;
mod ogg_opus;
mod opus;
mod pcm16;
mod temp;
mod webm;
use crate::audio::preprocess::{downmix_to_mono, f32_to_i16, LinearResampler};
use temp::DecodedFile;

pub(super) const CANONICAL_SAMPLE_RATE_HZ: u32 = 16_000;
/// Four hours at the canonical rate, matching the WAV admission ceiling. A
/// small compressed file can describe far more audio than it occupies, so this
/// is enforced while decoding rather than after.
pub(super) const MAX_SOURCE_DURATION_SECONDS: u64 = 4 * 60 * 60;
pub(super) const MAX_OUTPUT_SAMPLES: u64 =
    MAX_SOURCE_DURATION_SECONDS * CANONICAL_SAMPLE_RATE_HZ as u64;
// At most one second of input and 4,096 frames per call. At the minimum
// legal rate (1 Hz), one retained interpolation frame adds at most another
// second: output stays below 32,768 f32 samples (128 KiB capacity).
const MAX_INPUT_CHUNK_FRAMES: usize = 4_096;
const MAX_RESAMPLED_CHUNK_SAMPLES: usize = 32_768;

pub(in crate::jobs) const RECORDING_IMPORT_EXTENSIONS: &[&str] = &[
    "wav", "mp3", "flac", "ogg", "oga", "opus", "webm", "m4a", "mp4",
];

pub(in crate::jobs) fn recording_import_extension(path: &Path) -> Option<&'static str> {
    let extension = path.extension()?.to_str()?;
    RECORDING_IMPORT_EXTENSIONS
        .iter()
        .copied()
        .find(|candidate| extension.eq_ignore_ascii_case(candidate))
}

fn compressed_container(path: &Path) -> Option<&'static str> {
    match recording_import_extension(path)? {
        "wav" => None,
        "m4a" | "mp4" => Some("isomp4"),
        "oga" | "opus" => Some("ogg"),
        name => Some(name),
    }
}

/// What the decode observed about the source, for the normalization record.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(in crate::jobs) struct DecodedSource {
    pub(in crate::jobs) original_flac: Option<OriginalFlac>,
    pub(in crate::jobs) source_codec: String,
    pub(in crate::jobs) source_sample_rate_hz: u32,
    pub(in crate::jobs) source_channels: u16,
    pub(in crate::jobs) source_frame_count: u64,
    pub(in crate::jobs) output_sample_count: u64,
}

fn decode_to_canonical_wav(
    source_path: &Path,
    source: &std::fs::File,
    destination: &mut std::fs::File,
    ensure_active: &mut impl FnMut() -> Result<(), String>,
) -> Result<DecodedSource, PreparationError> {
    ensure_active()?;
    let mut file = source
        .try_clone()
        .map_err(|error| format!("failed to access imported audio: {error}"))?;
    file.seek(SeekFrom::Start(0))
        .map_err(|error| format!("failed to seek imported audio: {error}"))?;
    let container = compressed_container(source_path)
        .ok_or_else(|| "Choose a supported compressed recording.".to_string())?;
    if container == "webm" {
        return webm::decode(file, destination, ensure_active);
    }
    let is_mpeg4 = container == "isomp4";
    let timing = if is_mpeg4 {
        Some(mpeg4_timing::MovieTiming::read(&mut file, ensure_active)?)
    } else {
        None
    };
    // Preparation is sequential. Do not let the reader estimate a duration
    // from seekable-file bitrate and treat that estimate as a declared ending.
    // Container-provided counts and trim metadata remain available.
    let mut hint = Hint::new();
    if let Some(extension) = source_path.extension().and_then(|value| value.to_str()) {
        hint.with_extension(extension);
    }
    let raw_length = file.metadata().map_err(|e| e.to_string())?.len();
    let flac_digest = (container == "flac" && raw_length <= MAX_OUTPUT_SAMPLES * 2)
        .then(flac::StreamDigest::default);
    let mut format = probe_import(
        file.try_clone()
            .map_err(|error| format!("failed to inspect imported audio: {error}"))?,
        &hint,
        is_mpeg4,
        flac_digest.as_ref(),
    )?;
    if format.format_info().short_name != container {
        return Err(PreparationError::ContainerMismatch(
            "The recording container does not match its filename extension.",
        ));
    }
    let (initial_track, parameters) = audio_track(format.as_ref())?;
    let initial_declared_frames = initial_track.num_frames;
    if is_mpeg4 && parameters.codec != CODEC_ID_AAC {
        return Err("M4A/MP4 recordings require one AAC-LC audio track".into());
    }
    let is_ogg = container == "ogg";
    if is_ogg {
        // Ogg duration is declared by final granule positions, not a bitrate
        // estimate. Let its reader inspect the ending on the admitted handle.
        drop(format);
        file.seek(SeekFrom::Start(0))
            .map_err(|error| format!("failed to inspect imported audio: {error}"))?;
        ensure_active()?;
        format = probe_import(file, &hint, true, None)?;
    }
    let (track, parameters) = audio_track(format.as_ref())?;
    if track.num_frames == Some(0) {
        return Err("imported audio has inconsistent trim or declared duration metadata".into());
    }
    if is_mpeg4 && track.num_frames.is_none() {
        return Err("M4A/MP4 recording has no complete declared duration".into());
    }
    if is_ogg && track.num_frames.is_none() {
        return Err(
            "Ogg recording has no complete declared ending; select an intact recording".into(),
        );
    }
    if is_ogg && initial_declared_frames.is_some_and(|frames| Some(frames) != track.num_frames) {
        return Err("Ogg recording has conflicting declared duration metadata".into());
    }
    let track_id = track.id;
    let is_flac = parameters.codec == CODEC_ID_FLAC;
    let expected_source_frames = track.num_frames;
    let source_codec = format!("{:?}", parameters.codec);
    let source_sample_rate_hz = parameters
        .sample_rate
        .ok_or_else(|| "imported audio does not declare a sample rate".to_string())?;
    let mut opus = (is_ogg && parameters.codec == CODEC_ID_OPUS)
        .then(|| ogg_opus::OpusContent::from_track(track, parameters))
        .transpose()?;
    if recording_import_extension(source_path) == Some("opus") && opus.is_none() {
        return Err(PreparationError::ContainerMismatch(
            "An .opus recording must contain an Ogg Opus audio track.",
        ));
    }
    validate_source_duration(
        opus.as_ref()
            .map(|content| content.frames)
            .or(expected_source_frames)
            .unwrap_or(0),
        source_sample_rate_hz,
    )?;
    let content_range = timing
        .as_ref()
        .map(|timing| {
            timing.content(
                track_id,
                source_sample_rate_hz,
                expected_source_frames.unwrap(),
            )
        })
        .transpose()?;
    let expected_content_frames = content_range
        .map(|range| range.end - range.start)
        .or_else(|| opus.as_ref().map(|content| content.frames))
        .or(expected_source_frames);
    let channel_count = parameters
        .channels
        .as_ref()
        .ok_or_else(|| "imported audio does not declare a channel layout".to_string())?
        .count();
    if channel_count == 0 || channel_count > 8 {
        return Err("imported audio declares an unsupported channel count".into());
    }
    let mut identity_timeline = is_flac
        && flac_digest.is_some()
        && expected_source_frames.is_some()
        && source_sample_rate_hz == CANONICAL_SAMPLE_RATE_HZ
        && channel_count == 1
        && parameters.bits_per_sample == Some(16);
    let mut decoder = if opus.is_some() {
        opus::decoder(parameters)?
    } else {
        symphonia::default::get_codecs()
            .make_audio_decoder(
                parameters,
                &AudioDecoderOptions::default().gapless(true).verify(is_flac),
            )
            .map_err(|_| "imported audio uses an unsupported codec".to_string())?
    };

    let mut output = canonical::CanonicalAudio::new(
        destination,
        source_sample_rate_hz,
        channel_count,
        f32_to_i16,
    )?;
    let mut media_frame_count = 0_u64;
    loop {
        ensure_active()?;
        let packet = match format.next_packet() {
            Ok(Some(packet)) => packet,
            Ok(None) => break,
            Err(SymphoniaError::IoError(error)) => {
                return Err(format!("failed to read imported audio: {error}").into())
            }
            // The stream changed shape mid-file. Continuing would decode the
            // remainder against stale parameters, so refuse rather than emit
            // audio that silently stops matching its source.
            Err(SymphoniaError::ResetRequired) => {
                return Err("imported audio changes format mid-stream".into())
            }
            Err(error) => return Err(format!("failed to read imported audio: {error}").into()),
        };
        if packet.track_id != track_id {
            continue;
        }
        if opus.is_some() && packet.data.is_empty() {
            return Err("Ogg Opus contains an empty audio packet.".into());
        }
        let decoded = match decoder.decode(&packet) {
            Ok(decoded) => decoded,
            // Omitting a damaged packet would shorten the recording while
            // claiming that normalization preserved its source timeline.
            Err(SymphoniaError::DecodeError(_)) => {
                return Err(PreparationError::DamagedAudio(
                    "imported audio contains a damaged packet; select an intact recording",
                ));
            }
            Err(error) => return Err(format!("failed to decode imported audio: {error}").into()),
        };
        let spec = decoded.spec();
        // downmix and resampling both use the header's values, so a mid-stream
        // change would quietly mix the wrong channel count and resample at the
        // wrong ratio.
        if spec.channels().count() != channel_count || spec.rate() != source_sample_rate_hz {
            return Err("imported audio changes channel layout or sample rate mid-stream".into());
        }
        let mut interleaved = vec![0.0_f32; decoded.samples_interleaved()];
        decoded.copy_to_slice_interleaved(&mut interleaved);
        if identity_timeline {
            identity_timeline = u64::try_from(packet.pts.get()).ok() == Some(output.frames)
                && packet.dts == packet.pts
                && packet.dur.get() == interleaved.len() as u64;
        }
        let interleaved = if let Some(opus) = &mut opus {
            opus.content(&packet, &mut interleaved, channel_count)?
        } else if let Some(range) = content_range {
            let frames = packet.dur.get();
            let end = media_frame_count
                .checked_add(frames)
                .ok_or_else(|| "M4A/MP4 packet duration is out of range".to_string())?;
            let decoded_frames = (interleaved.len() / channel_count) as u64;
            if u64::try_from(packet.pts.get()).ok() != Some(media_frame_count)
                || packet.dts != packet.pts
                || packet.trim_start.get() != 0
                || packet.trim_end.get() != 0
                || frames == 0
                || frames > decoded_frames
                || (frames != decoded_frames && Some(end) != expected_source_frames)
            {
                return Err("M4A/MP4 audio packets do not match their declared timeline".into());
            }
            let start = range.start.saturating_sub(media_frame_count).min(frames) as usize;
            let stop = range.end.saturating_sub(media_frame_count).min(frames) as usize;
            media_frame_count = end;
            validate_source_duration(media_frame_count, source_sample_rate_hz)?;
            &interleaved[start * channel_count..stop * channel_count]
        } else {
            &interleaved[..]
        };
        output.push(interleaved, ensure_active)?;
    }
    if expected_content_frames.is_some_and(|expected| expected != output.frames)
        || (is_mpeg4 && Some(media_frame_count) != expected_source_frames)
    {
        return Err(PreparationError::DamagedAudio(
            "imported audio does not match its declared duration",
        ));
    }
    let verified = decoder.finalize().verify_ok;
    if verified == Some(false) {
        return Err(PreparationError::DamagedAudio(
            "imported audio failed its integrity check",
        ));
    }

    ensure_active()?;
    let mut evidence = output.finish(source_codec)?;
    if identity_timeline
        && verified == Some(true)
        && expected_source_frames == Some(evidence.output_sample_count)
    {
        evidence.original_flac = flac_digest.and_then(|digest| digest.finish(raw_length));
    }
    Ok(evidence)
}

fn validate_source_duration(frames: u64, sample_rate: u32) -> Result<(), String> {
    if sample_rate == 0 {
        return Err("imported audio declares an invalid sample rate".into());
    }
    if frames > u64::from(sample_rate) * MAX_SOURCE_DURATION_SECONDS {
        return Err("imported audio decodes to more than the four-hour ceiling".into());
    }
    Ok(())
}

fn write_resampled_audio(
    writer: &mut hound::WavWriter<impl std::io::Write + Seek>,
    samples: &[f32],
    output_count: &mut u64,
    encode: fn(f32) -> i16,
) -> Result<(), String> {
    if samples.len() > MAX_RESAMPLED_CHUNK_SAMPLES {
        return Err("imported audio exceeded its resampling work bound".into());
    }
    let next_count = output_count
        .checked_add(samples.len() as u64)
        .filter(|count| *count <= MAX_OUTPUT_SAMPLES)
        .ok_or_else(|| "imported audio decodes to more than the four-hour ceiling".to_string())?;
    for sample in samples {
        writer
            .write_sample(encode(*sample))
            .map_err(|error| format!("failed to write decoded audio: {error}"))?;
    }
    *output_count = next_count;
    Ok(())
}

fn audio_track(
    format: &dyn FormatReader,
) -> Result<(&Track, &AudioCodecParameters), PreparationError> {
    // An Ogg logical stream can have no recognized codec parameters.
    if format.format_info().short_name == "ogg" && format.tracks().len() > 1 {
        return Err(PreparationError::MultipleTracks);
    }
    let mut tracks = format.tracks().iter().filter_map(|track| {
        track
            .codec_params
            .as_ref()?
            .audio()
            .map(|parameters| (track, parameters))
    });
    let track = tracks
        .next()
        .ok_or_else(|| "imported audio has no decodable track".to_string())?;
    if tracks.next().is_some() {
        return Err(PreparationError::MultipleTracks);
    }
    Ok(track)
}

fn probe_import(
    file: std::fs::File,
    hint: &Hint,
    seekable: bool,
    digest: Option<&flac::StreamDigest>,
) -> Result<Box<dyn FormatReader>, String> {
    let source: Box<dyn MediaSource> = if seekable {
        Box::new(file)
    } else if let Some(digest) = digest {
        Box::new(ReadOnlySource::new(digest.reader(file)))
    } else {
        Box::new(ReadOnlySource::new(file))
    };
    let stream = MediaSourceStream::new(source, Default::default());
    symphonia::default::get_probe()
        .probe(hint, stream, Default::default(), Default::default())
        .map_err(|_| "imported audio is not a supported container".to_string())
}

/// A decoded canonical WAV owned by this job, deleted once preparation has
/// frozen its own snapshot.
pub(in crate::jobs) struct DecodedImport {
    #[cfg(test)]
    pub(in crate::jobs) path: std::path::PathBuf,
    pub(in crate::jobs) evidence: DecodedSource,
    owned: DecodedFile,
}

impl DecodedImport {
    pub(in crate::jobs) fn open_source(&self) -> Result<std::fs::File, String> {
        let mut file = self
            .owned
            .file
            .try_clone()
            .map_err(|error| format!("failed to access decoded audio: {error}"))?;
        file.seek(SeekFrom::Start(0))
            .map_err(|error| format!("failed to seek decoded audio: {error}"))?;
        Ok(file)
    }
}

/// Return a private normalized WAV when the selected recording needs conversion.
pub(in crate::jobs) fn normalize_import_if_needed(
    source_path: &Path,
    source: &std::fs::File,
    expected: &crate::media_protocol::MediaSourceFingerprint,
    job_id: &str,
    spool_root: &Path,
    mut ensure_active: impl FnMut() -> Result<(), String>,
) -> Result<Option<DecodedImport>, PreparationError> {
    let Some(extension) = recording_import_extension(source_path) else {
        return Ok(None);
    };
    ensure_active()?;
    crate::media_protocol::verify_opened_media_source(source, expected)?;
    let wav = if extension == "wav" {
        let mut input = source.try_clone().map_err(|error| error.to_string())?;
        let layout = super::wav::inspect_pcm16_source(&mut input, &mut ensure_active)?;
        if layout.is_canonical() {
            return Ok(None);
        }
        Some((input, layout))
    } else {
        None
    };
    let mut owned = DecodedFile::create(spool_root, job_id)?;
    let evidence = match wav {
        Some((input, layout)) => {
            pcm16::normalize(input, layout, &mut owned.file, &mut ensure_active)?
        }
        None => decode_to_canonical_wav(source_path, source, &mut owned.file, &mut ensure_active)?,
    };
    ensure_active()?;
    crate::media_protocol::verify_opened_media_source(source, expected)?;
    Ok(Some(DecodedImport {
        #[cfg(test)]
        path: owned.path.clone(),
        evidence,
        owned,
    }))
}

#[cfg(test)]
mod tests;

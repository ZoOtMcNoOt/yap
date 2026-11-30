//! Finalized, single-track WebM audio. Matroska packet timestamps are quantized,
//! while codec delay and final padding specify which decoded samples are audible.
use super::PreparationError;
mod ebml;
mod track;
use super::{canonical::CanonicalAudio, DecodedSource, MAX_SOURCE_DURATION_SECONDS};
use ebml::{float, uint, Element, Fields};
use std::{
    fs::File,
    io::{BufReader, Read, Seek, SeekFrom},
};
use symphonia::core::{
    packet::PacketRef,
    units::{Duration, Timestamp},
};
use track::{Codec, Track};

fn invalid() -> PreparationError {
    PreparationError::UnsupportedWebm
}

const EBML: u32 = 0x1a45dfa3;
const SEGMENT: u32 = 0x18538067;
const INFO: u32 = 0x1549a966;
const TRACKS: u32 = 0x1654ae6b;
const CLUSTER: u32 = 0x1f43b675;
const SIMPLE_BLOCK: u32 = 0xa3;
const BLOCK_GROUP: u32 = 0xa0;
const MAX_METADATA: usize = 64 * 1024;

fn verify_header(bytes: &[u8]) -> Result<(), PreparationError> {
    let header = Fields::parse(
        bytes,
        &[0x4286, 0x42f7, 0x42f2, 0x42f3, 0x4282, 0x4287, 0x4285],
    )?;
    let version = header.get(0x4287).map(uint).transpose()?.unwrap_or(1);
    let read_version = header.get(0x4285).map(uint).transpose()?.unwrap_or(1);
    if header.require(0x4282)? != b"webm"
        || header.get(0x4286).map(uint).transpose()?.unwrap_or(1) != 1
        || header.get(0x42f2).map(uint).transpose()?.unwrap_or(4) != 4
        || header.get(0x42f3).map(uint).transpose()?.unwrap_or(8) != 8
        || header.get(0x42f7).map(uint).transpose()?.unwrap_or(1) != 1
        || !(1..=4).contains(&read_version)
        || version < read_version
    {
        return Err(invalid());
    }
    Ok(())
}

fn read_segment_size(source: &mut impl Read, mut remaining: u64) -> Result<u64, PreparationError> {
    let header = Element::read(source, &mut remaining)?;
    if header.id != EBML {
        return Err(invalid());
    }
    verify_header(&header.body(source, 4096)?)?;
    let segment = Element::read(source, &mut remaining)?;
    if segment.id != SEGMENT || remaining != 0 {
        return Err(invalid());
    }
    Ok(segment.size)
}

#[derive(Clone, Copy)]
struct Timing {
    tick_ns: u64,
    duration_ns: f64,
}

impl Timing {
    fn read(bytes: &[u8]) -> Result<Self, PreparationError> {
        // External segment links and presentation variants are outside this importer.
        let info = Fields::parse(
            bytes,
            &[0x2ad7b1, 0x4489, 0x4d80, 0x5741, 0x73a4, 0x4461, 0x7ba9],
        )?;
        let tick_ns = info
            .get(0x2ad7b1)
            .map(uint)
            .transpose()?
            .unwrap_or(1_000_000);
        let duration_ns = float(info.require(0x4489)?)? * tick_ns as f64;
        // A tick must distinguish even the shortest (2.5 ms) Opus packet.
        if !(1..=1_000_000).contains(&tick_ns)
            || !duration_ns.is_finite()
            || duration_ns <= 0.0
            || duration_ns > (MAX_SOURCE_DURATION_SECONDS + 2) as f64 * 1e9
        {
            return Err(invalid());
        }
        Ok(Self {
            tick_ns,
            duration_ns,
        })
    }
}

// Matroska writes integer nanoseconds, so a sample boundary may round by up to 0.5 ns.
fn ns_to_frames(ns: u64, rate: u32) -> Result<u64, PreparationError> {
    let scaled = ns.checked_mul(u64::from(rate)).ok_or_else(invalid)?;
    let frames = scaled.saturating_add(500_000_000) / 1_000_000_000;
    if (frames as u128 * 1_000_000_000).abs_diff(scaled as u128) > u128::from(rate) / 2 {
        return Err(invalid());
    }
    Ok(frames)
}

#[derive(Default)]
struct Timeline {
    decoded_frames: u64,
    final_block_start_ns: u64,
    end_ns: f64,
    padded: bool,
    vorbis_priming_frames: Option<u64>,
}

impl Timeline {
    fn cluster(
        &mut self,
        mut bytes: &[u8],
        timing: Timing,
        track: &mut Track,
        output: &mut CanonicalAudio,
        active: &mut impl FnMut() -> Result<(), String>,
    ) -> Result<(), PreparationError> {
        let mut base = None;
        while !bytes.is_empty() {
            active()?;
            let (id, data) = ebml::next(&mut bytes)?;
            let (block, padding) = match id {
                0xe7 if base.is_none() => {
                    base = Some(uint(data)?);
                    continue;
                }
                0xec | 0xa7 | 0xab => continue, // Void, Position, PrevSize.
                SIMPLE_BLOCK => (data, 0),
                BLOCK_GROUP => {
                    let group = Fields::parse(data, &[0xa1, 0x75a2])?;
                    let ns = group.get(0x75a2).unwrap_or(&[0]);
                    if ns.first().is_none_or(|b| b & 0x80 != 0) {
                        return Err(invalid());
                    }
                    (group.require(0xa1)?, ns_to_frames(uint(ns)?, track.rate)?)
                }
                _ => return Err(invalid()),
            };
            // Single-byte track numbers and one visible, unlaced packet per block.
            if self.padded
                || !(5..=65_536).contains(&block.len())
                || block[0] != (0x80 | track.number)
                || block[3] & !0x80 != 0
            {
                return Err(invalid());
            }
            let relative = i16::from_be_bytes([block[1], block[2]]);
            let ts = base
                .ok_or_else(invalid)?
                .checked_add_signed(i64::from(relative))
                .and_then(|v| v.checked_mul(timing.tick_ns))
                .ok_or_else(invalid)?;
            let first_packet = self.decoded_frames == 0 && self.vorbis_priming_frames.is_none();
            // Vorbis needs a first window for overlap. Some muxers place the
            // first playable block at zero, others after that priming window.
            let lead = self
                .vorbis_priming_frames
                .take()
                .filter(|_| ts != 0)
                .unwrap_or(0);
            self.decoded_frames += lead;
            let expected_ns = self.decoded_frames as f64 * 1e9 / f64::from(track.rate);
            if (self.decoded_frames == 0 && ts != 0)
                || (ts as f64 - expected_ns).abs() > timing.tick_ns as f64
            {
                return Err(invalid());
            }
            if lead > 0 {
                // The first audible block is anchored to the stored timestamp.
                // Later blocks follow the codec sample clock within a container tick.
                let silence = (ts as f64 * f64::from(track.rate) / 1e9).round() as usize;
                output.push(&vec![0.0; silence * track.channels], active)?;
            }
            let packet = PacketRef::new(
                track.number.into(),
                Timestamp::new(0),
                Duration::new(0),
                &block[4..],
            );
            let pcm = track
                .decoder
                .decode_ref(&packet)
                .map_err(|_| PreparationError::DamagedAudio("invalid WebM audio packet"))?;
            let frames = pcm.frames() as u64;
            if frames == 0
                || padding > frames
                || pcm.spec().rate() != track.rate
                || pcm.spec().channels().count() != track.channels
            {
                return Err(invalid());
            }
            if matches!(track.codec, Codec::Vorbis) && first_packet {
                if padding != 0 {
                    return Err(invalid());
                }
                self.vorbis_priming_frames = Some(frames);
                continue;
            }
            let mut samples = vec![0.0; pcm.samples_interleaved()];
            pcm.copy_to_slice_interleaved(&mut samples);
            self.decoded_frames += frames;
            self.padded = padding > 0;
            self.final_block_start_ns = ts;
            self.end_ns = ts as f64 + (frames - padding) as f64 * 1e9 / f64::from(track.rate);
            samples.truncate((frames - padding) as usize * track.channels);
            let audible = match &mut track.codec {
                Codec::Opus(head) => head.content(&mut samples),
                Codec::Vorbis => &samples,
            };
            output.push(audible, active)?;
        }
        base.ok_or_else(invalid)?;
        Ok(())
    }
}

pub(super) fn decode(
    file: File,
    destination: &mut File,
    active: &mut impl FnMut() -> Result<(), String>,
) -> Result<DecodedSource, PreparationError> {
    let length = file
        .metadata()
        .map_err(|e| format!("Could not inspect the WebM recording: {e}"))?
        .len();
    let mut source = BufReader::new(file);
    let mut remaining = read_segment_size(&mut source, length)?;
    let mut timing = None;
    let mut destination = Some(destination);
    let mut audio = None;
    let mut timeline = Timeline::default();
    // Limit each in-memory cluster. A recording may contain many clusters.
    while remaining > 0 {
        active()?;
        let child = Element::read(&mut source, &mut remaining)?;
        match child.id {
            INFO if timing.is_none() => {
                timing = Some(Timing::read(&child.body(&mut source, MAX_METADATA)?)?)
            }
            TRACKS if audio.is_none() => {
                let track = Track::read(&child.body(&mut source, MAX_METADATA)?)?;
                let output = CanonicalAudio::new(
                    destination.take().ok_or_else(invalid)?,
                    track.rate,
                    track.channels,
                    super::f32_to_i16,
                )?;
                audio = Some((track, output));
            }
            CLUSTER => {
                let (track, output) = audio.as_mut().ok_or_else(invalid)?;
                let timing = timing.ok_or_else(invalid)?;
                let bytes = child.body(&mut source, 16 * 1024 * 1024)?;
                timeline.cluster(&bytes, timing, track, output, active)?;
            }
            0x114d9b74 | 0x1254c367 | 0x1c53bb6b | 0xec => {
                // SeekHead, Tags, Cues, Void
                source
                    .seek(SeekFrom::Current(child.size as i64))
                    .map_err(|e| format!("Could not seek in the WebM recording: {e}"))?;
            }
            _ => return Err(invalid()),
        }
    }
    let timing = timing.ok_or_else(invalid)?;
    let (track, output) = audio.ok_or_else(invalid)?;
    // Without DiscardPadding, Vorbis exposes the whole last overlap window.
    // FFmpeg-written Duration can fall inside that window and is not a sample trim.
    let inside_final_vorbis_window = matches!(track.codec, Codec::Vorbis)
        && !timeline.padded
        && timing.duration_ns > timeline.final_block_start_ns as f64
        && timing.duration_ns < timeline.end_ns;
    if timeline.end_ns == 0.0
        || !inside_final_vorbis_window
            && (timeline.end_ns - timing.duration_ns).abs() > timing.tick_ns as f64
    {
        return Err(invalid());
    }
    active()?;
    output
        .finish(format!("{:?}", track.decoder.codec_params().codec))
        .map_err(Into::into)
}

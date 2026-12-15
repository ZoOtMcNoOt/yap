use std::path::Path;
use std::time::Instant;

use yap_desktop_lib::audio::preprocess::{downmix_to_mono, LinearResampler};
use yap_desktop_lib::live::stream::{self, LiveStreamEngine};
use yap_desktop_lib::stt::{nemotron, parity::word_error_rate};

fn main() {
    let args = std::env::args().skip(1).collect::<Vec<_>>();
    if args == ["--verify-model"] {
        let view = nemotron::verify_model(true);
        if view.status != nemotron::FallbackModelStatus::Ready {
            eprintln!("Nemotron file verification failed: {:?}", view.status);
            std::process::exit(1);
        }
        return;
    }
    let Some((language, inputs)) = profile_inputs(&args) else {
        eprintln!("usage: nemotron_profile [--language BCP47] (<clip.wav> [reference.txt] | --batch <clip.wav>...) | --verify-model");
        std::process::exit(2);
    };
    let batch = inputs[0] == "--batch";
    let paths = if batch { &inputs[1..] } else { &inputs[..1] };
    let reference = inputs.get(1).filter(|_| !batch).map(|path| {
        let text = std::fs::read_to_string(path).unwrap_or_else(|err| {
            eprintln!("failed to read reference: {err}");
            std::process::exit(1);
        });
        if text.trim().is_empty() {
            eprintln!("reference transcript is empty");
            std::process::exit(1);
        }
        text
    });

    let mut model = None;
    for (index, path) in paths.iter().enumerate() {
        let wav = read_wav(Path::new(path)).unwrap_or_else(|err| {
            eprintln!("failed to read {path}: {err}");
            std::process::exit(1);
        });
        let (engine, load_ms) = model.get_or_insert_with(|| load_recognizer(language));
        let reset_us = (index > 0).then(|| {
            let started = Instant::now();
            engine.reset();
            started.elapsed().as_micros()
        });
        let result = decode_clip(engine, &wav.samples);
        if batch {
            println!(
                "{}",
                serde_json::json!({
                    "input": path,
                    "language_bcp47": language,
                    "samples": wav.samples.len(),
                    "load_ms": (index == 0).then_some(*load_ms),
                    "reset_us": reset_us,
                    "first_text_ms": result.first_text_ms,
                    "decode_ms": result.decode_ms,
                    "partial_chunk_samples": result.partial_chunk_samples,
                    "partial_chunk_us": result.partial_chunk_us,
                    "finish_us": result.finish_us,
                    "transcript": result.text
                })
            );
        } else {
            println!("language_bcp47={language}");
            print_profile(path, &wav, *load_ms, result, reference.as_deref());
        }
    }
}

fn profile_inputs(args: &[String]) -> Option<(&str, &[String])> {
    let (language, inputs) = match args {
        [flag, language, rest @ ..] if flag == "--language" => (language.as_str(), rest),
        _ => ("en-US", args),
    };
    if language.is_empty() || language.starts_with("--") {
        return None;
    }
    let paths = match inputs {
        [flag, paths @ ..] if flag == "--batch" && !paths.is_empty() => paths,
        [_] | [_, _] => inputs,
        _ => return None,
    };
    if paths.iter().any(|path| path.starts_with("--")) {
        return None;
    }
    Some((language, inputs))
}

fn load_recognizer(language: &str) -> (LiveStreamEngine, u128) {
    let started = Instant::now();
    let engine = LiveStreamEngine::new_for_language(language).unwrap_or_else(|err| {
        eprintln!("failed to load Nemotron: {}", err.user_message());
        std::process::exit(1);
    });
    (engine, started.elapsed().as_millis())
}

struct ClipResult {
    text: String,
    decode_ms: u128,
    partial_chunk_samples: usize,
    partial_chunk_us: u128,
    finish_us: u128,
    first_text_ms: Option<u128>,
    chunks: usize,
}

fn decode_clip(engine: &mut LiveStreamEngine, samples: &[f32]) -> ClipResult {
    let chunk = stream::chunk_samples();
    let mut final_text = String::new();
    let mut first_text_ms = None;
    let mut chunks = 0usize;
    let decode_started = Instant::now();
    let mut partial_chunk_started = None;

    for samples in samples.chunks(chunk) {
        chunks += 1;
        if samples.len() < chunk {
            partial_chunk_started = Some(Instant::now());
        }
        if let Some(text) = engine.accept_samples(samples) {
            if first_text_ms.is_none() {
                first_text_ms = Some(decode_started.elapsed().as_millis());
            }
            final_text = text;
        }
    }
    let finish_started = Instant::now();
    let partial_chunk_us =
        partial_chunk_started.map_or(0, |start| (finish_started - start).as_micros());
    let finished_text = engine.finish();
    let finish_us = finish_started.elapsed().as_micros();
    if let Some(text) = finished_text {
        if first_text_ms.is_none() {
            first_text_ms = Some(decode_started.elapsed().as_millis());
        }
        final_text = text;
    }

    ClipResult {
        text: final_text,
        decode_ms: decode_started.elapsed().as_millis(),
        partial_chunk_samples: samples.len() % chunk,
        partial_chunk_us,
        finish_us,
        first_text_ms,
        chunks,
    }
}

fn print_profile(
    path: &str,
    wav: &WavAudio,
    load_ms: u128,
    result: ClipResult,
    reference: Option<&str>,
) {
    let ClipResult {
        text,
        decode_ms,
        partial_chunk_samples,
        partial_chunk_us,
        finish_us,
        first_text_ms,
        chunks,
    } = result;
    let audio_ms = wav.samples.len() as u64 * 1000 / 16_000;
    let rtf = decode_ms as f64 / audio_ms.max(1) as f64;

    println!("model=Nemotron 3.5 ASR Streaming 0.6B INT8");
    println!("input={path}");
    println!("source_rate={} channels={}", wav.source_rate, wav.channels);
    println!("audio_ms={audio_ms}");
    println!("chunk_ms={}", yap_desktop_lib::stt::nemotron::CHUNK_MS);
    println!("chunks={chunks}");
    println!("load_ms={load_ms}");
    println!("decode_ms={decode_ms}");
    println!("partial_chunk_samples={partial_chunk_samples}");
    println!("partial_chunk_us={partial_chunk_us}");
    println!("finish_us={finish_us}");
    println!("rtf={rtf:.3}");
    println!(
        "first_text_ms={}",
        first_text_ms
            .map(|value| value.to_string())
            .unwrap_or_else(|| "none".into())
    );

    if let Some(reference) = reference {
        let wer = word_error_rate(reference, &text) * 100.0;
        println!("punctuation_sensitive_wer_percent={wer:.2}");
    }

    println!("transcript={}", text.trim());
}

struct WavAudio {
    source_rate: u32,
    channels: usize,
    samples: Vec<f32>,
}

fn read_wav(path: &Path) -> Result<WavAudio, String> {
    let bytes = std::fs::read(path).map_err(|err| err.to_string())?;
    decode_wav(&bytes)
}

fn decode_wav(bytes: &[u8]) -> Result<WavAudio, String> {
    if bytes.get(0..4) != Some(b"RIFF") || bytes.get(8..12) != Some(b"WAVE") {
        return Err("expected RIFF/WAVE file".into());
    }

    let mut cursor = 12usize;
    let mut fmt = None;
    let mut data = None;

    while cursor + 8 <= bytes.len() {
        let id = &bytes[cursor..cursor + 4];
        let len = u32::from_le_bytes(bytes[cursor + 4..cursor + 8].try_into().unwrap()) as usize;
        cursor += 8;
        if cursor + len > bytes.len() {
            return Err("truncated wav chunk".into());
        }
        match id {
            b"fmt " => fmt = Some(parse_fmt(&bytes[cursor..cursor + len])?),
            b"data" => data = Some(&bytes[cursor..cursor + len]),
            _ => {}
        }
        cursor += len + (len % 2);
    }

    let fmt = fmt.ok_or_else(|| "missing fmt chunk".to_string())?;
    let data = data.ok_or_else(|| "missing data chunk".to_string())?;
    if data.is_empty() || !data.len().is_multiple_of(usize::from(fmt.block_align)) {
        return Err("expected complete WAV audio frames".into());
    }
    let interleaved = decode_samples(data, fmt.audio_format, fmt.bits_per_sample)?;
    let mono = downmix_to_mono(&interleaved, fmt.channels as usize);
    let samples = if fmt.sample_rate == 16_000 {
        mono
    } else {
        let mut resampler = LinearResampler::new(fmt.sample_rate, 16_000);
        let mut output = resampler.push(&mono);
        output.extend(resampler.finish());
        output
    };

    Ok(WavAudio {
        source_rate: fmt.sample_rate,
        channels: fmt.channels as usize,
        samples,
    })
}

struct WavFmt {
    audio_format: u16,
    channels: u16,
    sample_rate: u32,
    block_align: u16,
    bits_per_sample: u16,
}

fn parse_fmt(bytes: &[u8]) -> Result<WavFmt, String> {
    if bytes.len() < 16 {
        return Err("fmt chunk too short".into());
    }
    let fmt = WavFmt {
        audio_format: u16::from_le_bytes(bytes[0..2].try_into().unwrap()),
        channels: u16::from_le_bytes(bytes[2..4].try_into().unwrap()),
        sample_rate: u32::from_le_bytes(bytes[4..8].try_into().unwrap()),
        block_align: u16::from_le_bytes(bytes[12..14].try_into().unwrap()),
        bits_per_sample: u16::from_le_bytes(bytes[14..16].try_into().unwrap()),
    };
    let byte_rate = u32::from_le_bytes(bytes[8..12].try_into().unwrap());
    if fmt.sample_rate == 0
        || fmt.block_align == 0
        || fmt.channels.checked_mul(fmt.bits_per_sample / 8) != Some(fmt.block_align)
        || fmt.sample_rate.checked_mul(u32::from(fmt.block_align)) != Some(byte_rate)
    {
        return Err("invalid WAV frame layout or sample rate".into());
    }
    Ok(fmt)
}

fn decode_samples(
    data: &[u8],
    audio_format: u16,
    bits_per_sample: u16,
) -> Result<Vec<f32>, String> {
    // Match saved-dictation replay. Signed PCM uses the magnitude of the
    // negative endpoint so the minimum code is exactly -1.0.
    match (audio_format, bits_per_sample) {
        (1, 16) => Ok(data
            .as_chunks::<2>()
            .0
            .iter()
            .map(|chunk| f32::from(i16::from_le_bytes(*chunk)) / 32_768.0)
            .collect()),
        (1, 24) => Ok(data
            .as_chunks::<3>()
            .0
            .iter()
            .map(|chunk| {
                let value = ((chunk[0] as i32) << 8)
                    | ((chunk[1] as i32) << 16)
                    | ((chunk[2] as i32) << 24);
                (value >> 8) as f32 / 8_388_608.0
            })
            .collect()),
        (1, 32) => Ok(data
            .as_chunks::<4>()
            .0
            .iter()
            .map(|chunk| i32::from_le_bytes(*chunk) as f32 / 2_147_483_648.0)
            .collect()),
        (3, 32) => data
            .as_chunks::<4>()
            .0
            .iter()
            .map(|chunk| {
                let sample = f32::from_le_bytes(*chunk);
                if !sample.is_finite() {
                    return Err("non-finite WAV sample".into());
                }
                Ok(sample.clamp(-1.0, 1.0))
            })
            .collect(),
        _ => Err(format!(
            "unsupported wav format={audio_format} bits={bits_per_sample}"
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn profile_language_applies_to_single_and_batch_inputs() {
        let clip = ["clip.wav".to_string(), "reference.txt".to_string()];
        assert_eq!(profile_inputs(&clip), Some(("en-US", clip.as_slice())));
        let batch = ["--language", "en-GB", "--batch", "a.wav", "b.wav"].map(String::from);
        assert_eq!(profile_inputs(&batch), Some(("en-GB", &batch[2..])));
        let single = ["--language", "fr-FR", "clip.wav"].map(String::from);
        assert_eq!(profile_inputs(&single), Some(("fr-FR", &single[2..])));
        for invalid in [
            &batch[..1],
            &batch[..2],
            &batch[..3],
            &batch[2..3],
            &["--language", "--batch", "a.wav"].map(String::from),
            &["--language", "en-GB", "--verify-model"].map(String::from),
        ] {
            assert!(profile_inputs(invalid).is_none());
        }
    }

    fn wav(format: u16, bits: u16, channels: u16, sample_rate: u32, data: &[u8]) -> Vec<u8> {
        let align = channels * (bits / 8);
        let padding = data.len() % 2;
        let mut bytes = Vec::from(*b"RIFF");
        bytes.extend((36 + data.len() as u32 + padding as u32).to_le_bytes());
        bytes.extend(b"WAVEfmt ");
        bytes.extend(16u32.to_le_bytes());
        bytes.extend(format.to_le_bytes());
        bytes.extend(channels.to_le_bytes());
        bytes.extend(sample_rate.to_le_bytes());
        bytes.extend((sample_rate * u32::from(align)).to_le_bytes());
        bytes.extend(align.to_le_bytes());
        bytes.extend(bits.to_le_bytes());
        bytes.extend(b"data");
        bytes.extend((data.len() as u32).to_le_bytes());
        bytes.extend(data);
        if padding != 0 {
            bytes.push(0);
        }
        bytes
    }

    #[test]
    fn pcm16_matches_saved_recording_replay_for_all_codes() {
        let pcm: Vec<_> = (i16::MIN..=i16::MAX).flat_map(i16::to_le_bytes).collect();
        let audio = decode_wav(&wav(1, 16, 1, 16_000, &pcm)).unwrap();
        assert_eq!(audio.samples.len(), 65_536);
        for (sample, value) in audio.samples.iter().zip(i16::MIN..=i16::MAX) {
            assert_eq!(*sample, f32::from(value) / 32_768.0);
        }
    }

    #[test]
    fn preserves_integer_ranges_and_downmixes_complete_frames() {
        let pcm24 = [0, 0, 128, 255, 255, 127];
        let audio = decode_wav(&wav(1, 24, 1, 16_000, &pcm24)).unwrap();
        assert_eq!(audio.samples, [-1.0, 8_388_607.0 / 8_388_608.0]);
        let pcm32 = [i32::MIN, 0, 0, i32::MAX]
            .into_iter()
            .flat_map(i32::to_le_bytes)
            .collect::<Vec<_>>();
        let stereo = decode_wav(&wav(1, 32, 2, 16_000, &pcm32)).unwrap();
        assert_eq!(stereo.samples, [-0.5, 0.5]);
    }

    #[test]
    fn rejects_incomplete_frames_missing_audio_and_invalid_format() {
        for input in [
            wav(1, 16, 1, 16_000, &[0, 0, 1]),
            wav(1, 24, 1, 16_000, &[0, 0, 0, 1]),
            wav(1, 32, 1, 16_000, &[0, 0, 0, 0, 1]),
            wav(1, 16, 2, 16_000, &[0; 6]),
            wav(1, 16, 1, 16_000, &[]),
            wav(1, 16, 0, 16_000, &[0; 2]),
            wav(1, 16, 1, 0, &[0; 2]),
            wav(1, 0, 1, 16_000, &[0; 2]),
        ] {
            assert!(decode_wav(&input).is_err());
        }
    }

    #[test]
    fn preserves_the_final_resampling_interval() {
        let audio = decode_wav(&wav(1, 16, 1, 8_000, &[0, 0, 0, 64])).unwrap();
        assert_eq!(audio.samples, [0.0, 0.25, 0.5, 0.5]);
        let downsampled = decode_wav(&wav(1, 16, 1, 44_100, &[0; 6])).unwrap();
        assert_eq!(downsampled.samples.len(), 2);
    }

    #[test]
    fn requires_the_declared_frame_width_and_byte_rate() {
        for index in [28, 32] {
            let mut input = wav(1, 16, 1, 16_000, &[0; 2]);
            input[index] ^= 1;
            assert!(decode_wav(&input).is_err());
        }
    }

    #[test]
    fn rejects_non_finite_float_samples_and_clamps_finite_audio() {
        for invalid in [f32::NAN, f32::INFINITY, f32::NEG_INFINITY] {
            assert!(decode_wav(&wav(3, 32, 1, 16_000, &invalid.to_le_bytes())).is_err());
        }
        let valid = [1.5f32, -2.0, 0.25]
            .into_iter()
            .flat_map(f32::to_le_bytes)
            .collect::<Vec<_>>();
        assert_eq!(
            decode_wav(&wav(3, 32, 1, 16_000, &valid)).unwrap().samples,
            [1.0, -1.0, 0.25]
        );
    }
}

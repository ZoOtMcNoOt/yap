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
    let batch = args.first().is_some_and(|value| value == "--batch");
    let paths = if batch && args.len() > 1 {
        &args[1..]
    } else if !batch && (1..=2).contains(&args.len()) {
        &args[..1]
    } else {
        eprintln!("usage: nemotron_profile <clip.wav> [reference.txt] | --batch <clip.wav>... | --verify-model");
        std::process::exit(2);
    };

    let reference = args.get(1).filter(|_| !batch).map(|path| {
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
        let (engine, load_ms) = model.get_or_insert_with(load_recognizer);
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
            print_profile(path, &wav, *load_ms, result, reference.as_deref());
        }
    }
}

fn load_recognizer() -> (LiveStreamEngine, u128) {
    let started = Instant::now();
    let engine = LiveStreamEngine::new().unwrap_or_else(|err| {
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
    let interleaved = decode_samples(data, fmt.audio_format, fmt.bits_per_sample)?;
    let mono = downmix_to_mono(&interleaved, fmt.channels as usize);
    let samples = if fmt.sample_rate == 16_000 {
        mono
    } else {
        LinearResampler::new(fmt.sample_rate, 16_000).push(&mono)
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
    bits_per_sample: u16,
}

fn parse_fmt(bytes: &[u8]) -> Result<WavFmt, String> {
    if bytes.len() < 16 {
        return Err("fmt chunk too short".into());
    }
    Ok(WavFmt {
        audio_format: u16::from_le_bytes(bytes[0..2].try_into().unwrap()),
        channels: u16::from_le_bytes(bytes[2..4].try_into().unwrap()),
        sample_rate: u32::from_le_bytes(bytes[4..8].try_into().unwrap()),
        bits_per_sample: u16::from_le_bytes(bytes[14..16].try_into().unwrap()),
    })
}

fn decode_samples(
    data: &[u8],
    audio_format: u16,
    bits_per_sample: u16,
) -> Result<Vec<f32>, String> {
    match (audio_format, bits_per_sample) {
        (1, 16) => Ok(data
            .as_chunks::<2>()
            .0
            .iter()
            .map(|chunk| i16::from_le_bytes(*chunk) as f32 / i16::MAX as f32)
            .collect()),
        (1, 24) => Ok(data
            .as_chunks::<3>()
            .0
            .iter()
            .map(|chunk| {
                let value = ((chunk[0] as i32) << 8)
                    | ((chunk[1] as i32) << 16)
                    | ((chunk[2] as i32) << 24);
                (value >> 8) as f32 / 8_388_607.0
            })
            .collect()),
        (1, 32) => Ok(data
            .as_chunks::<4>()
            .0
            .iter()
            .map(|chunk| i32::from_le_bytes(*chunk) as f32 / i32::MAX as f32)
            .collect()),
        (3, 32) => Ok(data
            .as_chunks::<4>()
            .0
            .iter()
            .map(|chunk| f32::from_le_bytes(*chunk).clamp(-1.0, 1.0))
            .collect()),
        _ => Err(format!(
            "unsupported wav format={audio_format} bits={bits_per_sample}"
        )),
    }
}

use std::sync::mpsc;
use std::thread::JoinHandle;
use std::time::Duration;

use cpal::traits::{DeviceTrait, StreamTrait};

use super::callback::{new_callback_boundary, CaptureCallback, CapturePorts, CaptureSample};

// Default-size devices can deliver a full 200 ms stereo callback at 48 kHz.
const DEFAULT_BUFFER_CAPACITY_SAMPLES: usize = 32_768;
const MIN_CAPTURE_PACKETS: usize = 8;
const MAX_CAPTURE_PACKETS: usize = 96;
const FIXED_BUFFER_SAMPLE_BUDGET: usize = 1_048_576;
// ALSA uses this as its poll deadline throughout capture. A loaded desktop
// can briefly delay a callback even though the microphone is still available.
const CAPTURE_DEVICE_TIMEOUT: Duration = if cfg!(target_os = "linux") {
    Duration::from_secs(2)
} else {
    Duration::from_millis(250)
};

#[cfg(any(target_os = "macos", test))]
mod stream_owner;

pub struct CaptureAdapter {
    #[cfg(target_os = "macos")]
    stream: stream_owner::StreamOwner,
    #[cfg(not(target_os = "macos"))]
    stream: cpal::Stream,
    worker: JoinHandle<()>,
}

impl CaptureAdapter {
    pub fn open<W>(
        device: cpal::Device,
        config: cpal::StreamConfig,
        sample_format: cpal::SampleFormat,
        run_worker: W,
    ) -> Result<Self, String>
    where
        W: FnOnce(CapturePorts, mpsc::Receiver<cpal::StreamError>) + Send + 'static,
    {
        let open = move || open_capture(device, config, sample_format, run_worker);
        #[cfg(target_os = "macos")]
        let (stream, worker) = stream_owner::StreamOwner::open(open)?;
        #[cfg(not(target_os = "macos"))]
        let (stream, worker) = open()?;
        Ok(Self { stream, worker })
    }

    pub fn shutdown(self) -> Result<(), String> {
        let Self { stream, worker } = self;
        #[cfg(target_os = "macos")]
        let stopped = stream.shutdown();
        #[cfg(not(target_os = "macos"))]
        drop(stream);
        let drained = join_capture_worker(worker);
        #[cfg(target_os = "macos")]
        stopped?;
        drained
    }
}

fn open_capture<W>(
    device: cpal::Device,
    config: cpal::StreamConfig,
    sample_format: cpal::SampleFormat,
    run_worker: W,
) -> Result<(cpal::Stream, JoinHandle<()>), String>
where
    W: FnOnce(CapturePorts, mpsc::Receiver<cpal::StreamError>) + Send + 'static,
{
    let (callback, ports) = stream_callback_boundary(&config)?;
    let (errors, error_receiver) = mpsc::sync_channel(1);
    let stream = match sample_format {
        cpal::SampleFormat::F32 => build_capture_stream::<f32>(&device, &config, callback, errors),
        cpal::SampleFormat::I16 => build_capture_stream::<i16>(&device, &config, callback, errors),
        cpal::SampleFormat::U16 => build_capture_stream::<u16>(&device, &config, callback, errors),
        format => Err(format!("Unsupported microphone format: {format}")),
    }?;
    let worker = std::thread::spawn(move || run_worker(ports, error_receiver));
    if let Err(error) = stream.play() {
        drop(stream);
        let message = format!("Microphone access failed: {error}");
        return match join_capture_worker(worker) {
            Ok(()) => Err(message),
            Err(join_error) => Err(format!("{message}; {join_error}")),
        };
    }
    Ok((stream, worker))
}

pub(crate) fn join_capture_worker(worker: JoinHandle<()>) -> Result<(), String> {
    if worker.thread().id() == std::thread::current().id() {
        return Err("Capture worker attempted to join itself.".to_string());
    }
    worker
        .join()
        .map_err(|_| "Capture worker panicked during shutdown.".to_string())
}

pub(super) fn stream_callback_boundary(
    config: &cpal::StreamConfig,
) -> Result<(CaptureCallback, CapturePorts), String> {
    let samples = buffer_capacity_samples(config.buffer_size, config.channels)?;
    // At 512 frames / 48 kHz, 96 callbacks cover a one-second worker stall.
    // Default-size devices can vary their callback length while recording.
    let packets = match config.buffer_size {
        cpal::BufferSize::Default => MAX_CAPTURE_PACKETS,
        cpal::BufferSize::Fixed(_) => {
            (FIXED_BUFFER_SAMPLE_BUDGET / samples).clamp(MIN_CAPTURE_PACKETS, MAX_CAPTURE_PACKETS)
        }
    };
    new_callback_boundary(config.channels, config.sample_rate.0, samples, packets, 0)
}

pub(super) fn buffer_capacity_samples(
    buffer_size: cpal::BufferSize,
    channels: u16,
) -> Result<usize, String> {
    if channels == 0 {
        return Err("Invalid microphone channel count.".into());
    }
    match buffer_size {
        cpal::BufferSize::Default => Ok(DEFAULT_BUFFER_CAPACITY_SAMPLES),
        cpal::BufferSize::Fixed(frames) => usize::try_from(frames)
            .ok()
            .and_then(|frames| frames.checked_mul(usize::from(channels)))
            .filter(|samples| *samples > 0)
            .ok_or_else(|| "Invalid microphone buffer size.".to_string()),
    }
}

fn build_capture_stream<T>(
    device: &cpal::Device,
    config: &cpal::StreamConfig,
    mut callback: CaptureCallback,
    errors: mpsc::SyncSender<cpal::StreamError>,
) -> Result<cpal::Stream, String>
where
    T: cpal::SizedSample + CaptureSample,
{
    device
        .build_input_stream(
            config,
            move |input: &[T], _| callback.write(input),
            move |error| {
                let _ = errors.try_send(error);
            },
            Some(CAPTURE_DEVICE_TIMEOUT),
        )
        .map_err(|error| format!("Microphone access failed: {error}"))
}

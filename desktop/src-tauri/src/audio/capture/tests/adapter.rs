use super::super::adapter::{
    buffer_capacity_samples, join_capture_worker, stream_callback_boundary,
};

const CHANNELS: u16 = 2;

#[test]
fn callback_capacity_honors_fixed_frames_and_bounds_device_defaults() {
    let mut config = cpal::StreamConfig {
        channels: CHANNELS,
        sample_rate: cpal::SampleRate(16_000),
        buffer_size: cpal::BufferSize::Fixed(256),
    };
    assert_eq!(buffer_capacity_samples(&config), Ok(512));
    config.buffer_size = cpal::BufferSize::Default;
    assert_eq!(buffer_capacity_samples(&config), Ok(8192));
    config.channels = u16::MAX;
    config.sample_rate = cpal::SampleRate(u32::MAX);
    assert!(buffer_capacity_samples(&config).unwrap() <= 32_768);
}

#[test]
fn panicked_capture_worker_join_is_reported() {
    let worker = std::thread::spawn(|| panic!("synthetic capture worker panic"));

    assert!(join_capture_worker(worker).is_err());
}

#[test]
fn delayed_worker_preserves_a_quarter_second_of_microphone_audio() {
    let config = cpal::StreamConfig {
        channels: CHANNELS,
        sample_rate: cpal::SampleRate(48_000),
        buffer_size: cpal::BufferSize::Default,
    };
    let (mut callback, ports) = stream_callback_boundary(&config).unwrap();
    const FRAMES: usize = 512;
    const PACKETS: usize = 24;
    const SAMPLES_PER_PACKET: usize = FRAMES * CHANNELS as usize;
    let sample_count = PACKETS * SAMPLES_PER_PACKET;
    let input: Vec<f32> = (0..sample_count)
        .map(|i| i as f32 / sample_count as f32)
        .collect();
    for samples in input.chunks_exact(SAMPLES_PER_PACKET) {
        callback.write_f32_for_test(samples);
    }

    assert_eq!(ports.losses.drain(), Ok(None));
    for (index, expected) in input.chunks_exact(SAMPLES_PER_PACKET).enumerate() {
        let packet = ports.packets.try_recv().unwrap();
        assert_eq!(packet.source_position_frames, (index * FRAMES) as u64);
        assert_eq!(packet.samples.as_slice(), expected);
        ports.returned_buffers.try_send(packet.samples).unwrap();
    }
    callback.write_f32_for_test(&[0.0; FRAMES * CHANNELS as usize]);
    assert_eq!(
        ports.packets.try_recv().unwrap().source_position_frames,
        (PACKETS * FRAMES) as u64
    );
    assert_eq!(ports.losses.drain(), Ok(None));
}

#[cfg(target_os = "linux")]
#[test]
fn default_alsa_capture_keeps_each_full_device_buffer() {
    let config = cpal::StreamConfig {
        channels: CHANNELS,
        sample_rate: cpal::SampleRate(44_100),
        buffer_size: cpal::BufferSize::Default,
    };
    let (mut callback, ports) = stream_callback_boundary(&config).unwrap();
    let mut position = 0;
    // The installed Debian client lost these four callbacks on the same recording.
    for frames in [4398, 4399, 4399, 4409] {
        let input: Vec<f32> = (0..frames * CHANNELS as usize)
            .map(|i| i as f32 / (frames * CHANNELS as usize) as f32)
            .collect();
        callback.write_f32_for_test(&input);
        if let Some(loss) = ports.losses.drain().unwrap() {
            panic!(
                "device callback lost {} frames to {:?}",
                loss.dropped_frames, loss.cause
            );
        }
        let packet = ports.packets.try_recv().unwrap();
        assert_eq!(packet.source_position_frames, position);
        assert_eq!(packet.samples, input);
        position += frames as u64;
        ports.returned_buffers.try_send(packet.samples).unwrap();
    }
}

#[test]
fn larger_device_buffers_share_the_sample_budget_and_report_exact_overflow() {
    for (device_frames, depth) in [(8192, 16), (32_768, 8)] {
        let config = cpal::StreamConfig {
            channels: CHANNELS,
            sample_rate: cpal::SampleRate(48_000),
            buffer_size: cpal::BufferSize::Fixed(device_frames),
        };
        let (mut callback, ports) = stream_callback_boundary(&config).unwrap();
        for _ in 0..=depth {
            callback.write_f32_for_test(&[0.0; CHANNELS as usize]);
        }
        assert_eq!(ports.packets.try_iter().count(), depth);
        let loss = ports.losses.drain().unwrap().unwrap();
        assert_eq!(loss.first_source_position_frames, depth as u64);
        assert_eq!(loss.dropped_frames, 1);
        assert_eq!(
            loss.cause,
            crate::audio::frame::GapCause::CallbackPoolExhausted
        );
    }
}

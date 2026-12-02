use super::super::adapter::{
    buffer_capacity_samples, join_capture_worker, stream_callback_boundary,
};

const CHANNELS: u16 = 2;

#[test]
fn panicked_capture_worker_join_is_reported() {
    let worker = std::thread::spawn(|| panic!("synthetic capture worker panic"));

    assert!(join_capture_worker(worker).is_err());
}

#[test]
fn delayed_worker_preserves_two_seconds_of_microphone_audio() {
    let config = cpal::StreamConfig {
        channels: CHANNELS,
        sample_rate: cpal::SampleRate(48_000),
        buffer_size: cpal::BufferSize::Default,
    };
    let (mut callback, ports) = stream_callback_boundary(&config).unwrap();
    const FRAMES: usize = 512;
    const PACKETS: usize = 188;
    const SAMPLES_PER_PACKET: usize = FRAMES * CHANNELS as usize;
    let sample_count = PACKETS * SAMPLES_PER_PACKET;
    let input: Vec<f32> = (0..sample_count)
        .map(|i| i as f32 / sample_count as f32)
        .collect();
    let (packets, _) = input.as_chunks::<SAMPLES_PER_PACKET>();
    for samples in packets {
        callback.write_f32_for_test(samples);
    }

    assert_eq!(ports.losses.drain(), Ok(None));
    for (index, expected) in packets.iter().enumerate() {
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

#[test]
fn full_device_callbacks_retain_every_sample_and_source_position() {
    let config = cpal::StreamConfig {
        channels: CHANNELS,
        sample_rate: cpal::SampleRate(44_100),
        buffer_size: cpal::BufferSize::Default,
    };
    let (mut callback, ports) = stream_callback_boundary(&config).unwrap();
    let mut position = 0;
    // Four callbacks came from one installed recording. A prior capture delivered 8,818 frames.
    for frames in [4398, 4399, 4399, 4409, 8818] {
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
    assert_eq!(
        buffer_capacity_samples(cpal::BufferSize::Fixed(256), CHANNELS),
        Ok(512)
    );
    let default_samples =
        buffer_capacity_samples(cpal::BufferSize::Default, CHANNELS).unwrap() as u32;
    for (device_frames, depth) in [(default_samples, 16), (4 * default_samples, 8)] {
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

use super::*;

fn write_wave(path: &Path, sample_rate: u32, channels: u16) {
    let mut writer = hound::WavWriter::create(
        path,
        hound::WavSpec {
            channels,
            sample_rate,
            bits_per_sample: 16,
            sample_format: hound::SampleFormat::Int,
        },
    )
    .unwrap();
    for i in 0..sample_rate {
        for &hz in &[440., 880.][..usize::from(channels)] {
            let phase = f64::from(i) * hz * std::f64::consts::TAU / f64::from(sample_rate);
            writer.write_sample((12_000. * phase.sin()) as i16).unwrap();
        }
    }
    writer.finalize().unwrap();
}

#[test]
fn waveform_normalization_preserves_channels_duration_and_identity_route() {
    let root = scratch("wave-profiles");
    let path = root.join("recording.WaV");
    for (rate, channels) in [
        (16_000, 1),
        (8_000, 1),
        (16_000, 2),
        (44_100, 2),
        (48_000, 1),
        (192_000, 2),
    ] {
        write_wave(&path, rate, channels);
        let original = std::fs::read(&path).unwrap();
        let decoded = normalize_import_if_needed(&path, "wave", &root, || Ok(())).unwrap();
        if rate == 16_000 && channels == 1 {
            assert!(decoded.is_none());
        } else {
            let decoded = decoded.unwrap();
            assert_eq!(decoded.evidence.source_codec, "pcm_s16le");
            assert_eq!(decoded.evidence.source_channels, channels);
            assert_eq!(decoded.evidence.source_sample_rate_hz, rate);
            assert_eq!(decoded.evidence.source_frame_count, u64::from(rate));
            assert_eq!(decoded.evidence.output_sample_count, 16_000);
            let mut reader = hound::WavReader::new(decoded.open_source().unwrap()).unwrap();
            assert_eq!(
                (reader.spec().channels, reader.spec().sample_rate),
                (1, 16_000)
            );
            let pcm: Vec<_> = reader
                .samples::<i16>()
                .map(|s| f32::from(s.unwrap()) / 32768.)
                .collect();
            let settled = &pcm[800..15_200];
            let expected = 12_000. / 32768. / f64::from(channels);
            assert!((magnitude(settled, 440.) - expected).abs() < 0.01);
            if channels == 2 {
                assert!((magnitude(settled, 880.) - expected).abs() < 0.01);
            }
        }
        assert_eq!(std::fs::read(&path).unwrap(), original);
        assert_eq!(std::fs::read_dir(&root).unwrap().count(), 1);
    }
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn stereo_wave_preserves_every_downmixed_sample_in_the_canonical_payload() {
    let root = scratch("wave-spool");
    let path = root.join("recorder.wav");
    let mut original = hound::WavWriter::create(
        &path,
        hound::WavSpec {
            channels: 2,
            sample_rate: 16_000,
            bits_per_sample: 16,
            sample_format: hound::SampleFormat::Int,
        },
    )
    .unwrap();
    let mut expected = Vec::new();
    for (left, right) in (i16::MIN..=i16::MAX).map(|sample| (sample, sample)).chain([
        (i16::MIN, i16::MAX),
        (-4, 1),
        (32760, 32767),
        (2, 3),
    ]) {
        original.write_sample(left).unwrap();
        original.write_sample(right).unwrap();
        let sum = i32::from(left) + i32::from(right);
        let average = ((sum + sum.signum()) / 2) as i16;
        expected.extend_from_slice(&average.to_le_bytes());
    }
    original.finalize().unwrap();
    let before = std::fs::read(&path).unwrap();
    let decoded = normalize_import_if_needed(&path, "recording", &root, || Ok(()))
        .unwrap()
        .unwrap();
    let mut file = decoded.open_source().unwrap();
    let layout = crate::jobs::remote::wav::inspect_pcm_wav(&mut file, &mut || Ok(())).unwrap();
    assert_eq!(layout.data_bytes, expected.len() as u64);
    let mut audio = vec![0; layout.data_bytes as usize];
    file.seek(SeekFrom::Start(layout.data_offset)).unwrap();
    file.read_exact(&mut audio).unwrap();
    assert_eq!(audio, expected);
    assert_eq!(std::fs::read(&path).unwrap(), before);
    drop(file);
    drop(decoded);
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn wave_refuses_ambiguous_format_and_incomplete_frames() {
    let root = scratch("wave-invalid");
    let path = root.join("source.wav");
    write_wave(&path, 48_000, 2);
    let original = std::fs::read(&path).unwrap();
    let mut duplicate = original.clone();
    duplicate.splice(36..36, original[12..36].iter().copied());
    let mut partial = original.clone();
    partial.truncate(partial.len() - 2);
    let size = (partial.len() - 44) as u32;
    partial[40..44].copy_from_slice(&size.to_le_bytes());
    let mut bad_stride = original.clone();
    bad_stride[32] = 2;
    let mut float = original.clone();
    float[20] = 3;
    for (mut invalid, guidance) in [
        (duplicate, "incomplete or has inconsistent audio data"),
        (partial, "incomplete or has inconsistent audio data"),
        (bad_stride, "incomplete or has inconsistent audio data"),
        (float, "16-bit PCM WAV"),
    ] {
        let size = (invalid.len() - 8) as u32;
        invalid[4..8].copy_from_slice(&size.to_le_bytes());
        std::fs::write(&path, &invalid).unwrap();
        let fingerprint = crate::media_protocol::inspect_media_source(&path).unwrap();
        let source =
            crate::media_protocol::open_unchanged_media_source(&path, &fingerprint).unwrap();
        let refusal = super::super::normalize_import_if_needed(
            &path,
            &source,
            &fingerprint,
            "wave",
            &root,
            || Ok(()),
        )
        .err()
        .expect("invalid WAV accepted");
        assert!(refusal.recovery_message().unwrap().contains(guidance));
        assert_eq!(std::fs::read(&path).unwrap(), invalid);
        assert_eq!(std::fs::read_dir(&root).unwrap().count(), 1);
    }
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn cancelled_stereo_wave_can_be_retried_from_the_original() {
    let root = scratch("wave-retry");
    let path = root.join("source.wav");
    write_wave(&path, 192_000, 2);
    let original = std::fs::read(&path).unwrap();
    let mut checks = 0;
    let result = normalize_import_if_needed(&path, "wave", &root, || {
        checks += 1;
        if checks == 40 {
            return Err("cancelled".into());
        }
        Ok(())
    });
    assert_eq!(result.err().as_deref(), Some("cancelled"));
    assert_eq!(std::fs::read_dir(&root).unwrap().count(), 1);
    let decoded = normalize_import_if_needed(&path, "wave", &root, || Ok(()))
        .unwrap()
        .unwrap();
    assert_eq!(decoded.evidence.output_sample_count, 16_000);
    drop(decoded);
    assert_eq!(std::fs::read(&path).unwrap(), original);
    std::fs::remove_dir_all(root).unwrap();
}

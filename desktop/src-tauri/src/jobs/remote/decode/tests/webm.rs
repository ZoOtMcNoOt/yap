use super::*;

#[test]
fn webm_matches_ogg_sample_for_sample_after_container_trim() {
    for (webm, ogg) in [
        ("tone-opus.webm", "tone-opus.ogg"),
        ("tone-short-packets.webm", "tone-short-packets.opus"),
    ] {
        let (actual, pcm) = decode(webm);
        let (expected, reference) = decode(ogg);
        assert_eq!(actual, expected);
        assert_eq!(samples(&pcm), samples(&reference));
    }
}

fn replace_webm_field(original: &[u8], old: &[u8], new: &[u8]) -> Vec<u8> {
    let mut bytes = original.to_vec();
    let pos = bytes.windows(old.len()).position(|w| w == old).unwrap();
    bytes[pos..pos + old.len()].copy_from_slice(new);
    bytes
}

fn assert_webm_refused(label: &str, bytes: &[u8]) -> PreparationError {
    let root = scratch(label);
    let source = root.join("recording.WebM");
    std::fs::write(&source, bytes).unwrap();
    let fingerprint = crate::media_protocol::inspect_media_source(&source).unwrap();
    let file = crate::media_protocol::open_unchanged_media_source(&source, &fingerprint).unwrap();
    let error = super::super::normalize_import_if_needed(
        &source,
        &file,
        &fingerprint,
        label,
        &root,
        || Ok(()),
    )
    .err()
    .expect("invalid WebM was prepared");
    drop(file);
    assert!(error.recovery_message().is_some());
    assert_eq!(std::fs::read(&source).unwrap(), bytes);
    assert_eq!(std::fs::read_dir(&root).unwrap().count(), 1);
    std::fs::remove_dir_all(root).unwrap();
    error
}

#[test]
fn webm_refuses_partial_ambiguous_and_inconsistent_recordings() {
    let original = std::fs::read(fixture("tone-short-packets.webm")).unwrap();
    let replace =
        |pattern: &[u8], replacement: &[u8]| replace_webm_field(&original, pattern, replacement);
    // Consistently shorten the enclosing segment as well as the file. The last
    // complete cluster ends early even though every remaining element fits.
    let cluster_id = [0x1f, 0x43, 0xb6, 0x75];
    let final_cluster = original.windows(4).rposition(|w| w == cluster_id).unwrap();
    let mut early_end = original[..final_cluster].to_vec();
    let segment_id = [0x18, 0x53, 0x80, 0x67];
    let size_at = original.windows(4).position(|w| w == segment_id).unwrap() + 4;
    let mut size = ((early_end.len() - size_at - 8) as u64).to_be_bytes();
    size[0] |= 1;
    early_end[size_at..size_at + 8].copy_from_slice(&size);
    let mut unknown_size = original.clone();
    unknown_size[size_at..size_at + 8].copy_from_slice(&[1, 255, 255, 255, 255, 255, 255, 255]);
    assert_eq!(
        assert_webm_refused(
            "multi-track-webm",
            &std::fs::read(fixture("two-audio.webm")).unwrap()
        ),
        PreparationError::MultipleTracks
    );
    let surround = replace(&[0x9f, 0x81, 2], &[0x9f, 0x81, 6]);
    assert_eq!(
        assert_webm_refused("surround-webm", &surround),
        PreparationError::RequiresMonoOrStereo
    );
    for (label, bytes) in [
        ("truncated-payload", original[..final_cluster + 25].to_vec()),
        ("short-header", original[..3].to_vec()),
        ("streaming", unknown_size),
        ("wrong-doc-type", replace(b"webm", b"test")),
        (
            "renamed-ogg",
            std::fs::read(fixture("tone-opus.ogg")).unwrap(),
        ),
        (
            "renamed-flac",
            std::fs::read(fixture("tone-44k-stereo.flac")).unwrap(),
        ),
        ("missing-cluster", early_end),
        ("wrong-codec", replace(b"A_OPUS", b"A_FAKE")),
        ("video-track", replace(&[0x83, 0x81, 2], &[0x83, 0x81, 1])),
        (
            "wrong-delay",
            replace(
                &[0x56, 0xaa, 0x83, 0x72, 0x70, 0xe0],
                &[0x56, 0xaa, 0x83, 0x70, 0x70, 0xe0],
            ),
        ),
        (
            "timestamp-gap",
            replace(&[0xe7, 0x82, 0x01, 0xf2], &[0xe7, 0x82, 0x01, 0xff]),
        ),
        (
            "negative-padding",
            replace(
                &[0x75, 0xa2, 0x83, 0x1e, 0x84, 0x80],
                &[0x75, 0xa2, 0x83, 0xfe, 0x84, 0x80],
            ),
        ),
    ] {
        assert_eq!(
            assert_webm_refused(label, &bytes),
            PreparationError::UnsupportedWebm
        );
    }
}

#[test]
fn webm_cancel_after_writing_audio_and_retry() {
    for (name, expected_samples) in [
        ("tone-short-packets.webm", 32_128),
        ("tone-stereo-vorbis.webm", 16_002),
    ] {
        let root = scratch("webm-retry");
        let source = fixture(name);
        let (result, bytes) = cancel_after_plaintext(&source, &root, "webm-retry");
        assert!(result.unwrap_err().contains("cancelled"));
        assert!(bytes >= 8192);
        assert_eq!(std::fs::read_dir(&root).unwrap().count(), 0);
        let retried = normalize_import_if_needed(&source, "webm-retry", &root, || Ok(()))
            .unwrap()
            .unwrap();
        assert_eq!(retried.evidence.output_sample_count, expected_samples);
        drop(retried);
        assert_eq!(std::fs::read_dir(&root).unwrap().count(), 0);
        std::fs::remove_dir_all(root).unwrap();
    }
}

#[test]
fn webm_vorbis_preserves_the_first_audible_sample_and_the_declared_end() {
    let (evidence, bytes) = decode("tone-mono-vorbis.webm");
    assert_eq!(evidence.source_frame_count, 16_512);
    assert_eq!(evidence.source_channels, 1);
    let pcm: Vec<i16> = bytes[44..]
        .as_chunks::<2>()
        .0
        .iter()
        .map(|pair| i16::from_le_bytes(*pair))
        .collect();
    assert_eq!(pcm.len(), 16_512);
    assert!(pcm[..256].iter().all(|&x| x == 0));
    // FFmpeg PCM16 with the first audible sample kept at its 16 ms timestamp.
    for (i, expected) in [
        (256, 4),
        (257, 819),
        (272, -613),
        (301, 732),
        (8000, 2985),
        (15999, -2363),
        (16511, 3381),
    ] {
        assert!(
            (i32::from(pcm[i]) - expected).abs() <= 2,
            "sample {i}: {}",
            pcm[i]
        );
    }
    let (evidence, zero_origin) = decode("tone-vorbis-zero-origin.webm");
    assert_eq!(evidence.source_frame_count, 16_256);
    assert_eq!(&bytes[44 + 256 * 2..], &zero_origin[44..]);
    let (evidence, bytes) = decode("tone-stereo-vorbis.webm");
    assert_eq!(evidence.source_sample_rate_hz, 44_100);
    assert_eq!(evidence.source_channels, 2);
    // FFmpeg aligns the first audible block to 3 ms (132 samples at 44.1 kHz).
    assert_eq!(evidence.source_frame_count, 44_104);
    assert_eq!(samples(&bytes).len(), 16_002);
}

#[test]
fn webm_vorbis_refuses_conflicting_headers_or_sample_timing() {
    let mono = std::fs::read(fixture("tone-mono-vorbis.webm")).unwrap();
    let ident = b"\x01vorbis\x00\x00\x00\x00\x01";
    let mut wrong_channels = ident.to_vec();
    *wrong_channels.last_mut().unwrap() = 2;
    let duration = 1032.0f64.to_be_bytes();
    for (label, bytes) in [
        (
            "vorbis-header-count",
            replace_webm_field(&mono, b"\x02\x1e", b"\x01\x1e"),
        ),
        (
            "vorbis-channel-conflict",
            replace_webm_field(&mono, ident, &wrong_channels),
        ),
        (
            "vorbis-missing-comment",
            replace_webm_field(&mono, b"\x03vorbis", b"\x02vorbis"),
        ),
        (
            "vorbis-missing-setup",
            replace_webm_field(&mono, b"\x05vorbis", b"\x04vorbis"),
        ),
        (
            "vorbis-nonmatching-end",
            replace_webm_field(&mono, &duration, &992.0f64.to_be_bytes()),
        ),
        ("vorbis-truncated", mono[..mono.len() - 1].to_vec()),
    ] {
        assert_eq!(
            assert_webm_refused(label, &bytes),
            PreparationError::UnsupportedWebm
        );
    }
}

#[test]
fn direct_recorder_exports_preserve_the_opus_clock_and_final_vorbis_window() {
    let (opus, wav) = decode("direct-16k-opus.webm");
    assert_eq!(
        (opus.source_sample_rate_hz, opus.source_frame_count),
        (48_000, 58_656)
    );
    let pcm = samples(&wav);
    assert_eq!(pcm.len(), 19_552);
    assert!((magnitude(&pcm[1600..17_600], 440.0) - 0.125).abs() < 0.005);

    let (vorbis, wav) = decode("direct-16k-vorbis.webm");
    assert_eq!(
        (vorbis.source_sample_rate_hz, vorbis.source_frame_count),
        (16_000, 20_096)
    );
    // FFmpeg PCM includes the complete last window and the first 16 ms of silence.
    let pcm: Vec<i16> = wav[44..]
        .as_chunks::<2>()
        .0
        .iter()
        .map(|pair| i16::from_le_bytes(*pair))
        .collect();
    assert_eq!(pcm.len(), 20_096);
    assert!(pcm[..256].iter().all(|&s| s == 0));
    for (index, expected) in [
        (256, 16),
        (282, -4020),
        (6000, -988),
        (19789, 3485),
        (19988, -423),
        (20095, -95),
    ] {
        assert!(
            (i32::from(pcm[index]) - expected).abs() <= 2,
            "sample {index}"
        );
    }

    let (high_rate, wav) = decode("direct-96k-transient.webm");
    // FFprobe places the first audible block at 1 ms; FFmpeg decodes 9,600 frames across short and long windows.
    assert_eq!(
        (
            high_rate.source_sample_rate_hz,
            high_rate.source_frame_count
        ),
        (96_000, 96 + 9_600)
    );
    assert_eq!(samples(&wav).len(), 1_616);
}

use std::{
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc,
    },
    time::{Duration, Instant},
};

use super::{request, TestDirectory};
use crate::media_protocol::{admission_metadata, MediaOwner};

#[test]
fn admission_mints_fresh_opaque_urls_and_reclaims_oldest_at_capacity() {
    let directory = TestDirectory::new("opaque-capacity");
    let path = directory.join("private-meeting.wav");
    std::fs::write(&path, b"0123456789").unwrap();
    let owner = MediaOwner::with_capacity_for_test(2);

    let first = owner.admit(&path, 32 * 1024 * 1024).unwrap();
    let second = owner.admit(&path, 32 * 1024 * 1024).unwrap();
    let third = owner.admit(&path, 32 * 1024 * 1024).unwrap();

    assert_ne!(first.url, second.url);
    assert_ne!(second.url, third.url);
    assert!(!first.url.contains("private-meeting"));
    assert!(!first.url.contains(".wav"));
    assert_eq!(owner.active_admission_count_for_test(), 2);
    assert_eq!(request(&first.url, "GET", None).status, 404);
    assert_eq!(request(&third.url, "GET", None).body, b"0123456789");
}

#[test]
fn release_revokes_a_url_and_is_idempotent() {
    let directory = TestDirectory::new("release");
    let path = directory.join("meeting.wav");
    std::fs::write(&path, b"RIFFpayload").unwrap();
    let owner = MediaOwner::with_capacity_for_test(4);
    let admission = owner.admit(&path, 32 * 1024 * 1024).unwrap();

    assert!(owner.release(&admission.url));
    assert!(!owner.release(&admission.url));
    assert_eq!(request(&admission.url, "GET", None).status, 404);
    assert_eq!(owner.active_admission_count_for_test(), 0);
}

#[test]
fn admissions_expire_after_idle_and_absolute_lifetimes() {
    let directory = TestDirectory::new("expiry");
    let path = directory.join("meeting.wav");
    std::fs::write(&path, b"RIFFpayload").unwrap();
    let elapsed_ms = Arc::new(AtomicU64::new(0));
    let base = Instant::now();
    let clock_elapsed = Arc::clone(&elapsed_ms);
    let owner = MediaOwner::with_policy_for_test(
        4,
        Duration::from_millis(5),
        Duration::from_millis(10),
        Arc::new(move || base + Duration::from_millis(clock_elapsed.load(Ordering::Acquire))),
    );
    let admission = owner.admit(&path, 32 * 1024 * 1024).unwrap();

    elapsed_ms.store(4, Ordering::Release);
    assert_eq!(request(&admission.url, "HEAD", None).status, 200);
    elapsed_ms.store(8, Ordering::Release);
    assert_eq!(request(&admission.url, "HEAD", None).status, 200);
    elapsed_ms.store(11, Ordering::Release);
    assert_eq!(request(&admission.url, "HEAD", None).status, 404);
    assert_eq!(owner.active_admission_count_for_test(), 0);

    let idle_admission = owner.admit(&path, 32 * 1024 * 1024).unwrap();
    elapsed_ms.store(17, Ordering::Release);
    assert_eq!(request(&idle_admission.url, "HEAD", None).status, 404);
    assert_eq!(owner.active_admission_count_for_test(), 0);
}

#[test]
fn admission_preserves_u64_length_as_decimal_and_fails_closed_for_waveforms() {
    let length = 9_007_199_254_740_993_u64;
    let (byte_length, waveform_eligible) = admission_metadata(length, 32 * 1024 * 1024);

    assert_eq!(byte_length, "9007199254740993");
    assert!(!waveform_eligible);
}

#[test]
fn verified_ranges_require_the_current_proven_wav_and_share_its_revocation() {
    use crate::media_protocol::server::STREAM_BUFFER_BYTES;
    let dir = TestDirectory::new("verified-ranges");
    let path = dir.join("original.wav");
    let data =
        include_bytes!("../../../../../server/tests/fixtures/asr/2086-149220-0033.wav").as_slice();
    let samples = 118_960;
    std::fs::write(&path, data).unwrap();
    let owner = MediaOwner::new();
    let original = owner.admit(&path, 0).unwrap().url;
    let verified = original.replace("/media/", "/verified-media/");
    let digest = crate::server_connector::hex_sha256(data);
    assert_eq!(
        request(&original, "GET", Some("bytes=0-3")).body,
        &data[..4]
    );
    assert_eq!(request(&verified, "HEAD", None).status, 404);
    assert!(owner
        .verify_wav_timeline(
            &original,
            &dir.join("other.wav"),
            &digest,
            samples,
            |_| true,
            || true
        )
        .is_none());
    assert!(owner
        .verify_wav_timeline(
            &original,
            &path,
            &"0".repeat(64),
            samples,
            |_| true,
            || true
        )
        .is_none());
    assert!(owner
        .verify_wav_timeline(&original, &path, &digest, samples, |_| false, || true)
        .is_none());
    assert!(owner
        .verify_wav_timeline(&original, &path, &digest, samples, |_| true, || false)
        .is_none());
    assert_eq!(request(&verified, "GET", None).status, 404);
    assert_eq!(
        owner.verify_wav_timeline(
            &original,
            &path,
            &digest,
            samples,
            |n| n == data.len() as u64,
            || true
        ),
        Some(verified.clone())
    );
    let start = STREAM_BUFFER_BYTES - 3;
    let partial = request(&verified, "GET", Some(&format!("bytes={start}-")));
    assert_eq!(partial.status, 206);
    assert_eq!(partial.body.len(), data.len() - start);
    assert!(partial.body == data[start..], "verified range bytes differ");
    assert_eq!(request(&verified, "HEAD", None).status, 200);
    assert_eq!(
        owner.verify_wav_timeline(&verified, &path, &digest, samples, |_| true, || true),
        Some(verified.clone())
    );
    assert!(owner.release(&original));
    assert_eq!(request(&verified, "GET", None).status, 404);
    assert!(owner
        .verify_wav_timeline(&verified, &path, &digest, samples, |_| true, || true)
        .is_none());
}

#[test]
fn chosen_file_is_verified_before_its_first_read_and_limited_to_one_result() {
    use crate::media_protocol::{ChosenWavError, SpeakerPlaybackBinding};
    let dir = TestDirectory::new("picked-speaker-original");
    let path = dir.join("new name.wav");
    let bytes =
        include_bytes!("../../../../../server/tests/fixtures/asr/2086-149220-0033.wav").as_slice();
    let samples = 118_960;
    std::fs::write(&path, bytes).unwrap();
    let owner = MediaOwner::new();
    let digest = crate::server_connector::hex_sha256(bytes);
    let binding = SpeakerPlaybackBinding {
        session_id: "s-first".into(),
        output_path: "result-1/transcript.txt".into(),
        result_sha256: "a".repeat(64),
    };
    assert_eq!(
        owner.admit_chosen_wav(
            &path,
            binding.clone(),
            bytes.len() as u64,
            samples,
            &digest,
            || { Err(ChosenWavError::Unavailable) }
        ),
        Err(ChosenWavError::Unavailable)
    );
    let url = owner
        .admit_chosen_wav(
            &path,
            binding.clone(),
            bytes.len() as u64,
            samples,
            &digest,
            || Ok(()),
        )
        .unwrap();
    let raw_alias = url.replace("/verified-media/", "/media/");
    assert_eq!(request(&raw_alias, "GET", None).status, 404);
    assert_eq!(request(&raw_alias, "HEAD", None).status, 404);
    assert_eq!(request(&url, "GET", Some("bytes=3-7")).body, bytes[3..8]);
    assert!(owner
        .current_chosen_wav_length(&raw_alias, &binding, &digest)
        .is_none());
    for other in [
        SpeakerPlaybackBinding {
            session_id: "s-second".into(),
            ..binding.clone()
        },
        SpeakerPlaybackBinding {
            output_path: "result-2/transcript.txt".into(),
            ..binding.clone()
        },
        SpeakerPlaybackBinding {
            result_sha256: "b".repeat(64),
            ..binding.clone()
        },
    ] {
        assert!(owner
            .current_chosen_wav_length(&url, &other, &digest)
            .is_none());
    }
    assert!(owner
        .verify_wav_timeline(&url, &path, &digest, samples, |_| true, || true)
        .is_none());
    assert!(owner.release(&url));
    assert_eq!(request(&url, "GET", None).status, 404);
}

#[test]
fn matched_flac_serves_only_the_prepared_wav_and_releases_its_scratch_slot() {
    use crate::media_protocol::{ChosenWavError, SpeakerPlaybackBinding};
    use std::io::Write;
    let dir = TestDirectory::new("flac-speaker-grant");
    let path = dir.join("renamed.flac");
    let raw = include_bytes!("../../../tests/fixtures/speaker-markers.flac");
    std::fs::write(&path, raw).unwrap();
    let digest = crate::server_connector::hex_sha256(raw);
    let mut wav = tempfile::tempfile().unwrap();
    crate::audio::recording::write_wav_header(&mut wav, 2).unwrap();
    wav.write_all(&(-27999_i16).to_le_bytes()).unwrap();
    let mut bytes = vec![0; 46];
    std::io::Read::read_exact(
        &mut super::super::source::FileRangeReader::new(&wav, 0),
        &mut bytes,
    )
    .unwrap();
    let wav_digest = crate::server_connector::hex_sha256(&bytes);
    let binding = SpeakerPlaybackBinding {
        session_id: "s-saved".into(),
        output_path: "r/transcript.txt".into(),
        result_sha256: "a".repeat(64),
    };
    let owner = MediaOwner::new();
    let admit = |raw_hash: &str, body: &[u8]| {
        owner.admit_chosen_flac(
            &path,
            binding.clone(),
            crate::media_protocol::FlacPlaybackEvidence {
                original_byte_length: raw.len() as u64,
                original_sha256: raw_hash,
                duration_samples: 1,
                wav_sha256: &wav_digest,
            },
            |out| out.write_all(body).map_err(|_| ChosenWavError::Retryable),
            || Ok(()),
        )
    };
    assert_eq!(
        admit(&"1".repeat(64), &bytes),
        Err(ChosenWavError::Mismatch)
    );
    let mut corrupt = bytes.clone();
    corrupt[44] ^= 1;
    assert_eq!(admit(&digest, &corrupt), Err(ChosenWavError::Unavailable));
    let url = admit(&digest, &bytes).unwrap();
    assert_eq!(admit(&digest, &bytes), Err(ChosenWavError::Retryable));
    assert_eq!(request(&url, "GET", Some("bytes=44-45")).body, bytes[44..]);
    assert_eq!(request(&url, "GET", Some("bytes=46-")).status, 416);
    assert_eq!(
        request(&url.replace("/verified-media/", "/media/"), "GET", None).status,
        404
    );
    assert_eq!(
        owner.current_chosen_wav_length(&url, &binding, &wav_digest),
        Some(46)
    );
    owner.release(&url);
    assert_eq!(request(&url, "GET", None).status, 404);
    assert!(admit(&digest, &bytes).is_ok());
}

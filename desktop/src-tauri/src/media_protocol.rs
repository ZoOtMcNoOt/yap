mod admission;
mod http;
mod server;
mod source;
mod verified;
mod wav_timeline;
pub(crate) use wav_timeline::MAX_HEADER_BYTES as MAX_SPEAKER_WAV_HEADER_BYTES;

use std::{
    path::Path,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use admission::{token_from_url, MediaEntry, MediaOwnerInner};
use server::MediaServer;
use source::{
    authorize_playback_source, authorize_playback_source_allowing_path_removal,
    AuthorizedMediaSource,
};

pub(crate) use source::{
    inspect_media_source, open_unchanged_media_source, verify_opened_media_source,
    MediaSourceFingerprint,
};

// Tauri 2.11 custom protocol responders require a complete Cow<'static, [u8]>
// body. A loopback owner preserves HTTP range semantics without buffering media.
const DEFAULT_MAX_ACTIVE_ADMISSIONS: usize = 1024;
const DEFAULT_ADMISSION_IDLE_TTL: Duration = Duration::from_secs(30 * 60);
const DEFAULT_ADMISSION_MAX_TTL: Duration = Duration::from_secs(4 * 60 * 60);

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct MediaAdmission {
    pub(crate) byte_length: String,
    pub(crate) url: String,
    pub(crate) waveform_eligible: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct SpeakerPlaybackBinding {
    pub(crate) session_id: String,
    pub(crate) output_path: String,
    pub(crate) result_sha256: String,
}

pub(crate) struct FlacPlaybackEvidence<'a> {
    pub(crate) original_byte_length: u64,
    pub(crate) original_sha256: &'a str,
    pub(crate) duration_samples: u64,
    pub(crate) wav_sha256: &'a str,
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum ChosenWavError {
    Mismatch,
    Retryable,
    Unavailable,
}

pub(crate) struct MediaOwner {
    inner: Arc<MediaOwnerInner>,
    server: Mutex<Option<MediaServer>>,
}

impl Default for MediaOwner {
    fn default() -> Self {
        Self::new()
    }
}

impl MediaOwner {
    pub(crate) fn new() -> Self {
        Self::with_capacity(DEFAULT_MAX_ACTIVE_ADMISSIONS)
    }

    fn with_capacity(capacity: usize) -> Self {
        Self::with_policy(
            capacity,
            DEFAULT_ADMISSION_IDLE_TTL,
            DEFAULT_ADMISSION_MAX_TTL,
            Arc::new(Instant::now),
        )
    }

    fn with_policy(
        capacity: usize,
        idle_ttl: Duration,
        max_ttl: Duration,
        clock: Arc<dyn Fn() -> Instant + Send + Sync>,
    ) -> Self {
        Self {
            inner: Arc::new(MediaOwnerInner::new(capacity, idle_ttl, max_ttl, clock)),
            server: Mutex::new(None),
        }
    }

    #[cfg(test)]
    fn with_capacity_for_test(capacity: usize) -> Self {
        Self::with_capacity(capacity)
    }

    #[cfg(test)]
    fn with_policy_for_test(
        capacity: usize,
        idle_ttl: Duration,
        max_ttl: Duration,
        clock: Arc<dyn Fn() -> Instant + Send + Sync>,
    ) -> Self {
        Self::with_policy(capacity, idle_ttl, max_ttl, clock)
    }

    pub(crate) fn admit(
        &self,
        path: &Path,
        waveform_byte_limit: u64,
    ) -> Result<MediaAdmission, String> {
        let source = authorize_playback_source(path, None)?;
        self.admit_authorized(source, waveform_byte_limit)
    }

    pub(crate) fn admit_with_path_removal(
        &self,
        path: &Path,
        waveform_byte_limit: u64,
    ) -> Result<MediaAdmission, String> {
        let source = authorize_playback_source_allowing_path_removal(path)?;
        self.admit_authorized(source, waveform_byte_limit)
    }

    pub(crate) fn admit_unchanged(
        &self,
        path: &Path,
        expected: &MediaSourceFingerprint,
        waveform_byte_limit: u64,
    ) -> Result<MediaAdmission, String> {
        let source = authorize_playback_source(path, Some(expected))?;
        self.admit_authorized(source, waveform_byte_limit)
    }

    fn admit_authorized(
        &self,
        source: AuthorizedMediaSource,
        waveform_byte_limit: u64,
    ) -> Result<MediaAdmission, String> {
        let authority = self.ensure_server()?;
        let byte_length = source.byte_length();
        let token = self
            .inner
            .insert_admission(MediaEntry::new(source, self.inner.now()))?;
        let (byte_length, waveform_eligible) = admission_metadata(byte_length, waveform_byte_limit);
        Ok(MediaAdmission {
            byte_length,
            url: format!("http://{authority}/media/{token}"),
            waveform_eligible,
        })
    }

    pub(crate) fn admit_chosen_wav(
        &self,
        path: &Path,
        binding: SpeakerPlaybackBinding,
        expected_length: u64,
        duration_samples: u64,
        expected_sha256: &str,
        recheck_result: impl FnOnce() -> Result<(), ChosenWavError>,
    ) -> Result<String, ChosenWavError> {
        if !path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("wav"))
        {
            return Err(ChosenWavError::Mismatch);
        }
        let source =
            authorize_playback_source(path, None).map_err(|_| ChosenWavError::Retryable)?;
        if source.mime != "audio/wav" || source.byte_length() != expected_length {
            return Err(ChosenWavError::Mismatch);
        }
        let proof =
            verified::VerifiedWav::inspect(&source.file, expected_length, expected_sha256, || true)
                .map_err(|_| ChosenWavError::Retryable)?;
        if !source.is_unchanged() {
            return Err(ChosenWavError::Retryable);
        }
        let proof = proof.ok_or(ChosenWavError::Mismatch)?;
        recheck_result()?;
        if proof.duration_samples != Some(duration_samples) {
            return Err(ChosenWavError::Unavailable);
        }
        let authority = self
            .ensure_server()
            .map_err(|_| ChosenWavError::Retryable)?;
        let mut entry = MediaEntry::new(source, self.inner.now());
        entry.verified = std::sync::OnceLock::from(proof);
        entry.speaker_binding = Some(binding);
        let token = self
            .inner
            .insert_admission(entry)
            .map_err(|_| ChosenWavError::Retryable)?;
        Ok(format!("http://{authority}/verified-media/{token}"))
    }

    pub(crate) fn admit_chosen_flac(
        &self,
        path: &Path,
        binding: SpeakerPlaybackBinding,
        expected: FlacPlaybackEvidence<'_>,
        materialize: impl FnOnce(&mut std::fs::File) -> Result<(), ChosenWavError>,
        recheck_result: impl FnOnce() -> Result<(), ChosenWavError>,
    ) -> Result<String, ChosenWavError> {
        if !path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("flac"))
        {
            return Err(ChosenWavError::Mismatch);
        }
        let source =
            authorize_playback_source(path, None).map_err(|_| ChosenWavError::Retryable)?;
        if source.byte_length() != expected.original_byte_length {
            return Err(ChosenWavError::Mismatch);
        }
        let reservation = self
            .inner
            .reserve_flac_playback()
            .ok_or(ChosenWavError::Retryable)?;
        let mut input = source
            .file
            .try_clone()
            .map_err(|_| ChosenWavError::Retryable)?;
        let digest = crate::bounded_file::sha256_reader(
            &mut input,
            expected.original_byte_length,
            &mut || {
                source
                    .is_unchanged()
                    .then_some(())
                    .ok_or_else(|| "Original recording changed".to_owned())
            },
        )
        .map_err(|_| ChosenWavError::Retryable)?;
        if !source.is_unchanged() {
            return Err(ChosenWavError::Retryable);
        }
        if digest != expected.original_sha256 {
            return Err(ChosenWavError::Mismatch);
        }
        let length = expected
            .duration_samples
            .checked_mul(2)
            .and_then(|n| n.checked_add(44))
            .ok_or(ChosenWavError::Unavailable)?;
        let mut file = tempfile::tempfile().map_err(|_| ChosenWavError::Retryable)?;
        materialize(&mut file)?;
        let proof = verified::VerifiedWav::inspect(&file, length, expected.wav_sha256, || {
            source.is_unchanged()
        })
        .map_err(|_| ChosenWavError::Retryable)?
        .ok_or(ChosenWavError::Unavailable)?;
        if proof.duration_samples != Some(expected.duration_samples) {
            return Err(ChosenWavError::Unavailable);
        }
        recheck_result()?;
        if !source.is_unchanged() {
            return Err(ChosenWavError::Retryable);
        }
        let authority = self
            .ensure_server()
            .map_err(|_| ChosenWavError::Retryable)?;
        let mut entry = MediaEntry::new(source, self.inner.now());
        entry.verified = std::sync::OnceLock::from(proof);
        entry.speaker_binding = Some(binding);
        entry.private_wav = Some(admission::PrivateWav {
            file,
            length,
            _reservation: reservation,
        });
        let token = self
            .inner
            .insert_admission(entry)
            .map_err(|_| ChosenWavError::Retryable)?;
        Ok(format!("http://{authority}/verified-media/{token}"))
    }

    pub(crate) fn current_chosen_wav_length(
        &self,
        url: &str,
        binding: &SpeakerPlaybackBinding,
        source_sha256: &str,
    ) -> Option<u64> {
        let authority = self.server.lock().ok()?.as_ref()?.authority().to_owned();
        let token = token_from_url(url, &authority)?;
        if url != format!("http://{authority}/verified-media/{token}") {
            return None;
        }
        let entry = self.inner.admission(&token)?;
        (entry.speaker_binding.as_ref() == Some(binding)
            && entry.verified.get()?.matches(source_sha256)
            && entry.source_is_unchanged()
            && self.inner.is_current(&token, &entry))
        .then_some(entry.byte_length())
    }

    pub(crate) fn verify_wav_timeline(
        &self,
        url: &str,
        source_path: &Path,
        source_sha256: &str,
        duration_samples: u64,
        matches_manifest: impl FnOnce(u64) -> bool,
        recheck_result: impl FnOnce() -> bool,
    ) -> Option<String> {
        let authority = self.server.lock().ok()?.as_ref()?.authority().to_owned();
        let token = token_from_url(url, &authority)?;
        let entry = self.inner.admission(&token)?;
        if entry.speaker_binding.is_some()
            || entry.mime() != "audio/wav"
            || entry.source_path() != source_path
            || !entry.source_is_unchanged()
            || !matches_manifest(entry.byte_length())
        {
            return None;
        }
        let current = || self.inner.is_current(&token, &entry);
        if entry.verified.get().is_none() {
            let proof = verified::VerifiedWav::inspect(
                entry.source_file(),
                entry.byte_length(),
                source_sha256,
                current,
            )
            .ok()??;
            if proof.duration_samples != Some(duration_samples)
                || !recheck_result()
                || !current()
                || !entry.source_is_unchanged()
            {
                return None;
            }
            let _ = entry.verified.set(proof);
        }
        let proof = entry.verified.get()?;
        if proof.duration_samples != Some(duration_samples)
            || !proof.matches(source_sha256)
            || !entry.source_is_unchanged()
            || !current()
        {
            return None;
        }
        Some(format!("http://{authority}/verified-media/{token}"))
    }

    pub(crate) fn release(&self, url: &str) -> bool {
        let authority = match self.server.lock() {
            Ok(server) => server.as_ref().map(|server| server.authority().to_string()),
            Err(_) => None,
        };
        let Some(authority) = authority else {
            return false;
        };
        let Some(token) = token_from_url(url, &authority) else {
            return false;
        };
        self.inner.revoke(&token)
    }

    fn ensure_server(&self) -> Result<String, String> {
        let mut server = self
            .server
            .lock()
            .map_err(|_| "Media server lock is unavailable.".to_string())?;
        if server.is_none() {
            *server = Some(MediaServer::start(Arc::clone(&self.inner))?);
        }
        Ok(server
            .as_ref()
            .expect("media server was initialized")
            .authority()
            .to_string())
    }

    #[cfg(test)]
    pub(crate) fn active_admission_count_for_test(&self) -> usize {
        self.inner.active_admission_count()
    }
}

fn admission_metadata(length: u64, waveform_byte_limit: u64) -> (String, bool) {
    (length.to_string(), length <= waveform_byte_limit)
}

#[cfg(test)]
mod tests;

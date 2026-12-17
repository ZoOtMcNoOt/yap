//! Freeze the exact bytes selected for a private dictation before opening a connection.
use super::*;

pub(crate) struct DictationAudio {
    pub(crate) metadata: SessionMetadata,
    pub(crate) manifest_sha256: String,
    wav: Vec<u8>,
}

impl DictationAudio {
    pub(crate) fn pcm(&self) -> &[u8] {
        &self.wav[WAV_HEADER_BYTES as usize..]
    }
}

impl CommittedCapture {
    pub(crate) fn dictation_audio(&self, max_samples: usize) -> Result<DictationAudio, String> {
        let selected = &self.manifest;
        selected.validate()?;
        let id = SessionId::new(selected.session_id.as_str())?;
        let (json, manifest_sha256) =
            read_and_hash_regular_artifact(&self.directory, &format!("live-{id}.commit.json"))?;
        let current: CaptureCommitManifest =
            serde_json::from_str(&json).map_err(|_| "Invalid dictation commit")?;
        if current != *selected {
            return Err("The selected recording changed".into());
        }
        let sidecar = scan::verified_capture_sidecar(&self.directory, selected)?;
        let metadata = sidecar
            .session_metadata
            .ok_or("Missing dictation metadata")?;
        let [track] = sidecar.tracks.as_slice() else {
            return Err("Dictation requires exactly one track".into());
        };
        if metadata.mode != SessionMode::Dictation
            || metadata.origin != SessionOrigin::LiveCapture
            || track.track_id != "live-microphone"
            || track.channels != 1
            || track.sample_rate_hz != 16_000
            || !sidecar.timeline_gaps.is_empty()
            || !sidecar.sequence_gaps.is_empty()
            || sidecar.sequence_gap_overflow.is_some()
            || sidecar.sink_degraded
        {
            return Err("Dictation requires one continuous microphone capture".into());
        }
        let bytes = usize::try_from(selected.audio_bytes).map_err(|_| "Recording too large")?;
        if !selected.contains_pcm_audio()
            || (bytes - WAV_HEADER_BYTES as usize).div_ceil(2) > max_samples
        {
            return Err("Recording outside dictation bounds".into());
        }
        // Validate the owned snapshot itself. Subsequent path changes cannot
        // substitute a different recording between verification and dispatch.
        let wav =
            crate::bounded_file::read_bytes(&self.directory.join(&selected.audio_file), bytes)
                .map_err(|_| "Cannot read the selected recording")?;
        if wav.len() != bytes
            || crate::bounded_file::format_digest(&Sha256::digest(&wav)) != selected.audio_sha256
        {
            return Err("Recording differs from the selected commit".into());
        }
        let (header, _) = wav.split_first_chunk().ok_or("Missing recording header")?;
        let (_, placeholder) =
            artifact_io::validate_pcm_header(header, selected.audio_bytes, "dictation")?;
        if placeholder {
            return Err("Dictation requires a finalized WAV".into());
        }
        Ok(DictationAudio {
            metadata,
            manifest_sha256,
            wav,
        })
    }
}

//! Source refusals can carry recovery instructions into the durable job.
//! Internal diagnostics may include filesystem paths and stay in the native log.
const SOURCE_FILE_REJECTED: &str = "SOURCE_FILE_REJECTED";
const MULTIPLE_TRACKS_GUIDANCE: &str = "This recording contains multiple tracks. Export the audio you want as a separate file with one audio track, then add it with Choose files.";
const DAMAGED_AUDIO_GUIDANCE: &str = "The recording is incomplete or failed an audio integrity check. Obtain an intact copy or export it again, then add the new copy with Choose files.";

pub(in crate::jobs) fn preparation_failure(
    stage_code: &'static str,
    stage_message: &'static str,
    replacement_guidance: Option<&'static str>,
) -> (&'static str, &'static str) {
    match replacement_guidance {
        Some(message) => (SOURCE_FILE_REJECTED, message),
        None => (stage_code, stage_message),
    }
}

pub(in crate::jobs) fn source_replacement_required(
    code: Option<&str>,
    message: Option<&str>,
) -> bool {
    match code {
        Some(SOURCE_FILE_REJECTED) => true,
        // Older clients stored these two source refusals under the preparation stage code.
        Some("CLIENT_PREFLIGHT_FAILED" | "PREPROCESSING_FAILED") => {
            matches!(
                message,
                Some(MULTIPLE_TRACKS_GUIDANCE | DAMAGED_AUDIO_GUIDANCE)
            )
        }
        _ => false,
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(in crate::jobs) enum PreparationError {
    UnsupportedWav,
    IncompleteWav(&'static str),
    WavTooLong,
    MultipleTracks,
    ContainerMismatch(&'static str),
    RequiresMonoOrStereo,
    NonzeroOpusStart,
    UnsupportedWebm,
    DamagedAudio(&'static str),
    Internal(String),
}

impl PreparationError {
    pub(in crate::jobs) fn recovery_message(&self) -> Option<&'static str> {
        match self {
            Self::UnsupportedWav => Some("Export a mono or stereo 16-bit PCM WAV at 8–192 kHz and choose the new file."),
            Self::IncompleteWav(_) => Some("The WAV is incomplete or has inconsistent audio data. Choose an intact copy or export it again."),
            Self::WavTooLong => Some("This WAV exceeds the four-hour import limit. Split it into shorter recordings and choose the files."),
            Self::ContainerMismatch(_) => Some("Choose the original recording with its matching extension, or export a new copy in a supported format."),
            Self::UnsupportedWebm => Some("Choose a finalized WebM with one mono or stereo Opus or Vorbis track. If the file was renamed, choose the copy with its original extension. You can also export a new 16-bit PCM WAV and add it with Choose files."),
            Self::NonzeroOpusStart => Some("Export this Opus clip as a new recording starting at zero, or choose a 16-bit PCM WAV."),
            Self::RequiresMonoOrStereo => Some("Export this recording with one mono or stereo audio track, then add the new copy with Choose files."),
            Self::MultipleTracks => Some(MULTIPLE_TRACKS_GUIDANCE),
            Self::DamagedAudio(_) => Some(DAMAGED_AUDIO_GUIDANCE),
            Self::Internal(_) => None,
        }
    }
}

impl std::fmt::Display for PreparationError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Self::UnsupportedWav => "unsupported WAV container or sample format",
            Self::IncompleteWav(reason) => reason,
            Self::WavTooLong => "Imported recordings accept at most four hours of PCM audio",
            Self::ContainerMismatch(reason) => reason,
            Self::UnsupportedWebm => "WebM import requires a complete, finalized recording with one mono or stereo Opus or Vorbis track and contiguous audio timing.",
            Self::NonzeroOpusStart => "This Opus recording has a nonzero starting timestamp.",
            Self::RequiresMonoOrStereo => "This audio profile requires a mono or stereo track.",
            Self::MultipleTracks => "imported recording contains multiple audio tracks",
            Self::DamagedAudio(reason) => reason,
            Self::Internal(detail) => detail,
        })
    }
}

impl From<String> for PreparationError {
    fn from(detail: String) -> Self {
        Self::Internal(detail)
    }
}

impl From<&str> for PreparationError {
    fn from(detail: &str) -> Self {
        Self::Internal(detail.into())
    }
}

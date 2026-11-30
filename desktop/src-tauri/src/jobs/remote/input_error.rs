//! Source refusals can carry recovery instructions into the durable job.
//! Internal diagnostics may include filesystem paths and stay in the native log.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(in crate::jobs) enum PreparationError {
    DamagedAudio(&'static str),
    Internal(String),
}

impl PreparationError {
    pub(in crate::jobs) fn recovery_message(&self) -> Option<&'static str> {
        match self {
            Self::DamagedAudio(_) => Some("The recording is incomplete or failed an audio integrity check. Obtain an intact copy or export it again, then add the new copy with Choose files."),
            Self::Internal(_) => None,
        }
    }
}

impl std::fmt::Display for PreparationError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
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

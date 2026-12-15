//! Shared file ownership and destination rules for explicit native exports.

use std::{
    path::Path,
    sync::{Arc, OnceLock},
};

use crate::native_file_dialog::{choose_local_file, Action};
use serde::Serialize;
use tokio::sync::{OwnedSemaphorePermit, Semaphore};

pub(crate) mod accepted_correction;
pub(crate) mod accepted_revision_json;
pub(crate) mod recovered_recording;
pub(crate) mod saved_recording;
pub(crate) mod speaker_transcript;

const EXPORT_UNCONFIRMED: &str = "Export could not be confirmed. Check the selected destination before trying again; the file may already have been saved.";

pub(crate) fn export_permit() -> Result<OwnedSemaphorePermit, String> {
    static LIMITER: OnceLock<Arc<Semaphore>> = OnceLock::new();
    Arc::clone(LIMITER.get_or_init(|| Arc::new(Semaphore::new(1))))
        .try_acquire_owned()
        .map_err(|_| "Finish the current export before starting another.".to_string())
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub(crate) enum TranscriptExport {
    Cancelled,
    Saved { path: String },
}

#[tauri::command]
pub(crate) async fn export_transcript(
    window: tauri::WebviewWindow,
    path: String,
) -> Result<TranscriptExport, String> {
    export_text(
        window,
        "transcript-export.txt",
        "Export original transcript — choose a new file",
        move || super::transcripts::read_text_file_at(path.clone()),
    )
    .await
}

pub(crate) async fn export_text(
    window: tauri::WebviewWindow,
    filename: &'static str,
    title: &'static str,
    read: impl Fn() -> Result<String, String> + Send + 'static,
) -> Result<TranscriptExport, String> {
    super::ensure_main_window(&window)?;
    let permit = export_permit()?;

    // Keep admission owned by the blocking worker even if its caller goes away.
    // Writes are byte-bounded; a timeout must not report failure while a write
    // continues and publishes a file after the user has started retrying.
    tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        let original = read()?;
        validate_text(&original)?;
        let selected = choose_local_file(
            &window,
            Action::Save { filename },
            title,
            "UTF-8 transcript text",
            "txt",
        )
        .map_err(|_| "Choose a local destination for the transcript.".to_string())?;
        let Some(selected) = selected else {
            return Ok(TranscriptExport::Cancelled);
        };
        export_selected_transcript(&original, &selected, &crate::paths::app_data_dir(), read)
    })
    .await
    .map_err(|_| EXPORT_UNCONFIRMED.to_string())?
}

#[derive(Debug, Serialize)]
#[serde(untagged)]
pub(crate) enum TranscriptExportError {
    Source {
        #[serde(rename = "sourceError")]
        message: String,
    },
    Other(String),
}

impl TranscriptExportError {
    fn source(message: String) -> Self {
        Self::Source { message }
    }

    pub(crate) fn into_message(self) -> String {
        match self {
            Self::Source { message } | Self::Other(message) => message,
        }
    }
}

impl From<String> for TranscriptExportError {
    fn from(message: String) -> Self {
        Self::Other(message)
    }
}

fn export_selected_transcript(
    original: &str,
    selected: &Path,
    app_data: &Path,
    read_current: impl FnOnce() -> Result<String, String>,
) -> Result<TranscriptExport, String> {
    export_checked_content(
        original,
        selected,
        app_data,
        ExportKind::Transcript,
        read_current,
    )
    .map(|path| TranscriptExport::Saved { path })
    .map_err(TranscriptExportError::into_message)
}

fn export_checked_content(
    original: &str,
    selected: &Path,
    app_data: &Path,
    kind: ExportKind,
    read_current: impl FnOnce() -> Result<String, String>,
) -> Result<String, TranscriptExportError> {
    validate_text(original)?;
    let destination = export_destination(selected, app_data, kind)?;
    let current = read_current().map_err(TranscriptExportError::source)?;
    if current != original {
        return Err(TranscriptExportError::source(
            "The transcript changed while choosing a destination. Review it and retry.".into(),
        ));
    }
    crate::atomic_text::write_new(&destination, original).map_err(|error| {
        if error.kind() == std::io::ErrorKind::AlreadyExists {
            "That file already exists. Choose a new filename; existing files are preserved."
                .to_string()
        } else {
            // Directory sync can fail after the new file was committed.
            EXPORT_UNCONFIRMED.to_string()
        }
    })?;
    Ok(destination.path().to_string_lossy().into_owned())
}

fn validate_text(text: &str) -> Result<(), String> {
    if text.len() as u64 > super::transcripts::MAX_TRANSCRIPT_READ_BYTES {
        return Err("This transcript exceeds the export size limit. Copy the text instead.".into());
    }
    Ok(())
}

pub(crate) enum ExportKind {
    Transcript,
    RecoveredRecording,
    SavedRecording,
    AcceptedWordTimings,
    RevisionBackup,
    ConnectionReview,
    SpeakerTranscript(speaker_transcript::TimedExportFormat),
}

pub(crate) fn export_destination(
    selected: &Path,
    app_data: &Path,
    kind: ExportKind,
) -> Result<crate::atomic_text::NewFileDestination, String> {
    let (extension, description) = match kind {
        ExportKind::SavedRecording => ("wav", "saved recording"),
        ExportKind::RecoveredRecording => ("wav", "recovered recording"),
        ExportKind::AcceptedWordTimings => ("json", "saved word timings"),
        ExportKind::RevisionBackup => ("json", "correction backup"),
        ExportKind::Transcript => ("txt", "transcript"),
        ExportKind::ConnectionReview => ("json", "review package"),
        ExportKind::SpeakerTranscript(format) => (format.extension(), "timed speaker transcript"),
    };
    if !selected.is_absolute() {
        return Err(format!(
            "Choose an absolute local destination for the {description}."
        ));
    }
    let mut selected = selected.to_path_buf();
    if selected.extension().is_none() {
        selected.set_extension(extension);
    }
    if !selected
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case(extension))
    {
        return Err(format!(
            "Choose a .{extension} filename for the {description}."
        ));
    }
    let name = selected
        .file_name()
        .ok_or_else(|| format!("Choose a filename for the {description}."))?;
    let parent = selected
        .parent()
        .and_then(|path| path.canonicalize().ok())
        .filter(|path| path.is_dir())
        .ok_or_else(|| {
            "The export folder is unavailable. Choose another destination.".to_string()
        })?;
    let protected = app_data.canonicalize().map_err(|_| {
        "Yap data could not be verified. Retry after reopening the workspace.".to_string()
    })?;
    if parent.starts_with(protected) {
        return Err("Choose a destination outside Yap's internal data folder.".into());
    }
    crate::atomic_text::NewFileDestination::open(&parent.join(name)).map_err(|_| {
        "The export folder could not be retained. Choose another destination.".to_string()
    })
}

#[cfg(test)]
mod tests;

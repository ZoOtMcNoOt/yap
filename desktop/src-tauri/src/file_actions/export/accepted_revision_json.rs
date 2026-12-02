use std::path::{Path, PathBuf};

use crate::native_file_dialog::{choose_local_file, Action};
use serde::{Deserialize, Serialize};

use super::{ExportKind, TranscriptExportError};
use crate::transcript_correction::timing::load_accepted_timing;

#[derive(Debug, Serialize)]
#[serde(
    tag = "status",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub(crate) enum RevisionJsonExport {
    Cancelled,
    Saved {
        path: String,
        #[serde(flatten)]
        selection: RevisionJsonSelection,
    },
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum RevisionJsonFormat {
    WordTimings,
    Backup,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct RevisionJsonSelection {
    format: RevisionJsonFormat,
    revision: u64,
    source_revision_sha256: String,
    accepted_revision_sha256: String,
    corrected_sha256: String,
}

#[tauri::command]
pub(crate) async fn export_accepted_revision_json(
    window: tauri::WebviewWindow,
    output_path: String,
    selection: RevisionJsonSelection,
) -> Result<RevisionJsonExport, TranscriptExportError> {
    crate::authorization::ensure_main(&window)?;
    let permit = super::export_permit()?;
    tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        let revision = selection.revision;
        let (title, filename, description) = match selection.format {
            RevisionJsonFormat::WordTimings => (
                "Export saved word timings — choose a new file",
                format!("transcript-corrected-r{revision}-words.json"),
                "Word timing JSON",
            ),
            RevisionJsonFormat::Backup => (
                "Back up saved revision — choose a new file",
                format!("correction-{revision:020}.json"),
                "Correction backup JSON",
            ),
        };
        selection.export(Path::new(&output_path), || {
            choose_local_file(
                &window,
                Action::Save {
                    filename: &filename,
                },
                title,
                description,
                "json",
            )
            .map_err(|_| "Choose a local destination for the selected file.".to_string())
        })
    })
    .await
    .map_err(|_| super::EXPORT_UNCONFIRMED.to_string())?
}

impl RevisionJsonSelection {
    fn export(
        self,
        source: &Path,
        choose: impl FnOnce() -> Result<Option<PathBuf>, String>,
    ) -> Result<RevisionJsonExport, TranscriptExportError> {
        let read_document = || match self.format {
            RevisionJsonFormat::Backup => {
                crate::transcript_correction::revision::read_revision_backup(
                    source,
                    self.revision,
                    &self.source_revision_sha256,
                    &self.accepted_revision_sha256,
                    &self.corrected_sha256,
                )
            }
            RevisionJsonFormat::WordTimings => load_accepted_timing(
                source,
                self.revision,
                &self.source_revision_sha256,
                &self.corrected_sha256,
                &self.accepted_revision_sha256,
            )?
            .export_json(),
        };
        let original = read_document().map_err(TranscriptExportError::source)?;
        super::validate_text(&original)?;
        let Some(target) = choose()? else {
            return Ok(RevisionJsonExport::Cancelled);
        };
        let path = super::export_checked_content(
            &original,
            &target,
            &crate::paths::app_data_dir(),
            match self.format {
                RevisionJsonFormat::Backup => ExportKind::RevisionBackup,
                RevisionJsonFormat::WordTimings => ExportKind::AcceptedWordTimings,
            },
            read_document,
        )?;
        if matches!(self.format, RevisionJsonFormat::Backup) {
            crate::transcript_correction::revision::receipt::confirm_backup(source, self.revision, &self.accepted_revision_sha256)
                .map_err(|error| format!("The backup was saved to {path}, but its recovery receipt could not be confirmed. Refresh saved corrections and back up again. {error}"))?;
        }
        Ok(RevisionJsonExport::Saved {
            path,
            selection: self,
        })
    }
}

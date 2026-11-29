use serde::{Deserialize, Serialize};
use std::path::Path;
use tauri_plugin_dialog::DialogExt;

use super::{ExportKind, TranscriptExportError};
use crate::transcript_correction::revision::{read_revision_backup, receipt};

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct BackupSelection {
    revision: u64,
    source_revision_sha256: String,
    accepted_revision_sha256: String,
    corrected_sha256: String,
}

#[derive(Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub(crate) enum BackupResult {
    Cancelled,
    Saved {
        path: String,
        #[serde(flatten)]
        selection: BackupSelection,
    },
}

#[tauri::command]
pub(crate) async fn backup_accepted_transcript_correction(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    output_path: String,
    selection: BackupSelection,
) -> Result<BackupResult, TranscriptExportError> {
    crate::authorization::ensure_main(&window)?;
    let permit = super::export_permit()?;
    tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        let source = Path::new(&output_path);
        let read = || {
            read_revision_backup(
                source, selection.revision, &selection.source_revision_sha256,
                &selection.accepted_revision_sha256, &selection.corrected_sha256,
            )
        };
        let original = read().map_err(TranscriptExportError::source)?;
        super::validate_text(&original)?;
        let selected = app.dialog().file()
            .set_parent(&window)
            .set_title("Back up saved revision — choose a new file")
            .set_file_name(format!("correction-{:020}.json", selection.revision))
            .add_filter("Correction backup JSON", &["json"])
            .blocking_save_file();
        let Some(target) = selected else {
            return Ok(BackupResult::Cancelled);
        };
        let target = target.into_path()
            .map_err(|_| "Choose a local destination for the correction backup.".to_string())?;
        let path = super::export_checked_content(
            &original, &target, &crate::paths::app_data_dir(), ExportKind::RevisionBackup, read,
        )?;
        receipt::confirm_backup(source, selection.revision, &selection.accepted_revision_sha256)
            .map_err(|error| format!("The backup was saved to {path}, but its recovery receipt could not be confirmed. Refresh saved corrections and back up again. {error}"))?;
        Ok(BackupResult::Saved { path, selection })
    })
    .await
    .map_err(|_| super::EXPORT_UNCONFIRMED.to_string())?
}

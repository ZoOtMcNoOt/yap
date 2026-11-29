//! Restore an absent accepted revision when a receipt or successor identifies its exact bytes.
use std::collections::BTreeMap;

use super::*;
use tauri_plugin_dialog::DialogExt;

static RESTORE_PICKER: Mutex<()> = Mutex::new(());
const HISTORY_CHANGED: &str =
    "Correction history changed. Refresh saved corrections and try again.";
const UNCONFIRMED: &str =
    "Could not confirm the restore. Refresh saved corrections to check the current history.";

#[derive(PartialEq)]
struct RestorePlan {
    owner: PathBuf,
    missing: u64,
    expected_sha256: String,
    previous_sha256: Option<String>,
    retained: BTreeMap<u64, String>,
    receipts: BTreeMap<u64, String>,
}

fn inspect(
    source: &TrustedTranscriptCorrectionSource,
    missing: u64,
) -> Result<RestorePlan, String> {
    let owner = existing_correction_owner(source)?.ok_or(HISTORY_CHANGED)?;
    let history = load_retained_history(source, &owner)?;
    if history.gap.as_ref().map(|gap| gap.missing_revision) != Some(missing) {
        return Err(HISTORY_CHANGED.into());
    }
    let expected_sha256 = history
        .revisions
        .iter()
        .find(|entry| entry.revision.revision == missing + 1)
        .and_then(|entry| entry.revision.previous_correction_sha256.clone())
        .or_else(|| {
            history
                .receipts
                .get(&missing)
                .map(|r| r.accepted_sha256.clone())
        })
        .ok_or(HISTORY_CHANGED)?;
    Ok(RestorePlan {
        owner,
        missing,
        expected_sha256,
        previous_sha256: history
            .revisions
            .iter()
            .find(|entry| entry.revision.revision == missing - 1)
            .map(|entry| entry.sha256.clone())
            .or_else(|| {
                history
                    .receipts
                    .get(&(missing - 1))
                    .map(|r| r.accepted_sha256.clone())
            }),
        receipts: receipt_digests(&history),
        retained: retained_digests(history),
    })
}

fn receipt_digests(history: &RetainedHistory) -> BTreeMap<u64, String> {
    history
        .receipts
        .iter()
        .map(|(&number, receipt)| (number, receipt.file_sha256.clone()))
        .collect()
}

fn retained_digests(history: RetainedHistory) -> BTreeMap<u64, String> {
    history
        .revisions
        .into_iter()
        .map(|entry| (entry.revision.revision, entry.sha256))
        .collect()
}

fn restore_from_backup(
    source: &TrustedTranscriptCorrectionSource,
    plan: &RestorePlan,
    backup: &Path,
    mut read_source: impl FnMut(&Path) -> Result<TrustedTranscriptCorrectionSource, String>,
) -> Result<(), String> {
    let bytes = crate::bounded_file::read_bytes(backup, MAXIMUM_REVISION_BYTES)
        .map_err(|_| "Could not read the selected revision backup as a bounded regular file.")?;
    if correction_sha256(&bytes) != plan.expected_sha256 {
        return Err(format!(
            "The selected backup does not match the exact bytes recorded for revision {}.",
            plan.missing
        ));
    }
    let revision = serde_json::from_slice(&bytes)
        .map_err(|_| "The selected revision backup has an unreadable format.")?;
    validate_retained_revision(
        &revision,
        plan.missing,
        plan.previous_sha256.as_deref(),
        source,
    )?;

    let _publication = CORRECTION_PUBLICATION.lock().map_err(|_| HISTORY_CHANGED)?;
    require_current_source(source, &mut read_source)?;
    if inspect(source, plan.missing).map_err(|_| HISTORY_CHANGED)? != *plan {
        return Err(HISTORY_CHANGED.into());
    }
    let path = plan.owner.join(revision_file_name(
        source.kind,
        &source.output_path,
        plan.missing,
    ));
    publish_new_private_file(&path, &bytes).map_err(|_| UNCONFIRMED)?;
    let confirmed = load_retained_history(source, &plan.owner).map_err(|_| UNCONFIRMED)?;
    let mut expected = plan.retained.clone();
    expected.insert(plan.missing, plan.expected_sha256.clone());
    if receipt_digests(&confirmed) != plan.receipts || retained_digests(confirmed) != expected {
        return Err(UNCONFIRMED.into());
    }
    require_current_source(source, &mut read_source).map_err(|_| UNCONFIRMED)?;
    Ok(())
}

#[tauri::command]
pub(crate) async fn restore_missing_transcript_correction(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    output_path: String,
    revision: u64,
) -> Result<bool, String> {
    crate::authorization::ensure_main(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        restore_selected_backup(Path::new(&output_path), revision, || {
            app.dialog()
                .file()
                .set_parent(&window)
                .set_title(format!(
                    "Choose the backup for correction revision {revision}"
                ))
                .add_filter("Correction revision JSON", &["json"])
                .blocking_pick_file()
                .map(|file| {
                    file.into_path()
                        .map_err(|_| "Choose a local correction revision backup.".to_owned())
                })
                .transpose()
        })
    })
    .await
    .map_err(|_| UNCONFIRMED)?
}

fn restore_selected_backup(
    output_path: &Path,
    revision: u64,
    pick: impl FnOnce() -> Result<Option<PathBuf>, String>,
) -> Result<bool, String> {
    let _picker = RESTORE_PICKER
        .try_lock()
        .map_err(|_| "A correction restore is already open.")?;
    let source = read_trusted_transcript_correction_source(output_path)?;
    let plan = inspect(&source, revision)?;
    let Some(backup) = pick()? else {
        return Ok(false);
    };
    restore_from_backup(
        &source,
        &plan,
        &backup,
        read_trusted_transcript_correction_source,
    )?;
    Ok(true)
}

#[cfg(test)]
mod tests;

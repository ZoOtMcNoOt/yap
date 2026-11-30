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
pub(super) struct RestorePlan {
    owner: PathBuf,
    missing: u64,
    expected_sha256: String,
    previous_sha256: Option<String>,
    affected_count: u64,
    damaged: BTreeMap<u64, String>,
    retained: BTreeMap<u64, String>,
    receipts: BTreeMap<u64, String>,
}

fn inspect(
    source: &TrustedTranscriptCorrectionSource,
    missing: u64,
) -> Result<RestorePlan, String> {
    let owner = existing_correction_owner(source)?.ok_or(HISTORY_CHANGED)?;
    let plan = next_repair(source, &owner).ok_or(HISTORY_CHANGED)?;
    if plan.missing != missing || plan.damaged.contains_key(&missing) {
        return Err(HISTORY_CHANGED.into());
    }
    Ok(plan)
}

pub(super) fn next_repair(
    source: &TrustedTranscriptCorrectionSource,
    owner: &Path,
) -> Option<RestorePlan> {
    let (history, damaged) = inspect_recovery_files(source, owner).ok()?;
    let gap = history.gap.as_ref()?;
    let missing = gap.missing_revision;
    if damaged
        .last_key_value()
        .is_some_and(|(&number, _)| number > missing)
    {
        // A damaged suffix beyond the last receipt or successor has no recovery anchor.
        return None;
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
        })?;
    if damaged.get(&missing) == Some(&expected_sha256) {
        return None;
    }
    Some(RestorePlan {
        owner: owner.to_owned(),
        affected_count: gap.missing_count,
        damaged,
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

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DamagedRevision {
    damaged_revision: u64,
    pub(super) message: String,
}

impl RestorePlan {
    fn revision_path(&self, source: &TrustedTranscriptCorrectionSource) -> PathBuf {
        self.owner.join(revision_file_name(
            source.kind,
            &source.output_path,
            self.missing,
        ))
    }

    pub(super) fn report(&self, message: String) -> HistoryError {
        if self.damaged.contains_key(&self.missing) {
            let detail = if self.affected_count == 1 {
                message
            } else {
                format!(
                    "{message} {} saved revisions need recovery. Check the backup for revision {} next.",
                    self.affected_count, self.missing
                )
            };
            HistoryError::Damaged(DamagedRevision {
                damaged_revision: self.missing,
                message: detail,
            })
        } else {
            let damaged_count = self.damaged.len() as u64;
            HistoryError::Missing(MissingRevision {
                missing_revision: self.missing,
                missing_count: self.affected_count - damaged_count,
                damaged_count: Some(damaged_count).filter(|n| *n > 0),
            })
        }
    }
}

fn inspect_recovery_files(
    source: &TrustedTranscriptCorrectionSource,
    owner: &Path,
) -> Result<(RetainedHistory, BTreeMap<u64, String>), String> {
    let (paths, receipts) = revision_paths(source, owner)?;
    let mut damaged = BTreeMap::new();
    let mut healthy = Vec::new();
    for (number, path) in paths {
        let bytes = crate::bounded_file::read_bytes(&path, MAXIMUM_REVISION_BYTES)
            .map_err(|_| HISTORY_CHANGED)?;
        let digest = correction_sha256(&bytes);
        let damaged_file = match receipts.get(&number) {
            Some(receipt) => digest != receipt.accepted_sha256,
            // A broken link between two otherwise valid unreceipted files cannot identify
            // which file changed. Look for an independently invalid revision.
            None => serde_json::from_slice(&bytes).ok().is_none_or(|revision| {
                validate_retained_revision(&revision, number, None, source).is_err()
            }),
        };
        if damaged_file {
            damaged.insert(number, digest);
        } else {
            healthy.push((number, path));
        }
    }
    let history = validate_retained_history(source, (healthy, receipts))?;
    Ok((history, damaged))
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
    let bytes = verified_backup(source, plan, backup)?;
    let _publication = CORRECTION_PUBLICATION.lock().map_err(|_| HISTORY_CHANGED)?;
    require_current_source(source, &mut read_source)?;
    if inspect(source, plan.missing).map_err(|_| HISTORY_CHANGED)? != *plan {
        return Err(HISTORY_CHANGED.into());
    }
    publish_new_private_file(&plan.revision_path(source), &bytes).map_err(|_| UNCONFIRMED)?;
    let (confirmed, damaged) =
        inspect_recovery_files(source, &plan.owner).map_err(|_| UNCONFIRMED)?;
    let mut expected = plan.retained.clone();
    expected.insert(plan.missing, plan.expected_sha256.clone());
    if damaged != plan.damaged
        || receipt_digests(&confirmed) != plan.receipts
        || retained_digests(confirmed) != expected
    {
        return Err(UNCONFIRMED.into());
    }
    require_current_source(source, &mut read_source).map_err(|_| UNCONFIRMED)?;
    Ok(())
}

fn verified_backup(
    source: &TrustedTranscriptCorrectionSource,
    plan: &RestorePlan,
    backup: &Path,
) -> Result<Vec<u8>, String> {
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
    Ok(bytes)
}

fn choose_backup(
    app: &tauri::AppHandle,
    window: &tauri::WebviewWindow,
    revision: u64,
) -> Result<Option<PathBuf>, String> {
    app.dialog()
        .file()
        .set_parent(window)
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
}

#[tauri::command]
pub(crate) async fn check_damaged_revision_backup(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    output_path: String,
    revision: u64,
) -> Result<Option<PathBuf>, String> {
    crate::authorization::ensure_main(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        check_backup_before_move(Path::new(&output_path), revision, || {
            choose_backup(&app, &window, revision)
        })
    })
    .await
    .map_err(|_| HISTORY_CHANGED)?
}

fn check_backup_before_move(
    output: &Path,
    number: u64,
    pick: impl FnOnce() -> Result<Option<PathBuf>, String>,
) -> Result<Option<PathBuf>, String> {
    let _picker = RESTORE_PICKER
        .try_lock()
        .map_err(|_| "A correction restore is already open.")?;
    let source = read_trusted_transcript_correction_source(output)?;
    let inspect = || {
        let owner = existing_correction_owner(&source)?.ok_or(HISTORY_CHANGED)?;
        next_repair(&source, &owner)
            .filter(|plan| plan.missing == number && plan.damaged.contains_key(&number))
            .ok_or_else(|| HISTORY_CHANGED.to_owned())
    };
    let plan = inspect()?;
    let Some(backup) = pick()? else {
        return Ok(None);
    };
    verified_backup(&source, &plan, &backup)?;
    let _publication = CORRECTION_PUBLICATION.lock().map_err(|_| HISTORY_CHANGED)?;
    require_current_source(&source, &mut read_trusted_transcript_correction_source)?;
    if inspect()? != plan {
        return Err(HISTORY_CHANGED.into());
    }
    Ok(Some(plan.revision_path(&source)))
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
            choose_backup(&app, &window, revision)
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

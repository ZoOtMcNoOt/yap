//! Restore an absent accepted revision only when its successor pins the exact backup bytes.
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
    retained: Vec<(u64, String)>,
}

fn inspect(
    source: &TrustedTranscriptCorrectionSource,
    missing: u64,
) -> Result<RestorePlan, String> {
    let owner = existing_correction_owner(source)?.ok_or(HISTORY_CHANGED)?;
    let paths = revision_paths(source.kind, &source.output_path, &owner)?;
    if single_gap(&paths) != Some(missing) {
        return Err(HISTORY_CHANGED.into());
    }
    let mut retained: Vec<(u64, String)> = Vec::with_capacity(paths.len());
    let mut expected_sha256 = None;
    for (number, path) in paths {
        let loaded = load_revision(number, path)?;
        let previous = if number == missing + 1 {
            let digest = loaded
                .revision
                .previous_correction_sha256
                .as_deref()
                .filter(|value| valid_sha256(value))
                .ok_or("The following revision has no valid backup digest.")?;
            expected_sha256 = Some(digest.to_owned());
            Some(digest)
        } else {
            retained.last().map(|(_, digest)| digest.as_str())
        };
        validate_revision(&loaded.revision, number, previous, source)?;
        retained.push((number, loaded.sha256));
    }
    Ok(RestorePlan {
        owner,
        missing,
        expected_sha256: expected_sha256.ok_or(HISTORY_CHANGED)?,
        retained,
    })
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
    let previous = plan
        .retained
        .iter()
        .find(|(number, _)| *number + 1 == plan.missing)
        .map(|(_, digest)| digest.as_str());
    validate_revision(&revision, plan.missing, previous, source)?;

    let _publication = CORRECTION_PUBLICATION.lock().map_err(|_| HISTORY_CHANGED)?;
    require_current_source(source, &mut read_source)?;
    if inspect(source, plan.missing)? != *plan {
        return Err(HISTORY_CHANGED.into());
    }
    let path = plan.owner.join(revision_file_name(
        source.kind,
        &source.output_path,
        plan.missing,
    ));
    publish_new_private_file(&path, &bytes).map_err(|_| UNCONFIRMED)?;
    let chain = load_revision_chain(source, &plan.owner).map_err(|_| UNCONFIRMED)?;
    if chain.len() != plan.retained.len() + 1
        || chain[(plan.missing - 1) as usize].sha256 != plan.expected_sha256
        || plan
            .retained
            .iter()
            .any(|(n, digest)| &chain[(*n - 1) as usize].sha256 != digest)
    {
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
        let _picker = RESTORE_PICKER
            .try_lock()
            .map_err(|_| "A correction restore is already open.")?;
        let source = read_trusted_transcript_correction_source(Path::new(&output_path))?;
        let plan = inspect(&source, revision)?;
        let Some(selected) = app
            .dialog()
            .file()
            .set_parent(&window)
            .set_title(format!(
                "Choose the backup for correction revision {revision}"
            ))
            .add_filter("Correction revision JSON", &["json"])
            .blocking_pick_file()
        else {
            return Ok(false);
        };
        let backup = selected
            .into_path()
            .map_err(|_| "Choose a local correction revision backup.")?;
        restore_from_backup(
            &source,
            &plan,
            &backup,
            read_trusted_transcript_correction_source,
        )?;
        Ok(true)
    })
    .await
    .map_err(|_| UNCONFIRMED)?
}

#[cfg(test)]
mod tests;

//! A durable digest lets history identify its last accepted file after that file disappears.
use super::*;

#[derive(Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RevisionReceipt {
    revision: u64,
    source_revision_sha256: String,
    accepted_revision_sha256: String,
}

#[derive(Clone, PartialEq, Eq)]
pub(super) struct VerifiedReceipt {
    pub(super) accepted_sha256: String,
    pub(super) file_sha256: String,
}

pub(super) fn path_for(revision_path: &Path) -> PathBuf {
    revision_path.with_extension("json.receipt")
}

pub(super) fn read(
    path: &Path,
    source: &TrustedTranscriptCorrectionSource,
    number: u64,
) -> Result<VerifiedReceipt, String> {
    let invalid = || {
        format!("The recovery receipt for correction revision {number} conflicts with its source history.")
    };
    let bytes = crate::bounded_file::read_bytes(path, 1024).map_err(|_| invalid())?;
    let receipt: RevisionReceipt = serde_json::from_slice(&bytes).map_err(|_| invalid())?;
    if receipt.revision != number
        || receipt.source_revision_sha256 != source.source_revision_sha256
        || !valid_sha256(&receipt.accepted_revision_sha256)
    {
        return Err(invalid());
    }
    Ok(VerifiedReceipt {
        accepted_sha256: receipt.accepted_revision_sha256,
        file_sha256: correction_sha256(bytes),
    })
}

pub(super) fn ensure(
    source: &TrustedTranscriptCorrectionSource,
    revision: &LoadedRevision,
) -> Result<(), String> {
    let path = path_for(&revision.path);
    let number = revision.revision.revision;
    match fs::symlink_metadata(&path) {
        Ok(_) => {
            if read(&path, source, number)?.accepted_sha256 != revision.sha256 {
                return Err(format!(
                    "Saved correction revision {number} conflicts with its recovery receipt."
                ));
            }
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            let receipt = RevisionReceipt {
                revision: number,
                source_revision_sha256: source.source_revision_sha256.clone(),
                accepted_revision_sha256: revision.sha256.clone(),
            };
            let bytes = serde_json::to_vec(&receipt)
                .map_err(|_| "Could not encode the correction recovery receipt.")?;
            publish_new_private_file(&path, &bytes)?;
        }
        Err(_) => return Err("Could not inspect the correction recovery receipt.".into()),
    }
    Ok(())
}

pub(crate) fn confirm_backup(
    output: &Path,
    number: u64,
    expected_sha256: &str,
) -> Result<(), String> {
    let _publication = CORRECTION_PUBLICATION
        .lock()
        .map_err(|_| "Saved transcript corrections are unavailable.")?;
    let source = read_trusted_transcript_correction_source(output)?;
    let owner =
        existing_correction_owner(&source)?.ok_or("The backed up revision is unavailable.")?;
    let revisions = load_revision_chain(&source, &owner)?;
    let revision = revisions
        .iter()
        .find(|r| r.revision.revision == number && r.sha256 == expected_sha256)
        .ok_or("The accepted revision file changed.")?;
    require_current_source(&source, &mut read_trusted_transcript_correction_source)?;
    ensure(&source, revision)
}

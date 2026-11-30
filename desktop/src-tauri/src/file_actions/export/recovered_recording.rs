use std::{
    io::{self, Read, Write},
    path::{Path, PathBuf},
};

use sha2::{Digest, Sha256};
use tauri_plugin_dialog::DialogExt;

use crate::audio::{recording, session::SessionId};

const SOURCE_CHANGED: &str =
    "The recovered recording could not be verified. Refresh History and try again.";

#[tauri::command]
pub(crate) async fn export_recovered_recording(
    window: tauri::WebviewWindow,
    session_id: String,
) -> Result<Option<String>, String> {
    crate::authorization::ensure_main(&window)?;
    let session = SessionId::new(session_id)?;
    let permit = super::export_permit()?;
    tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        export_recovered_wav(
            &crate::live::recordings::recordings_dir(),
            &session,
            &crate::paths::app_data_dir(),
            || {
                window
                    .dialog()
                    .file()
                    .set_parent(&window)
                    .set_title("Export recovered recording")
                    .set_file_name(format!("recovered-{session}.wav"))
                    .add_filter("WAV audio", &["wav"])
                    .blocking_save_file()
                    .map(|selected| {
                        selected.into_path().map_err(|_| {
                            "Choose a local destination for the recording.".to_string()
                        })
                    })
                    .transpose()
            },
        )
    })
    .await
    .map_err(|_| super::EXPORT_UNCONFIRMED.to_string())?
}

pub(crate) fn export_recovered_wav(
    directory: &Path,
    session: &SessionId,
    app_data: &Path,
    choose_destination: impl FnOnce() -> Result<Option<PathBuf>, String>,
) -> Result<Option<String>, String> {
    let verified = || {
        recording::read_recovered_partial_capture(directory, session)
            .map_err(|_| SOURCE_CHANGED.to_string())
    };
    let reviewed = verified()?;
    let Some(selected) = choose_destination()? else {
        return Ok(None);
    };
    let destination =
        super::export_destination(&selected, app_data, super::ExportKind::RecoveredRecording)?;
    if destination
        .path()
        .starts_with(directory.canonicalize().map_err(|_| SOURCE_CHANGED)?)
    {
        return Err("Choose a destination outside Yap’s recordings folder.".into());
    }
    if verified()? != reviewed {
        return Err(SOURCE_CHANGED.into());
    }
    let source = recording::open_regular_artifact(directory, &reviewed.audio_file)
        .map_err(|_| SOURCE_CHANGED.to_string())?;
    crate::atomic_text::write_new_with(&destination, |staging| {
        copy_verified_audio(source, staging, &reviewed)
    })
    .map_err(|error| match error.kind() {
        io::ErrorKind::AlreadyExists => {
            "That file already exists. Choose a new filename.".to_string()
        }
        io::ErrorKind::InvalidData => error.to_string(),
        _ => super::EXPORT_UNCONFIRMED.to_string(),
    })?;
    Ok(Some(destination.path().to_string_lossy().into_owned()))
}

fn copy_verified_audio(
    source: impl Read,
    staging: &mut impl Write,
    commit: &recording::PartialRecoveryCommit,
) -> io::Result<()> {
    let mut input = source.take(commit.audio_bytes.saturating_add(1));
    let mut hash = Sha256::new();
    let mut copied = 0;
    let mut buffer = [0; 64 * 1024];
    loop {
        let count = input.read(&mut buffer)?;
        if count == 0 {
            break;
        }
        staging.write_all(&buffer[..count])?;
        hash.update(&buffer[..count]);
        copied += count as u64;
    }
    let digest: String = hash
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    if copied != commit.audio_bytes || digest != commit.audio_sha256 {
        return Err(io::Error::new(io::ErrorKind::InvalidData, SOURCE_CHANGED));
    }
    Ok(())
}

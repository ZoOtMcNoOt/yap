use std::{
    io,
    path::{Path, PathBuf},
};

use crate::{
    audio::{recording::saved_wav_manifest, session::SessionId},
    media_protocol::{
        inspect_media_source, open_unchanged_media_source, verify_opened_media_source,
    },
    native_file_dialog::{choose_local_file, Action},
};

use super::{
    recovered_recording::{copy_verified_audio, wav_export_error},
    ExportKind,
};

const SOURCE_CHANGED: &str =
    "The saved recording could not be verified. Refresh Home and try again.";

#[tauri::command]
pub(crate) async fn export_saved_recording(
    window: tauri::WebviewWindow,
    session_id: String,
) -> Result<Option<String>, String> {
    crate::authorization::ensure_main(&window)?;
    let session = SessionId::new(session_id)?;
    let permit = super::export_permit()?;
    tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        export_saved_wav(
            &crate::live::recordings::recordings_dir(),
            &session,
            &crate::paths::app_data_dir(),
            || {
                choose_local_file(
                    &window,
                    Action::Save {
                        filename: &format!("live-{session}.wav"),
                    },
                    "Save a copy of the recording",
                    "WAV audio",
                    "wav",
                )
                .map_err(|_| "Choose a local destination for the recording.".to_owned())
            },
        )
    })
    .await
    .map_err(|_| super::EXPORT_UNCONFIRMED.to_owned())?
}

pub(crate) fn export_saved_wav(
    directory: &Path,
    session: &SessionId,
    app_data: &Path,
    choose_destination: impl FnOnce() -> Result<Option<PathBuf>, String>,
) -> Result<Option<String>, String> {
    let read_manifest =
        || saved_wav_manifest(directory, session).map_err(|_| SOURCE_CHANGED.to_owned());
    let reviewed = read_manifest()?;
    let path = directory.join(&reviewed.audio_file);
    let fingerprint = inspect_media_source(&path).map_err(|_| SOURCE_CHANGED.to_owned())?;
    let Some(selected) = choose_destination()? else {
        return Ok(None);
    };
    let destination = super::export_destination(&selected, app_data, ExportKind::SavedRecording)?;
    if destination
        .path()
        .starts_with(directory.canonicalize().map_err(|_| SOURCE_CHANGED)?)
    {
        return Err("Choose a destination outside Yap’s recordings folder.".into());
    }
    if read_manifest()? != reviewed {
        return Err(SOURCE_CHANGED.into());
    }
    let file =
        open_unchanged_media_source(&path, &fingerprint).map_err(|_| SOURCE_CHANGED.to_owned())?;
    crate::atomic_text::write_new_with(&destination, |staging| {
        copy_verified_audio(
            &file,
            staging,
            reviewed.audio_bytes,
            &reviewed.audio_sha256,
            SOURCE_CHANGED,
        )?;
        let still_current = verify_opened_media_source(&file, &fingerprint).is_ok()
            && inspect_media_source(&path).as_ref() == Ok(&fingerprint)
            && read_manifest().as_ref() == Ok(&reviewed);
        if !still_current {
            return Err(io::Error::new(io::ErrorKind::InvalidData, SOURCE_CHANGED));
        }
        Ok(())
    })
    .map_err(wav_export_error)?;
    Ok(Some(destination.path().to_string_lossy().into_owned()))
}

//! Export the original persisted speaker projection, retaining its source identity.

use std::{io::Write, path::Path};

use serde::{Deserialize, Serialize};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;

use super::TranscriptExportError;
use crate::jobs::commands::{PublishedSpeakerTranscript, RecordingJobs};

const SOURCE_UNAVAILABLE: &str =
    "The saved timed speaker transcript could not be verified. Refresh the speaker transcript and retry.";
const OUTPUT_TOO_LARGE: &str =
    "The timed speaker transcript exceeds the 2 MiB export limit. No file was saved.";
const MAX_EXPORT_BYTES: usize = 2 * 1024 * 1024;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum TimedExportFormat {
    #[default]
    Json,
    WebVtt,
}

impl TimedExportFormat {
    pub(super) fn extension(self) -> &'static str {
        match self {
            Self::Json => "json",
            Self::WebVtt => "vtt",
        }
    }
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(
    tag = "status",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub(crate) enum SpeakerTranscriptExport {
    Cancelled,
    Saved {
        path: String,
        format: TimedExportFormat,
        session_id: String,
        source_result_sha256: String,
    },
}

#[tauri::command]
pub(crate) async fn export_speaker_transcript(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    output_path: String,
    session_id: String,
    source_result_sha256: String,
    format: Option<TimedExportFormat>,
) -> Result<SpeakerTranscriptExport, TranscriptExportError> {
    super::super::ensure_main_window(&window)?;
    let permit = super::export_permit()?;
    tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        let jobs = app.state::<RecordingJobs>();
        let read_current = || load_source(&jobs, &output_path, &session_id, &source_result_sha256);
        let original = read_current().map_err(TranscriptExportError::source)?;
        // Refuse oversized output before asking the user for a destination.
        let format = format.unwrap_or_default();
        let content = serialize(&original, format)?;
        let (title, filename, filter) = match format {
            TimedExportFormat::Json => (
                "Export timed speaker transcript",
                "transcript-timed-speakers.json",
                "Timed speaker transcript JSON",
            ),
            TimedExportFormat::WebVtt => ("Export subtitles", "transcript.vtt", "WebVTT subtitles"),
        };
        let selected = app
            .dialog()
            .file()
            .set_parent(&window)
            .set_title(format!("{title} — choose a new file"))
            .set_file_name(filename)
            .add_filter(filter, &[format.extension()])
            .blocking_save_file();
        let Some(selected) = selected else {
            return Ok(SpeakerTranscriptExport::Cancelled);
        };
        let selected = selected.into_path().map_err(|_| {
            "Choose a local destination for the timed speaker transcript.".to_string()
        })?;
        export_selected(
            &original,
            format,
            &content,
            &selected,
            &crate::paths::app_data_dir(),
            read_current,
        )
    })
    .await
    .map_err(|_| super::EXPORT_UNCONFIRMED.to_string())?
}

pub(crate) fn load_source(
    jobs: &RecordingJobs,
    output_path: &str,
    session_id: &str,
    source_result_sha256: &str,
) -> Result<PublishedSpeakerTranscript, String> {
    if session_id.is_empty()
        || session_id.len() > 128
        || source_result_sha256.len() != 64
        || !source_result_sha256
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
    {
        return Err(SOURCE_UNAVAILABLE.into());
    }
    let source = jobs
        .published_speaker_transcript(session_id, output_path)
        .map_err(|_| SOURCE_UNAVAILABLE.to_string())?
        .ok_or_else(|| SOURCE_UNAVAILABLE.to_string())?;
    if source.session_id != session_id || source.source_result_sha256 != source_result_sha256 {
        return Err(SOURCE_UNAVAILABLE.into());
    }
    Ok(source)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ExportDocument<'a> {
    schema_version: u8,
    #[serde(flatten)]
    transcript: &'a PublishedSpeakerTranscript,
}

// JSON escaping can expand source text: cap serialized bytes without allocating
// an unbounded intermediate string or truncating the published projection.
struct BoundedOutput(Vec<u8>);
impl Write for BoundedOutput {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        if bytes.len() > MAX_EXPORT_BYTES.saturating_sub(self.0.len()) {
            return Err(std::io::Error::other(OUTPUT_TOO_LARGE));
        }
        self.0.extend_from_slice(bytes);
        Ok(bytes.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

pub(crate) fn serialize(
    source: &PublishedSpeakerTranscript,
    format: TimedExportFormat,
) -> Result<String, String> {
    let mut output = BoundedOutput(Vec::new());
    match format {
        TimedExportFormat::Json => {
            serde_json::to_writer_pretty(
                &mut output,
                &ExportDocument {
                    schema_version: 1,
                    transcript: source,
                },
            )
            .map_err(|_| OUTPUT_TOO_LARGE.to_string())?;
            output.write_all(b"\n")
        }
        TimedExportFormat::WebVtt => {
            if source.turns.is_empty() {
                return Err("This recording has no timed turns to export as subtitles.".into());
            }
            write_webvtt(source, &mut output)
        }
    }
    .map_err(|_| OUTPUT_TOO_LARGE.to_string())?;
    String::from_utf8(output.0).map_err(|_| SOURCE_UNAVAILABLE.to_string())
}

// load_source verifies ordered, positive-duration turns with canonical turn and
// speaker IDs. Transcript text is single-line and must remain literal cue text.
fn write_webvtt(
    source: &PublishedSpeakerTranscript,
    output: &mut BoundedOutput,
) -> std::io::Result<()> {
    writeln!(output, "WEBVTT")?;
    for turn in &source.turns {
        writeln!(output, "\n{}", turn.turn_id)?;
        writeln!(
            output,
            "{} --> {}",
            timestamp(turn.start_ms),
            timestamp(turn.end_ms)
        )?;
        if let Some(id) = &turn.speaker_id {
            write!(output, "<v {id}>")?;
        }
        for ch in turn.text.chars() {
            match ch {
                '&' => output.write_all(b"&amp;")?,
                '<' => output.write_all(b"&lt;")?,
                '>' => output.write_all(b"&gt;")?,
                _ => output.write_all(ch.encode_utf8(&mut [0; 4]).as_bytes())?,
            }
        }
        if turn.speaker_id.is_some() {
            output.write_all(b"</v>")?;
        }
        writeln!(output)?;
    }
    Ok(())
}

fn timestamp(ms: u64) -> String {
    format!(
        "{:02}:{:02}:{:02}.{:03}",
        ms / 3_600_000,
        ms / 60_000 % 60,
        ms / 1000 % 60,
        ms % 1000
    )
}

pub(crate) fn export_selected(
    original: &PublishedSpeakerTranscript,
    format: TimedExportFormat,
    content: &str,
    selected: &Path,
    app_data: &Path,
    read_current: impl FnOnce() -> Result<PublishedSpeakerTranscript, String>,
) -> Result<SpeakerTranscriptExport, TranscriptExportError> {
    if content.len() > MAX_EXPORT_BYTES {
        return Err(OUTPUT_TOO_LARGE.to_string().into());
    }
    let destination = super::export_destination(
        selected,
        app_data,
        super::ExportKind::SpeakerTranscript(format),
    )?;
    if &read_current().map_err(TranscriptExportError::source)? != original {
        return Err(TranscriptExportError::source("The timed speaker transcript changed while choosing a destination. Refresh the speaker transcript and retry.".into()));
    }
    crate::atomic_text::write_new(&destination, content).map_err(|error| {
        if error.kind() == std::io::ErrorKind::AlreadyExists {
            "That file already exists. Choose a new filename; existing files are preserved.".into()
        } else {
            super::EXPORT_UNCONFIRMED.to_string()
        }
    })?;
    Ok(SpeakerTranscriptExport::Saved {
        format,
        path: destination.path().to_string_lossy().into_owned(),
        session_id: original.session_id.clone(),
        source_result_sha256: original.source_result_sha256.clone(),
    })
}

#[cfg(test)]
mod tests;

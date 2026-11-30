import { invoke } from "@tauri-apps/api/core";

export type TimedExportFormat = "json" | "webvtt";

export type SpeakerTranscriptExportIdentity = {
  outputPath: string;
  sessionId: string;
  sourceResultSha256: string;
};

export async function exportSpeakerTranscript(
  identity: SpeakerTranscriptExportIdentity,
  format: TimedExportFormat,
) {
  const result = await invoke<
    | { status: "cancelled" }
    | {
        status: "saved";
        path: string;
        format: TimedExportFormat;
        sessionId: string;
        sourceResultSha256: string;
      }
  >("export_speaker_transcript", { ...identity, format });
  if (
    !result ||
    (result.status !== "cancelled" &&
      (result.status !== "saved" ||
        typeof result.path !== "string" ||
        !result.path.trim() ||
        result.format !== format ||
        result.sessionId !== identity.sessionId ||
        result.sourceResultSha256 !== identity.sourceResultSha256))
  ) {
    throw new Error(
      "The export receipt did not match the timed speaker transcript. Check the selected destination before trying again; the file may already have been saved.",
    );
  }
  return result;
}

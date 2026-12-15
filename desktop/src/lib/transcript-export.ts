import { invoke } from "@tauri-apps/api/core";

export const exportUnconfirmed =
  "Export could not be confirmed. Check the selected destination before trying again. The file may already have been saved.";

export async function exportTranscriptText(source: { path: string } | { requestId: number }) {
  const command = "path" in source ? "export_transcript" : "export_saved_dictation_preview";
  const result = await invoke<{ status: "cancelled" } | { status: "saved"; path: string }>(command, source);
  if (result?.status === "cancelled") return null;
  if (result?.status === "saved" && typeof result.path === "string" && result.path.trim()) return result.path;
  throw exportUnconfirmed;
}

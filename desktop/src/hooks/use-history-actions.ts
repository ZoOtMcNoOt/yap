import { useCallback, useRef } from "react";
import { toast } from "sonner";

import {
  recoverableLiveSessionActionIdentity,
  isRecoveredAudioRecording,
  savedSessionToTranscriptHistoryEntry,
  savedLiveSessionActionIdentity,
} from "@/native-history";
import type { TranscriptHistoryEntry } from "@/history-model";
import {
  deleteRecoverableLiveSession,
  deleteSavedLiveSession,
  exportRecoveredRecording,
  exportSavedRecording,
  recoverLiveSession,
  type SavedLiveSession,
} from "@/live";

export type HistoryActionPorts = {
  clearHistorySelectionIf: (outputPath: string) => void;
  forgetHistoryEntry: (entry: TranscriptHistoryEntry) => void;
  forgetTranscriptText: (outputPath: string) => void;
  replaceRecoveredHistoryEntry: (previousPath: string, recovered: TranscriptHistoryEntry) => void;
  rememberHiddenHistoryEntry: (entry: TranscriptHistoryEntry) => Promise<boolean>;
  selectHistoryEntry: (entry: TranscriptHistoryEntry) => void;
};

export type HistoryActionRuntime = {
  deleteRecoverableLiveSession: (sessionId: string, expectedArtifactPath: string) => Promise<void>;
  deleteSavedLiveSession: (
    sessionId: string,
    expectedOutputPath: string,
    expectedCaptureCommitPath: string,
  ) => Promise<void>;
  recoverLiveSession: (sessionId: string, expectedArtifactPath: string) => Promise<SavedLiveSession>;
  showError: (message: string) => void;
  showSuccess: (message: string) => void;
};

const nativeHistoryActionRuntime: HistoryActionRuntime = {
  deleteRecoverableLiveSession,
  deleteSavedLiveSession,
  recoverLiveSession,
  showError: (message) => toast.error(message),
  showSuccess: (message) => toast.success(message),
};

const staleHistoryIdentityMessage = "Recording identity is no longer current. Refresh history and try again.";

export async function runHideHistoryEntry(
  entry: TranscriptHistoryEntry,
  ports: HistoryActionPorts,
  runtime: HistoryActionRuntime = nativeHistoryActionRuntime,
  beforeRemoval?: () => void,
) {
  if (!await ports.rememberHiddenHistoryEntry(entry)) return;
  beforeRemoval?.();
  ports.forgetHistoryEntry(entry);
  ports.clearHistorySelectionIf(entry.outputPath);
  runtime.showSuccess("Hidden from history");
}

export async function runDeleteSavedHistoryEntry(
  entry: TranscriptHistoryEntry,
  ports: HistoryActionPorts,
  runtime: HistoryActionRuntime = nativeHistoryActionRuntime,
) {
  const identity = savedLiveSessionActionIdentity(entry);
  if (!identity) {
    runtime.showError(staleHistoryIdentityMessage);
    return;
  }
  try {
    await runtime.deleteSavedLiveSession(
      identity.sessionId,
      identity.expectedOutputPath,
      identity.expectedCaptureCommitPath,
    );
    ports.forgetHistoryEntry(entry);
    ports.clearHistorySelectionIf(entry.outputPath);
    ports.forgetTranscriptText(entry.outputPath);
    runtime.showSuccess("Deleted from device");
  } catch (error) {
    runtime.showError(String(error || "Delete failed"));
  }
}

export async function runRecoverHistoryEntry(
  entry: TranscriptHistoryEntry,
  ports: HistoryActionPorts,
  runtime: HistoryActionRuntime = nativeHistoryActionRuntime,
) {
  const identity = recoverableLiveSessionActionIdentity(entry);
  if (!identity) {
    runtime.showError(staleHistoryIdentityMessage);
    return;
  }
  try {
    const saved = await runtime.recoverLiveSession(identity.sessionId, identity.expectedArtifactPath);
    const recovered = savedSessionToTranscriptHistoryEntry(saved);
    ports.replaceRecoveredHistoryEntry(entry.outputPath, recovered);
    ports.clearHistorySelectionIf(entry.outputPath);
    if (!isRecoveredAudioRecording(recovered)) ports.selectHistoryEntry(recovered);
    runtime.showSuccess("Partial recording recovered");
  } catch (error) {
    runtime.showError(String(error || "Recovery failed"));
  }
}

export async function runDeleteRecoverableHistoryEntry(
  entry: TranscriptHistoryEntry,
  ports: HistoryActionPorts,
  runtime: HistoryActionRuntime = nativeHistoryActionRuntime,
) {
  const identity = recoverableLiveSessionActionIdentity(entry);
  if (!identity) {
    runtime.showError(staleHistoryIdentityMessage);
    return;
  }
  try {
    await runtime.deleteRecoverableLiveSession(identity.sessionId, identity.expectedArtifactPath);
    ports.forgetHistoryEntry(entry);
    ports.clearHistorySelectionIf(entry.outputPath);
    ports.forgetTranscriptText(entry.outputPath);
    runtime.showSuccess("Partial recording deleted");
  } catch (error) {
    runtime.showError(String(error || "Delete failed"));
  }
}

export async function saveRecordingCopy(entry: TranscriptHistoryEntry) {
  const authority = savedLiveSessionActionIdentity(entry);
  if (!authority) return;
  try {
    if (await exportSavedRecording(authority.sessionId)) toast.success("WAV copy saved");
  } catch (error) {
    toast.error(typeof error === "string" ? error : "Couldn’t save the WAV copy. Try again.");
  }
}

async function exportRecoveredWav(sessionId: string) {
  try {
    const path = await exportRecoveredRecording(sessionId);
    if (path) toast.success("Recovered WAV exported", { description: path });
  } catch (error) {
    toast.error(String(error || "Export failed"));
  }
}

export function useHistoryActions(ports: HistoryActionPorts) {
  const portsRef = useRef(ports);
  portsRef.current = ports;

  const hideHistoryEntry = useCallback(async (entry: TranscriptHistoryEntry, beforeRemoval: () => void) => {
    await runHideHistoryEntry(entry, portsRef.current, nativeHistoryActionRuntime, beforeRemoval);
  }, []);

  const deleteHistoryEntry = useCallback(async (entry: TranscriptHistoryEntry) => {
    await runDeleteSavedHistoryEntry(entry, portsRef.current);
  }, []);

  const recoverHistoryEntry = useCallback(async (entry: TranscriptHistoryEntry) => {
    await runRecoverHistoryEntry(entry, portsRef.current);
  }, []);

  const deleteRecoverableHistoryEntry = useCallback(async (entry: TranscriptHistoryEntry) => {
    await runDeleteRecoverableHistoryEntry(entry, portsRef.current);
  }, []);

  return {
    deleteHistoryEntry,
    deleteRecoverableHistoryEntry,
    exportRecoveredWav,
    hideHistoryEntry,
    recoverHistoryEntry,
  };
}

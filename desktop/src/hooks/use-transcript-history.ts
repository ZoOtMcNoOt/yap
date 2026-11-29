import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import {
  filterHiddenBrowserTranscriptHistory,
  hideTranscriptHistory,
  normalizeTranscriptHistory,
  transcriptPathIdentity,
  type TranscriptHistoryEntry,
} from "@/history-model";
import {
  hideNativeHistoryEntry,
  nativeHistoryIdentity,
} from "@/history-catalog";
import {
  readHiddenTranscriptHistory,
  readTranscriptHistory,
  readVisibleTranscriptHistory,
  writeHiddenTranscriptHistory,
  writeTranscriptHistory,
  type HistoryStorage,
} from "@/history-storage";
import {
  isNativeLiveTranscriptHistoryEntry,
  browserTranscriptHistoryEntries,
  reconcileNativeTranscriptHistoryEntries,
  removeTranscriptHistory,
} from "@/native-history";

type TranscriptHistoryStoreOptions = {
  getCurrentHistory: () => TranscriptHistoryEntry[];
  onWarning: (warning: string, error: unknown) => void;
  replaceHistory: (next: TranscriptHistoryEntry[]) => void;
  storage?: HistoryStorage;
};

export type NativeHistoryReconciliation = (
  entries: TranscriptHistoryEntry[],
  warning: string,
) => TranscriptHistoryEntry[] | undefined;

export function createTranscriptHistoryStore({
  getCurrentHistory,
  onWarning,
  replaceHistory,
  storage,
}: TranscriptHistoryStoreOptions) {
  let acceptedNativeGeneration = 0;
  const acceptedNativeGenerationByOutput = new Map<
    string,
    { generation: number; sessionId: string }
  >();

  const pruneAcceptedNativeGenerations = (history: TranscriptHistoryEntry[]) => {
    const retainedOutputIdentities = new Set(
      history
        .filter(isNativeLiveTranscriptHistoryEntry)
        .map((entry) => transcriptPathIdentity(entry.outputPath)),
    );
    for (const outputIdentity of acceptedNativeGenerationByOutput.keys()) {
      if (!retainedOutputIdentities.has(outputIdentity)) {
        acceptedNativeGenerationByOutput.delete(outputIdentity);
      }
    }
  };

  const replaceRecoveredHistoryEntry = (previousPath: string, recovered: TranscriptHistoryEntry) => {
    const previousIdentity = transcriptPathIdentity(previousPath);
    const recoveredIdentity = transcriptPathIdentity(recovered.outputPath);
    const visible = filterHiddenBrowserTranscriptHistory(getCurrentHistory(), readHiddenTranscriptHistory(storage));
    const retained = previousIdentity === recoveredIdentity ? visible : removeTranscriptHistory(visible, previousPath);
    const next = normalizeTranscriptHistory([recovered, ...retained]);
    if (recovered.sessionId && isNativeLiveTranscriptHistoryEntry(recovered)) {
      acceptedNativeGenerationByOutput.set(recoveredIdentity, {
        generation: ++acceptedNativeGeneration,
        sessionId: recovered.sessionId,
      });
    }
    pruneAcceptedNativeGenerations(next);
    replaceHistory(next);
  };

  const captureNativeHistoryReconciliation = (): NativeHistoryReconciliation => {
    const baselineGeneration = acceptedNativeGeneration;
    let applied = false;

    return (entries, warning) => {
      if (applied) return undefined;
      applied = true;

      const acceptedAfterBaseline = getCurrentHistory().filter((entry) => {
        const metadata = acceptedNativeGenerationByOutput.get(
          transcriptPathIdentity(entry.outputPath),
        );
        return metadata !== undefined
          && metadata.generation > baselineGeneration
          && metadata.sessionId === entry.sessionId;
      });
      const acceptedSessions = new Set(
        acceptedAfterBaseline.flatMap((entry) => entry.sessionId ?? []),
      );
      const mergedNativeEntries = [
        ...acceptedAfterBaseline,
        ...entries.filter((entry) => (
          !entry.sessionId || !acceptedSessions.has(entry.sessionId)
        )),
      ];
      const browserHistory = readTranscriptHistory(storage);
      const hiddenHistory = readHiddenTranscriptHistory(storage);
      const browserEntries = browserTranscriptHistoryEntries(browserHistory, mergedNativeEntries);
      if (browserEntries.length < browserHistory.length) {
        try {
          writeTranscriptHistory(browserEntries, storage);
        } catch (error) {
          onWarning(warning, error);
        }
      }
      const next = reconcileNativeTranscriptHistoryEntries(
        browserHistory,
        mergedNativeEntries,
        [],
      );

      const visibleHistory = filterHiddenBrowserTranscriptHistory(next, hiddenHistory);
      pruneAcceptedNativeGenerations(visibleHistory);
      replaceHistory(visibleHistory);
      return visibleHistory;
    };
  };

  return {
    captureNativeHistoryReconciliation,
    replaceRecoveredHistoryEntry,
  };
}

export function useTranscriptHistory() {
  const [history, setHistory] = useState<TranscriptHistoryEntry[]>(() => readVisibleTranscriptHistory());
  const historyRef = useRef(history);

  const replaceHistory = useCallback((next: TranscriptHistoryEntry[]) => {
    historyRef.current = next;
    setHistory(next);
  }, []);

  useEffect(() => {
    historyRef.current = history;
  }, [history]);

  const historyStoreRef = useRef<ReturnType<typeof createTranscriptHistoryStore> | null>(null);
  if (!historyStoreRef.current) {
    historyStoreRef.current = createTranscriptHistoryStore({
      getCurrentHistory: () => historyRef.current,
      onWarning: (warning, error) => {
        console.warn(warning, error);
        toast.warning(warning);
      },
      replaceHistory,
    });
  }
  const {
    captureNativeHistoryReconciliation,
    replaceRecoveredHistoryEntry,
  } = historyStoreRef.current;

  const rememberHiddenHistoryEntry = useCallback(async (entry: TranscriptHistoryEntry) => {
    try {
      if (nativeHistoryIdentity(entry)) {
        await hideNativeHistoryEntry(entry);
      } else {
        const next = hideTranscriptHistory(
          readHiddenTranscriptHistory(),
          entry.outputPath,
        );
        writeHiddenTranscriptHistory(next);
      }
    } catch (error) {
      console.warn("Hidden transcript history could not be saved.", error);
      toast.warning("Hidden transcript history could not be saved.");
      return false;
    }
    return true;
  }, []);

  const forgetHistoryEntry = useCallback((outputPath: string) => {
    const cached = readTranscriptHistory();
    const remaining = removeTranscriptHistory(cached, outputPath);
    if (remaining.length < cached.length) {
      try {
        writeTranscriptHistory(remaining);
      } catch (error) {
        console.warn("Transcript history removal could not be saved.", error);
        toast.warning("Transcript history removal could not be saved.");
      }
    }
    replaceHistory(removeTranscriptHistory(historyRef.current, outputPath));
  }, [replaceHistory]);

  return {
    captureNativeHistoryReconciliation,
    forgetHistoryEntry,
    history,
    replaceRecoveredHistoryEntry,
    rememberHiddenHistoryEntry,
  };
}

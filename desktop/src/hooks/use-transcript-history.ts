import { useCallback, useRef, useState } from "react";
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
  historyCatalogEntryKey,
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
  let pending: {
    removed: Set<string>;
    recovered: Map<string, TranscriptHistoryEntry>;
  } | undefined;

  const replaceRecoveredHistoryEntry = (previousPath: string, recovered: TranscriptHistoryEntry) => {
    const previousIdentity = transcriptPathIdentity(previousPath);
    const recoveredIdentity = transcriptPathIdentity(recovered.outputPath);
    const visible = filterHiddenBrowserTranscriptHistory(getCurrentHistory(), readHiddenTranscriptHistory(storage));
    const retained = previousIdentity === recoveredIdentity ? visible : removeTranscriptHistory(visible, previousPath);
    const next = normalizeTranscriptHistory([recovered, ...retained]);
    if (pending && recovered.sessionId && isNativeLiveTranscriptHistoryEntry(recovered)) {
      pending.recovered.set(recovered.sessionId, recovered);
      pending.removed.delete(historyCatalogEntryKey(recovered));
    }
    replaceHistory(next);
  };

  const captureNativeHistoryReconciliation = (): NativeHistoryReconciliation => {
    const changes = {
      removed: new Set<string>(),
      recovered: new Map<string, TranscriptHistoryEntry>(),
    };
    pending = changes;

    return (entries, warning) => {
      if (pending !== changes) return undefined;
      pending = undefined;

      const recovered = [...changes.recovered.values()];
      const mergedNativeEntries = [
        ...recovered,
        ...entries.filter((entry) => (
          entry.origin !== "live" || !entry.sessionId || !changes.recovered.has(entry.sessionId)
        )),
      ].filter((entry) => !changes.removed.has(historyCatalogEntryKey(entry)));
      const browserHistory = readTranscriptHistory(storage);
      const hiddenHistory = readHiddenTranscriptHistory(storage);
      const browserEntries = browserTranscriptHistoryEntries(browserHistory, [...entries, ...recovered]);
      if (browserEntries.length < browserHistory.length) {
        try {
          writeTranscriptHistory(browserEntries, storage);
        } catch (error) {
          onWarning(warning, error);
        }
      }
      const next = reconcileNativeTranscriptHistoryEntries(
        browserEntries,
        mergedNativeEntries,
        [],
      );

      const visibleHistory = filterHiddenBrowserTranscriptHistory(next, hiddenHistory);
      replaceHistory(visibleHistory);
      return visibleHistory;
    };
  };

  const forgetHistoryEntry = (entry: TranscriptHistoryEntry) => {
    const { outputPath } = entry;
    if (pending && nativeHistoryIdentity(entry)) pending.removed.add(historyCatalogEntryKey(entry));
    const cached = readTranscriptHistory(storage);
    const remaining = removeTranscriptHistory(cached, outputPath);
    if (remaining.length < cached.length) {
      try {
        writeTranscriptHistory(remaining, storage);
      } catch (error) {
        onWarning("Transcript history removal could not be saved.", error);
      }
    }
    replaceHistory(removeTranscriptHistory(getCurrentHistory(), outputPath));
  };

  return {
    captureNativeHistoryReconciliation,
    forgetHistoryEntry,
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
    forgetHistoryEntry,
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

  return {
    captureNativeHistoryReconciliation,
    forgetHistoryEntry,
    history,
    replaceRecoveredHistoryEntry,
    rememberHiddenHistoryEntry,
  };
}

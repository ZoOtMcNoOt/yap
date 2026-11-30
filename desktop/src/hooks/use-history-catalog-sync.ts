import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import {
  loadNativeHistoryCatalog,
  type NativeHistoryCatalog,
} from "@/history-catalog";
import {
  savedSessionToTranscriptHistoryEntry,
} from "@/native-history";
import type { TranscriptHistoryEntry } from "@/history-model";
import { listenLiveSessionSaved, type SavedLiveSession } from "@/live";
import { createRecordingJobsRefreshCoordinator } from "@/recording-jobs-refresh";
import type { NativeHistoryReconciliation } from "@/hooks/use-transcript-history";

const historySyncWarning = "Transcript history could not be synced.";
const historySubscriptionWarning = "Transcript history updates could not be monitored. Restart Yap if new transcripts do not appear.";

type HistoryCatalogEventSubscriptions = {
  listenLiveSaved: (
    handler: (session: SavedLiveSession) => void,
  ) => Promise<() => void>;
  listenRecordingJobsChanged: (handler: () => void) => Promise<() => void>;
};

const nativeHistoryCatalogEventSubscriptions: HistoryCatalogEventSubscriptions = {
  listenLiveSaved: listenLiveSessionSaved,
  listenRecordingJobsChanged: (handler) => listen("recording-jobs-changed", handler),
};

export function projectNativeHistoryCatalog(catalog: NativeHistoryCatalog) {
  return catalog.sessions.map(savedSessionToTranscriptHistoryEntry);
}

export function historyCatalogEntryKey(entry: TranscriptHistoryEntry) {
  return `${entry.origin ?? "browser"}\0${entry.sessionId ?? ""}\0${entry.outputPath}`;
}

export function selectSavedHistoryCatalogEntry(
  entries: TranscriptHistoryEntry[],
  knownKeys: ReadonlySet<string>,
  initialized: boolean,
  preferredKey?: string,
) {
  const preferred = preferredKey
    ? entries.find((entry) => historyCatalogEntryKey(entry) === preferredKey)
    : undefined;
  if (preferred) return preferred;
  if (!initialized) return undefined;
  return entries.find((entry) => !knownKeys.has(historyCatalogEntryKey(entry)));
}

export function acceptMaintenanceWarnings(
  warnings: string[],
  shownWarnings: Set<string>,
) {
  const firstUnshown = warnings.find((warning) => !shownWarnings.has(warning));
  warnings.forEach((warning) => shownWarnings.add(warning));
  return firstUnshown;
}

export async function subscribeHistoryCatalogEvents(
  onLiveSaved: (session: SavedLiveSession) => void,
  onRecordingJobsChanged: () => void,
  subscriptions: HistoryCatalogEventSubscriptions = nativeHistoryCatalogEventSubscriptions,
) {
  const settled = await Promise.allSettled([
    subscriptions.listenLiveSaved(onLiveSaved),
    subscriptions.listenRecordingJobsChanged(onRecordingJobsChanged),
  ]);
  const disposers = settled.flatMap((subscription) => (
    subscription.status === "fulfilled" ? [subscription.value] : []
  ));
  const failures = settled.flatMap((subscription) => (
    subscription.status === "rejected" ? [subscription.reason] : []
  ));
  return {
    dispose() {
      disposers.splice(0).forEach((dispose) => dispose());
    },
    failures,
  };
}

export async function prepareHistoryCatalogReconciliation(
  captureNativeHistoryReconciliation: () => NativeHistoryReconciliation,
  loadCatalog: () => Promise<NativeHistoryCatalog> = loadNativeHistoryCatalog,
) {
  const apply = captureNativeHistoryReconciliation();
  const catalog = await loadCatalog();
  return {
    apply,
    catalog,
    entries: projectNativeHistoryCatalog(catalog),
  };
}

type HistoryCatalogSyncPorts = {
  captureNativeHistoryReconciliation: () => NativeHistoryReconciliation;
  onSaved: (entry: TranscriptHistoryEntry) => void;
};

export function useHistoryCatalogSync({
  captureNativeHistoryReconciliation,
  onSaved,
}: HistoryCatalogSyncPorts) {
  const [catalogState, setCatalogState] = useState<"loading" | "ready" | "error">(
    () => isTauri() ? "loading" : "ready",
  );
  const retryRef = useRef<() => void>(() => undefined);
  const retryCatalog = useCallback(() => retryRef.current(), []);
  const portsRef = useRef({
    captureNativeHistoryReconciliation,
    onSaved,
  });
  portsRef.current = {
    captureNativeHistoryReconciliation,
    onSaved,
  };

  useEffect(() => {
    if (!isTauri()) return;

    let active = true;
    let initialized = false;
    let startupReady = false;
    let pendingSavedKey: string | undefined;
    let knownKeys = new Set<string>();
    const shownMaintenanceWarnings = new Set<string>();
    let disposeSubscriptions: (() => void) | undefined;

    const coordinator = createRecordingJobsRefreshCoordinator(
      () => prepareHistoryCatalogReconciliation(
        portsRef.current.captureNativeHistoryReconciliation,
      ),
      ({ apply, catalog, entries }) => {
        if (!active) return;
        setCatalogState("ready");
        const maintenanceWarning = acceptMaintenanceWarnings(
          catalog.maintenanceWarnings,
          shownMaintenanceWarnings,
        );
        if (maintenanceWarning) {
          toast.warning(maintenanceWarning);
        }
        const visibleEntries = apply(entries, "Older entries could not be removed from the History cache.");
        if (!visibleEntries) return;
        const saved = selectSavedHistoryCatalogEntry(
          visibleEntries,
          knownKeys,
          initialized,
          pendingSavedKey,
        );
        const catalogKeys = new Set(entries.map(historyCatalogEntryKey));
        if (
          pendingSavedKey
          && catalogKeys.has(pendingSavedKey)
          && !visibleEntries.some((entry) => historyCatalogEntryKey(entry) === pendingSavedKey)
        ) {
          pendingSavedKey = undefined;
        }
        knownKeys = new Set(
          [...entries, ...visibleEntries].map(historyCatalogEntryKey),
        );
        initialized = true;
        if (!saved) return;
        if (historyCatalogEntryKey(saved) === pendingSavedKey) {
          pendingSavedKey = undefined;
        }
        portsRef.current.onSaved(saved);
      },
    );

    const reportRefreshFailure = () => {
      if (active) {
        setCatalogState("error");
        toast.error(historySyncWarning);
      }
    };
    const requestRefresh = () => {
      if (!startupReady) return;
      void coordinator.refresh().catch(reportRefreshFailure);
    };
    const rememberLiveSave = (session: SavedLiveSession) => {
      const entry = savedSessionToTranscriptHistoryEntry({
        ...session,
        origin: "live",
      });
      pendingSavedKey = historyCatalogEntryKey(entry);
      requestRefresh();
    };

    void (async () => {
      const subscriptions = await subscribeHistoryCatalogEvents(
        rememberLiveSave,
        requestRefresh,
      );
      if (!active) {
        subscriptions.dispose();
        return;
      }
      disposeSubscriptions = subscriptions.dispose;
      if (subscriptions.failures.length) {
        toast.warning(historySubscriptionWarning);
      }
      startupReady = true;
      retryRef.current = () => {
        setCatalogState("loading");
        requestRefresh();
      };
      await coordinator.refresh();
    })().catch(reportRefreshFailure);

    return () => {
      active = false;
      retryRef.current = () => undefined;
      disposeSubscriptions?.();
    };
  }, []);
  return { catalogState, retryCatalog };
}

import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";

import { recordingQueueAction, type RecordingJobView, type RecordingQueueStatus } from "@/lib/recording-job";
import type { RecordingImportLanguageChoice } from "@/lib/recording-language";
import {
  cancelRecordingJob,
  confirmRecordingJobLanguage,
  pickRecordingImports,
  dismissRecordingJob,
  recordingJobsSnapshot,
  retryRecordingJob,
} from "@/recording-queue";
import {
  createRecordingJobsRefreshCoordinator,
  startRecordingJobsLifecycle,
} from "@/recording-jobs-refresh";

function removeRecording(item: RecordingJobView) {
  switch (recordingQueueAction(item.status)) {
    case "dismiss": return dismissRecordingJob(item.id);
    case "cancel": return cancelRecordingJob(item.id);
  }
}

export function useRecordingJobs(onClear: () => void) {
  const [queue, setQueue] = useState<RecordingJobView[]>([]);
  const [queueStatus, setQueueStatus] = useState<RecordingQueueStatus>("loading");
  const [attempt, restartQueue] = useReducer((value: number) => value + 1, 0);
  const [clearing, setClearing] = useState(false);
  const refreshCoordinatorRef = useRef<ReturnType<
    typeof createRecordingJobsRefreshCoordinator<RecordingJobView[]>
  > | undefined>(undefined);
  if (!refreshCoordinatorRef.current) {
    refreshCoordinatorRef.current = createRecordingJobsRefreshCoordinator(
      async () => {
        try {
          return await recordingJobsSnapshot();
        } catch (error) {
          setQueueStatus((status) => status === "listenError" ? status : "readError");
          throw error;
        }
      },
      (items) => {
        setQueue(items);
        setQueueStatus((status) => status === "listenError" ? status : "ready");
      },
    );
  }
  const refresh = refreshCoordinatorRef.current.refresh;
  const onClearRef = useRef(onClear);
  onClearRef.current = onClear;

  useEffect(() => {
    const lifecycle = startRecordingJobsLifecycle({
      subscribeFailed: () => setQueueStatus("listenError"),
      refresh,
      subscribe: (handler) => isTauri()
        ? listen("recording-jobs-changed", handler)
        : Promise.resolve(() => {}),
    });
    return lifecycle.dispose;
  }, [attempt, refresh]);

  function retryQueue() {
    setQueueStatus("loading");
    restartQueue();
  }

  const addRecordings = useCallback(async (choice: RecordingImportLanguageChoice) => {
    const created = await pickRecordingImports(choice);
    await refresh();
    return created[created.length - 1]?.id;
  }, [refresh]);

  const removeItem = useCallback(async (id: string) => {
    const item = queue.find((entry) => entry.id === id);
    if (!item) return;
    await removeRecording(item);
    await refresh();
  }, [queue, refresh]);

  const retryItem = useCallback(async (id: string) => {
    await retryRecordingJob(id);
    await refresh();
  }, [refresh]);

  const confirmLanguage = useCallback(async (
    id: string,
    languageBcp47: string,
    catalogRevision: string,
  ) => {
    await confirmRecordingJobLanguage(id, languageBcp47, catalogRevision);
    await refresh();
  }, [refresh]);

  const clearQueue = useCallback(async (reviewed: RecordingJobView[]) => {
    setClearing(true);
    try {
      const failedIds = new Set<string>();
      for (const item of reviewed) {
        try {
          await removeRecording(item);
        } catch {
          failedIds.add(item.id);
        }
      }
      const latest = await refresh();
      const remaining = latest.filter((item) => failedIds.has(item.id) && recordingQueueAction(item.status)).length;
      if (remaining > 0) {
        const count = remaining === 1 ? "1 recording still needs" : `${remaining} recordings still need`;
        throw new Error(`${count} attention. Review the queue and try again.`);
      }
      onClearRef.current();
    } finally {
      setClearing(false);
    }
  }, [refresh]);

  return {
    addRecordings,
    clearQueue,
    clearing,
    confirmLanguage,
    queue,
    queueStatus,
    retryQueue,
    refresh,
    removeItem,
    retryItem,
  };
}

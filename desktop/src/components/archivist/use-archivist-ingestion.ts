import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  archivistIngestionIsActive,
  archivistIngestionStatus,
  cancelArchivistIngestion,
  startArchivistIngestion,
  type ArchivistIngestionJobView,
} from "@/archivist";

const pollIntervalMs = 1_000;

function pause(milliseconds: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, milliseconds));
}

export function archivistStatusLine({
  available,
  starting,
  view,
}: {
  available: boolean;
  starting: boolean;
  view?: ArchivistIngestionJobView;
}) {
  if (starting) return "Submitting this reviewed transcript for knowledge staging…";
  if (!available && !view) {
    return "Connect to the transcript's organization server with Archivist enabled.";
  }
  switch (view?.status) {
    case "queued":
      return "Waiting for the shared knowledge staging route…";
    case "running":
      return "Reviewing and staging a new knowledge generation…";
    case "cancellation-requested":
      return "Waiting for knowledge staging cancellation…";
    case "staged":
      return "Staged for review. The knowledge generation was not activated.";
    case "cancelled":
      return "Knowledge staging cancelled.";
    case "failed":
      return "This transcript could not be staged for knowledge.";
    default:
      return "Stage this reviewed server transcript without activating it.";
  }
}

export function useArchivistIngestion({
  available,
  authorityRevision,
  recordingId,
}: {
  available: boolean;
  authorityRevision: string;
  recordingId?: string;
}) {
  const source = useMemo(() => ({ available, authorityRevision, recordingId }), [available, authorityRevision, recordingId]);
  const [job, setJob] = useState<{
    source: typeof source;
    view?: ArchivistIngestionJobView;
    error?: string;
  }>();
  const [starting, setStarting] = useState(false);
  const activeRequest = useRef<string | undefined>(undefined);
  const epoch = useRef(0);
  const startPending = useRef(false);
  const current = job?.source === source ? job : undefined;
  const view = current?.view;
  const error = current?.error;
  const requestId = view && archivistIngestionIsActive(view.status) ? view.requestId : undefined;

  useEffect(() => () => {
    epoch.current += 1;
    const owned = activeRequest.current;
    activeRequest.current = undefined;
    if (owned) void cancelArchivistIngestion(owned).catch(() => undefined);
  }, [source]);

  useEffect(() => {
    if (!requestId || error) return;
    let watching = true;
    const ownsRequest = () => watching && activeRequest.current === requestId;
    const poll = async () => {
      while (ownsRequest()) {
        await pause(pollIntervalMs);
        if (!ownsRequest()) return;
        try {
          const next = await archivistIngestionStatus(requestId);
          if (!ownsRequest()) return;
          setJob({
            source,
            view: next,
            error: next.status === "failed" ? "The organization server could not stage this transcript." : undefined,
          });
          if (!archivistIngestionIsActive(next.status)) {
            activeRequest.current = undefined;
            return;
          }
        } catch (cause) {
          if (ownsRequest()) {
            const message = cause instanceof Error ? cause.message : String(cause);
            setJob(job => job?.source === source && job.view?.requestId === requestId
              ? { ...job, error: message || "Could not read the staging status." }
              : job);
          }
          return;
        }
      }
    };
    void poll();
    return () => { watching = false; };
  }, [error, requestId, source]);

  const stage = useCallback(async () => {
    if (!source.available || !source.recordingId || startPending.current || activeRequest.current) return;
    startPending.current = true;
    const submitted = epoch.current;
    setStarting(true);
    setJob({ source });
    try {
      const next = await startArchivistIngestion(source.recordingId);
      if (epoch.current !== submitted) {
        if (archivistIngestionIsActive(next.status))
          void cancelArchivistIngestion(next.requestId).catch(() => undefined);
        return;
      }
      if (archivistIngestionIsActive(next.status)) activeRequest.current = next.requestId;
      setJob({ source, view: next });
    } catch (cause) {
      if (epoch.current === submitted) {
        setJob({ source, error: cause instanceof Error ? cause.message : String(cause) });
      }
    } finally {
      startPending.current = false;
      setStarting(false);
    }
  }, [source]);

  const staged = view?.status === "staged";
  const submitting = Boolean(current && starting);
  return {
    active: submitting || Boolean(requestId),
    canStage: Boolean(available && recordingId && !starting && !requestId && !staged),
    error,
    stage,
    retryStatus: requestId && error ? () => setJob({ source, view }) : undefined,
    staged,
    statusLine: archivistStatusLine({ available, starting: submitting, view }),
  };
}

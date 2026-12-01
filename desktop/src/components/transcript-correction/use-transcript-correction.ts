import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import {
  isRecordingFinished,
  type RecordingJobView,
} from "@/lib/recording-job";
import {
  cancelTranscriptCorrection,
  publishTranscriptCorrection,
  startTranscriptCorrection,
  transcriptCorrectionIsActive,
  transcriptCorrectionStatus,
  type PublishedTranscriptCorrection,
  type TranscriptCorrectionJobView,
} from "@/transcript-correction";

const pollIntervalMs = 1_000;

function pause(milliseconds: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, milliseconds));
}

function correctionStatusLine({
  available,
  ready,
  view,
}: {
  available: boolean;
  ready: boolean;
  view?: TranscriptCorrectionJobView;
}) {
  if (!ready) return "Select a finished transcript to correct.";
  if (!available && !view) {
    return "You can review saved revisions offline. New suggestions need a connected organization server with correction enabled.";
  }
  switch (view?.status) {
    case "queued":
      return "Waiting for the shared warm correction route…";
    case "running":
      return "Applying source-bound corrections…";
    case "cancellation-requested":
      return "Waiting for cancellation acknowledgement…";
    case "cancelled":
      return "Correction cancelled. Raw transcript unchanged.";
    case "failed":
      return "Correction failed. Raw transcript unchanged.";
    case "complete":
      return view.applied
        ? "Correction ready. Review the changes before saving."
        : "No safe correction was accepted. Raw transcript unchanged.";
    default:
      return "Ready for a source-bound correction.";
  }
}

export function useTranscriptCorrection({
  available,
  item,
}: {
  available: boolean;
  item?: RecordingJobView;
}) {
  const outputPath = item?.outputPath ?? "";
  const ready = Boolean(outputPath && isRecordingFinished(item?.status));
  const contextRef = useRef(outputPath);
  const [ownerPath, setOwnerPath] = useState(outputPath);
  const sourceOwned = ownerPath === outputPath;
  const epochRef = useRef(0);
  const activeRequestRef = useRef<string | undefined>(undefined);
  const startPendingRef = useRef(false);
  const cancelPendingRef = useRef(false);
  const publishPendingRef = useRef(false);
  const [view, setView] = useState<TranscriptCorrectionJobView>();
  const [published, setPublished] = useState<PublishedTranscriptCorrection>();
  const [starting, setStarting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [error, setError] = useState("");
  const [statusError, setStatusError] = useState("");
  const currentView = sourceOwned ? view : undefined;
  const requestId = currentView && transcriptCorrectionIsActive(currentView.status)
    ? currentView.requestId
    : undefined;

  const abandonActiveRequest = useCallback(() => {
    const requestId = activeRequestRef.current;
    activeRequestRef.current = undefined;
    if (!requestId || cancelPendingRef.current) return;
    void cancelTranscriptCorrection(requestId).catch(() => undefined);
  }, []);

  useEffect(() => {
    contextRef.current = outputPath;
    setOwnerPath(outputPath);
    epochRef.current += 1;
    abandonActiveRequest();
    setView(undefined);
    setPublished(undefined);
    setStatusError("");
    setError("");
    return () => {
      epochRef.current += 1;
      abandonActiveRequest();
    };
  }, [abandonActiveRequest, outputPath]);

  useEffect(() => {
    if (!requestId || statusError) return;
    let watching = true;
    const current = () => watching && activeRequestRef.current === requestId;

    const poll = async () => {
      while (current()) {
        await pause(pollIntervalMs);
        if (!current()) return;
        try {
          const next = await transcriptCorrectionStatus(requestId);
          if (!current()) return;
          setView(next);
          if (!transcriptCorrectionIsActive(next.status)) {
            activeRequestRef.current = undefined;
            if (next.status === "failed")
              setError("The server could not safely correct this transcript.");
            return;
          }
        } catch (cause) {
          if (current()) {
            const message = cause instanceof Error ? cause.message : String(cause);
            setStatusError(message || "Could not read the correction status.");
          }
          return;
        }
      }
    };
    void poll();
    return () => { watching = false; };
  }, [requestId, statusError]);

  const run = useCallback(async () => {
    if (
      !available ||
      !ready ||
      !sourceOwned ||
      cancelPendingRef.current ||
      publishPendingRef.current ||
      !outputPath ||
      starting ||
      startPendingRef.current ||
      activeRequestRef.current
    )
      return;
    startPendingRef.current = true;
    const epoch = ++epochRef.current;
    const requestedPath = outputPath;
    setStarting(true);
    setView(undefined);
    setPublished(undefined);
    setError("");
    try {
      const next = await startTranscriptCorrection(requestedPath);
      if (epochRef.current !== epoch || contextRef.current !== requestedPath) {
        if (transcriptCorrectionIsActive(next.status)) {
          void cancelTranscriptCorrection(next.requestId).catch(
            () => undefined,
          );
        }
        return;
      }
      setView(next);
      if (transcriptCorrectionIsActive(next.status)) {
        activeRequestRef.current = next.requestId;
      }
    } catch (cause) {
      if (epochRef.current === epoch && contextRef.current === requestedPath) {
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    } finally {
      startPendingRef.current = false;
      setStarting(false);
    }
  }, [available, outputPath, ready, sourceOwned, starting]);

  const cancel = useCallback(async () => {
    const requestId = activeRequestRef.current;
    if (!requestId || cancelPendingRef.current) return;
    const epoch = epochRef.current;
    const requestedPath = contextRef.current;
    const current = () => epochRef.current === epoch &&
      contextRef.current === requestedPath && activeRequestRef.current === requestId;
    cancelPendingRef.current = true;
    setCancelling(true);
    try {
      const next = await cancelTranscriptCorrection(requestId);
      if (!current()) return;
      setError("");
      setStatusError("");
      setView(next);
      if (!transcriptCorrectionIsActive(next.status))
        activeRequestRef.current = undefined;
    } catch (cause) {
      if (current()) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      cancelPendingRef.current = false;
      setCancelling(false);
    }
  }, []);

  const publish = useCallback(async () => {
    if (
      !view ||
      !sourceOwned ||
      view.status !== "complete" ||
      !view.applied ||
      published ||
      publishing ||
      publishPendingRef.current
    )
      return;
    const epoch = epochRef.current;
    const requestedPath = contextRef.current;
    publishPendingRef.current = true;
    setPublishing(true);
    setError("");
    try {
      const revision = await publishTranscriptCorrection(view.requestId);
      if (epochRef.current !== epoch || contextRef.current !== requestedPath)
        return;
      setPublished(revision);
      toast.success(`Correction revision ${revision.revision} saved`);
    } catch (cause) {
      if (epochRef.current !== epoch || contextRef.current !== requestedPath)
        return;
      const message = cause instanceof Error ? cause.message : String(cause);
      setError(message);
      toast.error(message);
    } finally {
      publishPendingRef.current = false;
      setPublishing(false);
    }
  }, [published, publishing, sourceOwned, view]);

  const copy = useCallback(async () => {
    if (!sourceOwned || !view?.correctedText || view.status !== "complete")
      return;
    try {
      await navigator.clipboard.writeText(view.correctedText);
      toast.success("Corrected transcript copied");
    } catch {
      toast.error("Copy failed");
    }
  }, [sourceOwned, view]);

  const statusLine = useMemo(
    () => correctionStatusLine({ available, ready, view: currentView }),
    [available, ready, currentView],
  );
  const active =
    starting ||
    cancelling ||
    (currentView ? transcriptCorrectionIsActive(currentView.status) : false);

  return {
    active,
    canRun: available && ready && sourceOwned && !active && !publishing,
    cancel,
    copy,
    correctedText:
      currentView?.status === "complete"
        ? (currentView.correctedText ?? undefined)
        : undefined,
    error: sourceOwned ? error || statusError : "",
    retryStatus: requestId && statusError && !cancelling ? () => {
      setError("");
      setStatusError("");
    } : undefined,
    publish,
    published: sourceOwned ? published : undefined,
    publishing,
    ready,
    run,
    statusLine: requestId && statusError ? "Correction status is unavailable." : statusLine,
    view: currentView,
  };
}

import { useCallback, useEffect, useState } from "react";

import type { OriginalWordSource } from "@/components/playback/use-original-word-seek";
import { historyCatalogEntryKey } from "@/history-catalog";
import type { TranscriptHistoryEntry } from "@/history-model";
import { useRegisteredPlayback } from "@/hooks/use-registered-playback";
import { isRecordingFinished, type RecordingJobView } from "@/lib/recording-job";
import {
  projectHistoryPlaybackAdmission,
  type HistoryPlaybackAdmissions,
} from "@/lib/history-playback";
import { historyEntryToRecordingJob } from "@/lib/history-utils";

function withHistoryPlaybackAdmission(
  item: RecordingJobView | undefined,
  entry: TranscriptHistoryEntry | undefined,
  admissions: HistoryPlaybackAdmissions,
) {
  if (!item || !entry || item.outputPath !== entry.outputPath) return item;
  const admission = projectHistoryPlaybackAdmission(entry, admissions);
  return admission ? { ...item, playbackPath: admission.playbackPath } : item;
}

export function useRecordingSelection({
  captureTitles,
  history,
  queue,
  reviewWorkspace,
  authorityRevision,
}: {
  history: TranscriptHistoryEntry[];
  queue: RecordingJobView[];
  reviewWorkspace?: "home" | "correct";
  captureTitles: ReadonlyMap<string, string>;
  authorityRevision: string;
}) {
  const [selectedId, setSelectedId] = useState<string>();
  const [selectedHistoryOutput, setSelectedHistoryOutput] = useState<string>();
  const [historyReview, setHistoryReview] = useState<
    { key: string; authorityRevision: string } & (
      { workspace: "home"; searchQuery?: string } | { workspace: "correct"; opener: HTMLButtonElement; focus?: "playback" | OriginalWordSource }
    )
  >();

  const historyJob = useCallback(
    (entry: TranscriptHistoryEntry) => {
      const item = historyEntryToRecordingJob(entry);
      return { ...item, name: captureTitles.get(entry.outputPath) ?? item.name };
    },
    [captureTitles],
  );
  const selectedHistoryEntry = history.find((entry) => entry.outputPath === selectedHistoryOutput);
  const selectedHistoryItemWithoutPlayback = selectedHistoryEntry
    ? historyJob(selectedHistoryEntry)
    : undefined;
  const selectedItem = queue.find((item) => item.id === selectedId)
    ?? selectedHistoryItemWithoutPlayback
    ?? [...queue].reverse().find((item) => isRecordingFinished(item.status))
    ?? (history[0] ? historyJob(history[0]) : undefined)
    ?? queue[0];
  const displayedHistoryEntry = selectedItem?.outputPath
    ? history.find((entry) => entry.outputPath === selectedItem.outputPath)
    : undefined;
  const reviewEntry = historyReview?.workspace === "correct" ? displayedHistoryEntry : selectedHistoryEntry;
  const sourceChanged = historyReview && (
    !reviewEntry || historyReview.key !== historyCatalogEntryKey(reviewEntry) || historyReview.authorityRevision !== authorityRevision
  );
  const historyReviewOpen = Boolean(historyReview && reviewEntry && !sourceChanged && historyReview.workspace === reviewWorkspace);
  const wordSource = historyReview?.workspace === "correct" && typeof historyReview.focus === "object"
    ? historyReview.focus : undefined;
  const { historyPlaybackAdmissions, playbackUnavailable } = useRegisteredPlayback(
    queue, history, historyReviewOpen && !wordSource ? reviewEntry : undefined,
  );
  const reviewItem = reviewEntry
    ? withHistoryPlaybackAdmission(historyJob(reviewEntry), reviewEntry, historyPlaybackAdmissions)
    : undefined;

  useEffect(() => {
    if (sourceChanged) setHistoryReview(undefined);
  }, [sourceChanged]);

  useEffect(() => {
    if (selectedHistoryOutput) return;

    if (!queue.length) {
      setSelectedId(undefined);
      return;
    }

    if (!selectedId || !queue.some((item) => item.id === selectedId)) {
      setSelectedId(queue[queue.length - 1].id);
    }
  }, [queue, selectedId, selectedHistoryOutput]);

  useEffect(() => {
    if (selectedHistoryOutput && !history.some((entry) => entry.outputPath === selectedHistoryOutput)) {
      setSelectedHistoryOutput(undefined);
      setHistoryReview(undefined);
    }
  }, [history, selectedHistoryOutput]);

  const closeHistoryReview = useCallback(() => {
    setHistoryReview(undefined);
  }, []);

  const clearHistorySelectionIf = useCallback((outputPath: string) => {
    if (selectedHistoryOutput === outputPath) {
      setSelectedHistoryOutput(undefined);
      setHistoryReview(undefined);
    }
  }, [selectedHistoryOutput]);

  const selectQueueItem = useCallback((id: string) => {
    setSelectedHistoryOutput(undefined);
    setHistoryReview(undefined);
    setSelectedId(id);
  }, []);

  const selectQueueItemOnly = useCallback((id: string) => {
    setSelectedId(id);
  }, []);

  const selectHistoryEntry = useCallback((entry: TranscriptHistoryEntry, searchQuery?: string) => {
    setSelectedId(undefined);
    setSelectedHistoryOutput(entry.outputPath);
    setHistoryReview({ workspace: "home", key: historyCatalogEntryKey(entry), authorityRevision, searchQuery });
  }, [authorityRevision]);

  function readOriginalFromCorrection(opener: HTMLButtonElement, focus?: "playback" | OriginalWordSource) {
    if (displayedHistoryEntry) {
      setHistoryReview({ workspace: "correct", opener, focus, key: historyCatalogEntryKey(displayedHistoryEntry), authorityRevision });
    }
  }

  return {
    clearHistorySelectionIf,
    closeHistoryReview,
    displayedHistoryEntry,
    historyJob,
    historyReviewOpen,
    reviewSearchQuery: historyReview?.workspace === "home" ? historyReview.searchQuery : undefined,
    readOriginalFromCorrection,
    originalPlaybackRequest: historyReviewOpen && historyReview?.workspace === "correct" && historyReview.focus
      ? wordSource ?? (playbackUnavailable ? "unavailable" as const : "requested" as const)
      : undefined,
    originalReaderOpener: historyReview?.workspace === "correct" ? historyReview.opener : undefined,
    reviewItem,
    reviewEntry,
    selectHistoryEntry,
    selectQueueItem,
    selectQueueItemOnly,
    selectedHistoryOutput,
    selectedId,
    selectedItem: selectedItem === selectedHistoryItemWithoutPlayback
      ? withHistoryPlaybackAdmission(selectedItem, selectedHistoryEntry, historyPlaybackAdmissions)
      : selectedItem,
  };
}

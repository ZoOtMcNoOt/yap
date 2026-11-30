import { invoke } from "@tauri-apps/api/core";
import { useEffect, useMemo, useState } from "react";

import { normalizeHistorySearchText } from "@/components/history/history-search";
import { createHistoryReadScheduler, historyPreviewSearchBatchSize } from "@/lib/history-preview-loader";

export function useFullTranscriptSearch(paths: string[], query: string, retry: number) {
  const [scheduler] = useState(() => createHistoryReadScheduler<boolean>(2));
  const request = useMemo(() => ({ paths, query, retry }), [paths, query, retry]);
  const [result, setResult] = useState<{
    request: typeof request;
    complete: boolean;
    matches: Set<string>;
    unavailable: Set<string>;
  }>();

  useEffect(() => {
    if (!request.paths.length) return;
    const controller = new AbortController();
    const { signal } = controller;
    // Let typing settle before opening saved files. Only match flags survive each read.
    const timer = setTimeout(async () => {
      const matches = new Set<string>();
      const unavailable = new Set<string>();
      for (let start = 0; start < request.paths.length; start += historyPreviewSearchBatchSize) {
        const batch = request.paths.slice(start, start + historyPreviewSearchBatchSize);
        const outcomes = await Promise.all(batch.map((path) =>
          scheduler.read(async () => {
            const text = await invoke<string>("read_text_file", { path });
            return !signal.aborted && normalizeHistorySearchText(text).includes(request.query);
          }, signal),
        ));
        if (signal.aborted) return;
        outcomes.forEach((outcome, index) => {
          if (outcome.status === "failed") unavailable.add(batch[index]);
          if (outcome.status === "loaded" && outcome.value) matches.add(batch[index]);
        });
        setResult({
          request,
          complete: start + batch.length === request.paths.length,
          matches: new Set(matches),
          unavailable: new Set(unavailable),
        });
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [request, scheduler]);

  const current = result?.request === request ? result : undefined;
  return {
    matches: current?.matches,
    unavailable: current?.unavailable,
    pending: paths.length > 0 && !current?.complete,
  };
}

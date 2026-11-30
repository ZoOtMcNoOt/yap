import { invoke } from "@tauri-apps/api/core";
import { useEffect, useMemo, useState } from "react";

import { historySearchPassage } from "@/components/history/history-search";
import { createHistoryReadScheduler, historyPreviewSearchBatchSize } from "@/lib/history-preview-loader";

type FullSearchCache = {
  query: string;
  checked: Map<string, string | null>;
  retry: number;
  failed: Set<string>;
};

export function useFullTranscriptSearch({ paths, catalog, query, retry, previewsPending }: {
  paths: string[];
  catalog: ReadonlySet<string>;
  query: string;
  retry: number;
  previewsPending: boolean;
}) {
  const [scheduler] = useState(() => createHistoryReadScheduler<string | null>(2));
  const [settledQuery, setSettledQuery] = useState("");
  const [cache, setCache] = useState<FullSearchCache>(() => ({
    query: "", checked: new Map(), retry, failed: new Set(),
  }));

  useEffect(() => {
    const timer = setTimeout(() => setSettledQuery(query), 250);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    setCache((current) => {
      const sameQuery = current.query === query;
      if (sameQuery && [...current.checked.keys(), ...current.failed].every((path) => catalog.has(path))) return current;
      return {
        ...current,
        query,
        checked: sameQuery ? new Map([...current.checked].filter(([path]) => catalog.has(path))) : new Map(),
        failed: new Set([...current.failed].filter((path) => catalog.has(path))),
      };
    });
  }, [catalog, query]);

  const { batchKey, matches, unavailable } = useMemo(() => {
    const pending: string[] = [];
    const matches = new Map<string, string>();
    const unavailable = new Set<string>();
    for (const path of paths) {
      if (cache.retry === retry && cache.failed.has(path)) {
        unavailable.add(path);
      } else if (cache.query === query && cache.checked.has(path)) {
        const passage = cache.checked.get(path);
        if (passage) matches.set(path, passage);
      } else if (pending.length < historyPreviewSearchBatchSize) {
        pending.push(path);
      }
    }
    // Upload progress refreshes the catalog. Identical paths must keep their in-flight reads.
    return { batchKey: pending.length ? JSON.stringify(pending) : "", matches, unavailable };
  }, [paths, query, retry, cache]);

  useEffect(() => {
    if (!batchKey || previewsPending || query !== settledQuery) return;
    const controller = new AbortController();
    const { signal } = controller;
    const batch: string[] = JSON.parse(batchKey);
    void Promise.all(batch.map((path) =>
      scheduler.read(async () => {
        const text = await invoke<string>("read_text_file", { path });
        return signal.aborted ? null : historySearchPassage(text, query);
      }, signal),
    )).then((outcomes) => {
      if (signal.aborted) return;
      setCache((current) => {
        const checked = new Map(current.query === query ? current.checked : []);
        const failed = new Set(current.retry === retry ? current.failed : []);
        outcomes.forEach((outcome, index) => {
          if (outcome.status === "failed") failed.add(batch[index]);
          if (outcome.status === "loaded") checked.set(batch[index], outcome.value);
        });
        return { query, retry, checked, failed };
      });
    });
    return () => controller.abort();
  }, [batchKey, previewsPending, query, retry, scheduler, settledQuery]);

  return { matches, unavailable, pending: Boolean(batchKey) };
}

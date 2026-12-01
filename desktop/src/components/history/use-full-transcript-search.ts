import { invoke } from "@tauri-apps/api/core";
import { useEffect, useEffectEvent, useMemo, useState } from "react";

import { historySearchPassage } from "@/components/history/history-search";
import { createPreviewSearchLoader } from "@/lib/history-preview-loader";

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
  const [loader] = useState(() => createPreviewSearchLoader(2));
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

  const { pendingPaths, matches, unavailable } = useMemo(() => {
    const pendingPaths: string[] = [];
    const matches = new Map<string, string>();
    const unavailable = new Set<string>();
    for (const path of paths) {
      if (cache.retry === retry && cache.failed.has(path)) {
        unavailable.add(path);
      } else if (cache.query === query && cache.checked.has(path)) {
        const passage = cache.checked.get(path);
        if (passage) matches.set(path, passage);
      } else {
        pendingPaths.push(path);
      }
    }
    return { pendingPaths, matches, unavailable };
  }, [paths, query, retry, cache]);

  // A completed read or an identical catalog refresh must not restart the other reads.
  const pathsKey = useMemo(() => JSON.stringify(paths), [paths]);
  const pendingEntries = useEffectEvent(() => pendingPaths.map((outputPath) => ({ outputPath })));
  useEffect(() => {
    if (previewsPending || query !== settledQuery) return;
    const entries = pendingEntries();
    if (!entries.length) return;
    const controller = new AbortController();
    const { signal } = controller;
    void loader.load({
      entries,
      signal,
      loadText: async ({ outputPath }) => {
        const text = await invoke<string>("read_text_file", { path: outputPath });
        return signal.aborted ? "" : historySearchPassage(text, query) ?? "";
      },
      onBatch: ({ loaded, failedOutputPaths }) => {
        setCache((current) => {
          if (signal.aborted) return current;
          const checked = new Map(current.query === query ? current.checked : []);
          const failed = new Set(current.retry === retry ? current.failed : []);
          for (const { outputPath, text } of loaded) checked.set(outputPath, text || null);
          for (const path of failedOutputPaths) failed.add(path);
          return { query, retry, checked, failed };
        });
      },
    });
    return () => controller.abort();
  }, [loader, pathsKey, previewsPending, query, retry, settledQuery]);

  return { matches, unavailable, pending: pendingPaths.length > 0 };
}

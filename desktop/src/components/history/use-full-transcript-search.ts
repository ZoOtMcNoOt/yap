import { invoke } from "@tauri-apps/api/core";
import { useEffect, useMemo, useRef, useState } from "react";

import { historySearchPassage, type HistorySearchPassage } from "@/components/history/history-search";
import { createPreviewSearchLoader } from "@/lib/history-preview-loader";

type FullSearchCache = {
  query: string;
  checked: Map<string, HistorySearchPassage | null>;
  retry: number;
  failed: Set<string>;
};

export function useFullTranscriptSearch({ paths, catalog, query, retry }: {
  paths: string[];
  catalog: ReadonlySet<string>;
  query: string;
  retry: number;
}) {
  const [loader] = useState(() => createPreviewSearchLoader<HistorySearchPassage | null>(2));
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
    const matches = new Map<string, HistorySearchPassage>();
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

  const search = useRef<{
    controller: AbortController;
    requested: Map<string, symbol>;
  } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    search.current = { controller, requested: new Map() };
    return () => controller.abort();
  }, [query, retry]);

  useEffect(() => {
    if (!search.current || query !== settledQuery) return;
    const { controller: { signal }, requested } = search.current;
    const eligible = new Set(paths);
    for (const path of requested.keys()) {
      if (!eligible.has(path)) requested.delete(path);
    }

    const entries = pendingPaths.filter((path) => !requested.has(path))
      .map((outputPath) => ({ outputPath }));
    if (!entries.length) return;
    // A removed path can reappear while its old native read is still in flight.
    const batch = Symbol();
    for (const { outputPath } of entries) requested.set(outputPath, batch);
    const stillRequested = (path: string) => !signal.aborted && requested.get(path) === batch;
    void loader.load({
      entries,
      signal,
      loadText: async ({ outputPath }) => {
        if (!stillRequested(outputPath)) return null;
        const text = await invoke<string>("read_text_file", { path: outputPath });
        return stillRequested(outputPath) ? historySearchPassage(text, query) : null;
      },
      onBatch: ({ loaded, failedOutputPaths }) => {
        setCache((current) => {
          if (signal.aborted) return current;
          const checked = new Map(current.query === query ? current.checked : []);
          const failed = new Set(current.retry === retry ? current.failed : []);
          for (const { outputPath, text } of loaded) {
            if (stillRequested(outputPath)) checked.set(outputPath, text);
          }
          for (const path of failedOutputPaths) {
            if (stillRequested(path)) failed.add(path);
          }
          return { query, retry, checked, failed };
        });
      },
    });
  }, [loader, paths, pendingPaths, query, retry, settledQuery]);

  return { matches, unavailable, pending: pendingPaths.length > 0 };
}

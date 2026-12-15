import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  historySearchFailurePaths,
  historySearchPassage,
  isHistoryBodySearchPending,
  normalizeHistorySearchText,
  type HistorySearchFailureState,
} from "@/components/history/history-search";
import { useFullTranscriptSearch } from "@/components/history/use-full-transcript-search";
import { historyTranscriptPreviewChars, maxTranscriptHistoryEntries, type TranscriptHistoryEntry } from "@/history-model";
import {
  createPreviewSearchGenerationGuard,
  createPreviewSearchLoader,
  createPreviewTextLoader,
  mergePreviewSearchFailures,
  previewSearchEntries,
  prunePreviewSearchFailures,
  shouldSearchTranscriptBodies,
} from "@/lib/history-preview-loader";
import { isAudioOnlySavedRecording, isRecoverableTranscriptHistoryEntry, isUntrustedNativeLiveTranscriptHistoryEntry } from "@/native-history";
import { pruneTextCache, rememberText, rememberTexts } from "@/lib/text-cache";

const maxHistoryPreviewCacheEntries = maxTranscriptHistoryEntries;
const maxHistoryPreviewCharsPerEntry = 2_000;
const maxHistoryPreviewCacheChars =
  maxHistoryPreviewCacheEntries * maxHistoryPreviewCharsPerEntry;

type HistoryPreviewState = {
  previewTextByPath: Record<string, string>;
  searchFailures: HistorySearchFailureState;
};

export function useHistorySearch({
  captureTitles,
  entries,
  onLoadPreviewText,
  query,
}: {
  captureTitles: ReadonlyMap<string, string>;
  entries: TranscriptHistoryEntry[];
  onLoadPreviewText?: (entry: TranscriptHistoryEntry) => Promise<string>;
  query: string;
}) {
  const [retryGeneration, setRetryGeneration] = useState(0);
  const [previewState, setPreviewState] = useState<HistoryPreviewState>(() => ({
    previewTextByPath: {},
    searchFailures: { paths: new Set() },
  }));
  const { previewTextByPath, searchFailures } = previewState;
  const previewTextByPathRef = useRef(previewTextByPath);
  const previewLoaderRef = useRef(createPreviewTextLoader({
    maxCharsPerEntry: maxHistoryPreviewCharsPerEntry,
    maxEntries: maxHistoryPreviewCacheEntries,
    maxTotalChars: maxHistoryPreviewCacheChars,
  }));
  const previewSearchLoaderRef = useRef(createPreviewSearchLoader());
  const previewSearchGenerationRef = useRef(createPreviewSearchGenerationGuard());

  useEffect(() => {
    previewTextByPathRef.current = previewTextByPath;
  }, [previewTextByPath]);

  const searchableEntries = useMemo(() => previewSearchEntries(entries), [entries]);
  const entriesWithTranscript = useMemo(
    () => searchableEntries.filter((entry) => !isAudioOnlySavedRecording(entry)
      && !isUntrustedNativeLiveTranscriptHistoryEntry(entry)
      && !(isRecoverableTranscriptHistoryEntry(entry) && entry.sourcePath === entry.outputPath)),
    [searchableEntries],
  );
  const searchableOutputPaths = useMemo(
    () => entriesWithTranscript.map((entry) => entry.outputPath),
    [entriesWithTranscript],
  );
  const searchableOutputPathSet = useMemo(
    () => new Set(searchableOutputPaths),
    [searchableOutputPaths],
  );
  const searchableOutputPathSetRef = useRef(searchableOutputPathSet);
  searchableOutputPathSetRef.current = searchableOutputPathSet;

  const loadPreviewText = useCallback(async (entry: TranscriptHistoryEntry) => {
    return previewLoaderRef.current.load(
      entry,
      previewTextByPathRef.current,
      onLoadPreviewText,
      (outputPath, text) => {
        if (!searchableOutputPathSetRef.current.has(outputPath)) return;
        setPreviewState((current) => {
          const hasFailure = current.searchFailures.paths.has(outputPath);
          const hasText = current.previewTextByPath[outputPath] !== undefined;
          if (!hasFailure && hasText) return current;

          const paths = hasFailure
            ? new Set([...current.searchFailures.paths].filter((path) => path !== outputPath))
            : current.searchFailures.paths;
          return {
            previewTextByPath: hasText
              ? current.previewTextByPath
              : rememberText(
                  current.previewTextByPath,
                  outputPath,
                  text,
                  maxHistoryPreviewCacheEntries,
                  maxHistoryPreviewCharsPerEntry,
                  maxHistoryPreviewCacheChars,
                ),
            searchFailures: hasFailure
              ? { ...current.searchFailures, paths }
              : current.searchFailures,
          };
        });
      },
    );
  }, [onLoadPreviewText]);

  const retrySearchFailures = useCallback(() => {
    previewLoaderRef.current.retryFailures();
    setRetryGeneration((current) => current + 1);
    setPreviewState((current) => ({
      ...current,
      searchFailures: { paths: new Set() },
    }));
  }, []);
  const cachedOutputPaths = useMemo(
    () => new Set(Object.keys(previewTextByPath)),
    [previewTextByPath],
  );
  const normalizedQuery = normalizeHistorySearchText(query.trim());
  const searchBodies = shouldSearchTranscriptBodies(query);
  const unavailablePreviewPaths = historySearchFailurePaths(
    searchFailures,
    searchBodies,
  );
  const indexingBodies = isHistoryBodySearchPending({
    cachedOutputPaths,
    hasPreviewLoader: Boolean(onLoadPreviewText),
    outputPaths: searchableOutputPaths,
    searchBodies,
    terminalOutputPaths: unavailablePreviewPaths,
  });

  useEffect(() => {
    previewLoaderRef.current.prune(searchableOutputPathSet);
    setPreviewState((current) => {
      const previewText = pruneTextCache(
        current.previewTextByPath,
        searchableOutputPathSet,
      );
      const failures = prunePreviewSearchFailures(
        current.searchFailures,
        searchableOutputPathSet,
      );
      if (
        previewText === current.previewTextByPath
        && failures === current.searchFailures
      ) {
        return current;
      }
      return {
        previewTextByPath: previewText,
        searchFailures: failures,
      };
    });
  }, [searchableOutputPathSet]);

  useEffect(() => {
    if (!indexingBodies || !onLoadPreviewText) return;

    const controller = new AbortController();
    const generation = previewSearchGenerationRef.current.begin();
    const pendingEntries = entriesWithTranscript.filter(
      (entry) => previewTextByPathRef.current[entry.outputPath] === undefined,
    );

    void previewSearchLoaderRef.current.load({
      entries: pendingEntries,
      loadText: (entry) =>
        previewLoaderRef.current.load(
          entry,
          previewTextByPathRef.current,
          onLoadPreviewText,
          () => undefined,
        ),
      onBatch: (batch) => {
        if (
          controller.signal.aborted
          || !previewSearchGenerationRef.current.isCurrent(generation)
        ) {
          return;
        }

        setPreviewState((current) => {
          if (
            controller.signal.aborted
            || !previewSearchGenerationRef.current.isCurrent(generation)
          ) {
            return current;
          }

          const retainedPreviewText = pruneTextCache(
            current.previewTextByPath,
            searchableOutputPathSet,
          );
          const loaded = batch.loaded.filter(
            ({ outputPath }) =>
              searchableOutputPathSet.has(outputPath)
              && retainedPreviewText[outputPath] === undefined,
          );
          const failedOutputPaths = batch.failedOutputPaths.filter(
            (outputPath) => retainedPreviewText[outputPath] === undefined,
          );
          const nextPreviewText = loaded.length > 0
            ? rememberTexts(
                retainedPreviewText,
                loaded.map(({ outputPath, text }) => [outputPath, text]),
                maxHistoryPreviewCacheEntries,
                maxHistoryPreviewCharsPerEntry,
                maxHistoryPreviewCacheChars,
              )
            : retainedPreviewText;
          const nextSearchFailures = mergePreviewSearchFailures({
            current: current.searchFailures,
            failedOutputPaths,
            loadedOutputPaths: batch.loaded.map(({ outputPath }) => outputPath),
            visibleOutputPaths: searchableOutputPathSet,
          });

          if (
            nextPreviewText === current.previewTextByPath
            && nextSearchFailures === current.searchFailures
          ) {
            return current;
          }

          return {
            previewTextByPath: nextPreviewText,
            searchFailures: nextSearchFailures,
          };
        });
      },
      signal: controller.signal,
    });

    return () => {
      controller.abort();
    };
  }, [
    indexingBodies,
    normalizedQuery,
    onLoadPreviewText,
    retryGeneration,
    entriesWithTranscript,
    searchableOutputPathSet,
  ]);

  const previewMatches = useMemo(() => {
    return normalizedQuery
      ? searchableEntries.filter((entry) =>
          normalizeHistorySearchText(
            `${entry.name} ${captureTitles.get(entry.outputPath) ?? ""} ${entry.sourcePath} ${searchBodies ? previewTextByPath[entry.outputPath] ?? "" : ""}`,
          ).includes(normalizedQuery),
        )
      : searchableEntries;
  }, [captureTitles, normalizedQuery, previewTextByPath, searchBodies, searchableEntries]);

  const previewMatchPaths = useMemo(
    () => new Set(previewMatches.map((entry) => entry.outputPath)),
    [previewMatches],
  );
  const pathsBeyondPreview = useMemo(() => {
    if (!searchBodies) return [];
    return entriesWithTranscript.flatMap(({ outputPath }) => {
      const preview = previewTextByPath[outputPath];
      if (previewMatchPaths.has(outputPath) || !preview || preview.length < historyTranscriptPreviewChars) return [];
      return Array.from(preview).length >= historyTranscriptPreviewChars ? [outputPath] : [];
    });
  }, [searchBodies, entriesWithTranscript, previewMatchPaths, previewTextByPath]);
  const full = useFullTranscriptSearch({
    paths: pathsBeyondPreview,
    catalog: searchableOutputPathSet,
    query: normalizedQuery,
    retry: retryGeneration,
  });

  const matchedPassages = useMemo(() => {
    const passages = new Map(full.matches);
    if (searchBodies) {
      for (const { outputPath } of previewMatches) {
        const preview = previewTextByPath[outputPath];
        const passage = preview && historySearchPassage(preview, normalizedQuery);
        if (passage) passages.set(outputPath, passage);
      }
    }
    return passages;
  }, [full.matches, normalizedQuery, previewMatches, previewTextByPath, searchBodies]);

  return {
    bodyQuery: searchBodies ? query.trim() : undefined,
    filteredEntries: full.matches.size
      ? searchableEntries.filter((entry) => previewMatchPaths.has(entry.outputPath) || full.matches.has(entry.outputPath))
      : previewMatches,
    indexingBodies: indexingBodies || full.pending,
    loadPreviewText,
    matchedPassages,
    previewTextByPath,
    retrySearchFailures,
    unavailablePreviewPaths: full.unavailable.size
      ? new Set([...unavailablePreviewPaths, ...full.unavailable])
      : unavailablePreviewPaths,
  };
}

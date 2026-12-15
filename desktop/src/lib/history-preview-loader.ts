import { maxTranscriptHistoryEntries, type TranscriptHistoryEntry } from "@/history-model";
import { boundTextForCache, rememberText } from "@/lib/text-cache";

export type PreviewTextEntry = {
  outputPath: string;
};

export type PreviewTextCache = Record<string, string>;
export const minTranscriptBodySearchLength = 2;
export const historyPreviewSearchBatchSize = 20;
export const historyPreviewSearchConcurrency = 8;
export const historyPreviewSearchFlushDelayMs = 25;

export type PreviewSearchBatch<Value = string> = {
  failedOutputPaths: string[];
  loaded: Array<{ outputPath: string; text: Value }>;
};

export type PreviewSearchFailureState = {
  paths: ReadonlySet<string>;
};

export function mergePreviewSearchFailures({
  current,
  failedOutputPaths,
  loadedOutputPaths,
  visibleOutputPaths,
}: {
  current: PreviewSearchFailureState;
  failedOutputPaths: readonly string[];
  loadedOutputPaths: readonly string[];
  visibleOutputPaths: ReadonlySet<string>;
}) {
  const loaded = new Set(loadedOutputPaths);
  const retainedCurrentPaths = [...current.paths].filter(
    (path) => visibleOutputPaths.has(path) && !loaded.has(path),
  );
  const failed = failedOutputPaths.filter(
    (path) => visibleOutputPaths.has(path) && !loaded.has(path),
  );
  const nextPaths = new Set(retainedCurrentPaths);
  failed.forEach((path) => nextPaths.add(path));

  if (
    nextPaths.size === current.paths.size
    && [...nextPaths].every((path) => current.paths.has(path))
  ) {
    return current;
  }
  return { paths: nextPaths };
}

export function prunePreviewSearchFailures(
  current: PreviewSearchFailureState,
  visibleOutputPaths: ReadonlySet<string>,
) {
  const paths = new Set([...current.paths].filter((path) => visibleOutputPaths.has(path)));
  return paths.size === current.paths.size ? current : { paths };
}

type PreviewSearchLoadOptions<Entry extends PreviewTextEntry, Value = string> = {
  entries: readonly Entry[];
  loadText: (entry: Entry) => Promise<Value>;
  onBatch: (batch: PreviewSearchBatch<Value>) => void;
  signal?: AbortSignal;
};

type LoadOutcome<Value> =
  | { status: "cancelled" }
  | { status: "failed" }
  | { status: "loaded"; value: Value };

type ScheduledRead = {
  start: () => void;
};

export function createHistoryReadScheduler<Value>(concurrency: number) {
  const queue: ScheduledRead[] = [];
  let activeReads = 0;

  function drain() {
    while (activeReads < concurrency && queue.length > 0) {
      queue.shift()?.start();
    }
  }

  function read(load: () => Promise<Value>, signal?: AbortSignal) {
    return new Promise<LoadOutcome<Value>>((resolve) => {
      if (signal?.aborted) {
        resolve({ status: "cancelled" });
        return;
      }

      let settled = false;
      let started = false;
      let scheduledRead: ScheduledRead;

      const settle = (outcome: LoadOutcome<Value>) => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener("abort", onAbort);
        resolve(outcome);
      };
      const onAbort = () => {
        settle({ status: "cancelled" });
        if (started) return;
        const index = queue.indexOf(scheduledRead);
        if (index >= 0) queue.splice(index, 1);
        drain();
      };

      scheduledRead = {
        start() {
          if (signal?.aborted) {
            settle({ status: "cancelled" });
            return;
          }

          started = true;
          activeReads += 1;
          let pending: Promise<Value>;
          try {
            pending = Promise.resolve(load());
          } catch (error) {
            pending = Promise.reject(error);
          }
          void pending
            .then(
              (value) => settle({ status: "loaded", value }),
              () => settle({ status: "failed" }),
            )
            .then(() => {
              activeReads -= 1;
              drain();
            });
        },
      };

      signal?.addEventListener("abort", onAbort, { once: true });
      queue.push(scheduledRead);
      drain();
    });
  }

  return { read };
}

async function loadPreviewSearchEntriesWithScheduler<Entry extends PreviewTextEntry, Value>(
  {
    entries,
    loadText,
    onBatch,
    signal,
  }: PreviewSearchLoadOptions<Entry, Value>,
  scheduler: ReturnType<typeof createHistoryReadScheduler<Value>>,
  concurrency: number,
) {
  let batch: PreviewSearchBatch<Value> = { failedOutputPaths: [], loaded: [] };
  let flushTimeout: ReturnType<typeof setTimeout> | undefined;
  let nextIndex = 0;

  function clearFlushTimeout() {
    if (flushTimeout === undefined) return;
    clearTimeout(flushTimeout);
    flushTimeout = undefined;
  }

  function publishBatch() {
    clearFlushTimeout();
    if (
      signal?.aborted
      || (batch.loaded.length === 0 && batch.failedOutputPaths.length === 0)
    ) {
      batch = { failedOutputPaths: [], loaded: [] };
      return;
    }
    const completed = batch;
    batch = { failedOutputPaths: [], loaded: [] };
    onBatch(completed);
  }

  function queueBatchFlush() {
    if (flushTimeout !== undefined) return;
    flushTimeout = setTimeout(publishBatch, historyPreviewSearchFlushDelayMs);
  }

  const discardBatch = () => {
    clearFlushTimeout();
    batch = { failedOutputPaths: [], loaded: [] };
  };
  signal?.addEventListener("abort", discardBatch, { once: true });

  async function loadNext() {
    while (!signal?.aborted && nextIndex < entries.length) {
      const entry = entries[nextIndex];
      nextIndex += 1;
      const outcome = await scheduler.read(() => loadText(entry), signal);
      if (outcome.status === "cancelled") return;
      if (outcome.status === "loaded") {
        batch.loaded.push({ outputPath: entry.outputPath, text: outcome.value });
      } else {
        batch.failedOutputPaths.push(entry.outputPath);
      }
      if (
        batch.loaded.length + batch.failedOutputPaths.length
        >= historyPreviewSearchBatchSize
      ) {
        publishBatch();
      } else {
        queueBatchFlush();
      }
    }
  }

  try {
    const workerCount = Math.min(entries.length, concurrency);
    await Promise.all(Array.from({ length: workerCount }, () => loadNext()));
    publishBatch();
  } finally {
    clearFlushTimeout();
    signal?.removeEventListener("abort", discardBatch);
  }
}

export function createPreviewSearchLoader<Value = string>(concurrency = historyPreviewSearchConcurrency) {
  const scheduler = createHistoryReadScheduler<Value>(concurrency);
  return {
    load<Entry extends PreviewTextEntry>(options: PreviewSearchLoadOptions<Entry, Value>) {
      return loadPreviewSearchEntriesWithScheduler(options, scheduler, concurrency);
    },
  };
}

export function loadPreviewSearchEntries<Entry extends PreviewTextEntry>(
  options: PreviewSearchLoadOptions<Entry>,
) {
  return createPreviewSearchLoader().load(options);
}

export function shouldSearchTranscriptBodies(query: string) {
  return Array.from(query.trim().normalize("NFC")).length >= minTranscriptBodySearchLength;
}

export function previewSearchEntries(entries: TranscriptHistoryEntry[]) {
  return entries.slice(0, maxTranscriptHistoryEntries);
}

export function createPreviewSearchGenerationGuard() {
  let current = 0;
  return {
    begin() {
      current += 1;
      return current;
    },
    isCurrent(generation: number) {
      return generation === current;
    },
  };
}

export function createPreviewTextLoader({
  maxEntries = 8,
  maxCharsPerEntry = 200_000,
  maxTotalChars = 400_000,
}: {
  maxEntries?: number;
  maxCharsPerEntry?: number;
  maxTotalChars?: number;
} = {}) {
  const inFlight = new Map<string, Promise<string | undefined>>();
  const failed = new Set<string>();
  let retainedPaths: ReadonlySet<string> | undefined;
  let settled: PreviewTextCache = {};

  return {
    load<Entry extends PreviewTextEntry>(
      entry: Entry,
      cache: PreviewTextCache,
      readText: ((entry: Entry) => Promise<string>) | undefined,
      onLoaded: (outputPath: string, text: string) => void,
    ) {
      const cached = cache[entry.outputPath];
      if (cached !== undefined) return Promise.resolve(cached);
      const settledText = settled[entry.outputPath];
      if (settledText !== undefined) {
        onLoaded(entry.outputPath, settledText);
        return Promise.resolve(settledText);
      }
      if (!readText) return Promise.resolve("");
      if (failed.has(entry.outputPath)) return Promise.reject(new Error("Preview unavailable"));

      const path = entry.outputPath;
      let pending = inFlight.get(path);
      if (!pending) {
        pending = readText(entry)
          .then((text) => {
            if (inFlight.get(path) !== pending) return undefined;
            const bounded = boundTextForCache(text, maxCharsPerEntry);
            if (retainedPaths === undefined || retainedPaths.has(path)) {
              settled = rememberText(settled, path, bounded, maxEntries, maxCharsPerEntry, maxTotalChars);
            }
            return bounded;
          }, (error) => {
            if (inFlight.get(path) === pending && (retainedPaths === undefined || retainedPaths.has(path))) {
              failed.add(path);
            }
            throw error;
          })
          .finally(() => {
            if (inFlight.get(path) === pending) inFlight.delete(path);
          });
        inFlight.set(path, pending);
      }
      return pending.then((text) => {
        if (text !== undefined) onLoaded(path, text);
        return text ?? "";
      });
    },
    prune(paths: ReadonlySet<string>) {
      retainedPaths = paths;
      for (const path of inFlight.keys()) {
        if (!paths.has(path)) inFlight.delete(path);
      }
      settled = Object.fromEntries(
        Object.entries(settled).filter(([path]) => paths.has(path)),
      );
      for (const path of failed) {
        if (!paths.has(path)) failed.delete(path);
      }
    },
    retryFailures() {
      failed.clear();
    },
  };
}

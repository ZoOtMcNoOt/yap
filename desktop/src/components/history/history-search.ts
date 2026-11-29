import type { PreviewSearchFailureState } from "@/lib/history-preview-loader";

const noUnavailablePreviewPaths: ReadonlySet<string> = new Set();

export type HistorySearchFailureState = PreviewSearchFailureState;

export function normalizeHistorySearchText(text: string) {
  return text.normalize("NFC").toLowerCase();
}

export function historySearchFailurePaths(
  failure: HistorySearchFailureState,
  searchBodies: boolean,
) {
  return searchBodies
    ? failure.paths
    : noUnavailablePreviewPaths;
}

export function projectHistorySearchDisplay({
  hasResults,
  indexingBodies,
  hasUnavailableBodies = false,
}: {
  hasResults: boolean;
  indexingBodies: boolean;
  hasUnavailableBodies?: boolean;
}): "results" | "indexing" | "unavailable" | "empty" {
  if (hasResults) return "results";
  if (indexingBodies) return "indexing";
  return hasUnavailableBodies ? "unavailable" : "empty";
}

export function isHistoryBodySearchPending({
  cachedOutputPaths,
  terminalOutputPaths = new Set<string>(),
  hasPreviewLoader,
  outputPaths,
  searchBodies,
}: {
  cachedOutputPaths: ReadonlySet<string>;
  terminalOutputPaths?: ReadonlySet<string>;
  hasPreviewLoader: boolean;
  outputPaths: readonly string[];
  searchBodies: boolean;
}) {
  return hasPreviewLoader
    && searchBodies
    && outputPaths.some(
      (outputPath) => !cachedOutputPaths.has(outputPath) && !terminalOutputPaths.has(outputPath),
    );
}

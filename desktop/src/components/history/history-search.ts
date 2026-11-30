import type { PreviewSearchFailureState } from "@/lib/history-preview-loader";

const noUnavailablePreviewPaths: ReadonlySet<string> = new Set();

export type HistorySearchFailureState = PreviewSearchFailureState;

export function normalizeHistorySearchText(text: string) {
  return text.normalize("NFC").toLowerCase();
}

export function historySearchPassage(text: string, normalizedQuery: string): string | null {
  if (!normalizedQuery) return null;
  const source = text.normalize("NFC");
  const folded = source.toLowerCase();
  const match = folded.indexOf(normalizedQuery);
  if (match < 0) return null;

  let start = match;
  if (folded.length !== source.length) {
    // Lowercasing can expand a character, as with İ. Locate it in the displayed text.
    let foldedOffset = 0;
    start = 0;
    for (const character of source) {
      foldedOffset += character.toLowerCase().length;
      if (foldedOffset > match) break;
      start += character.length;
    }
  }

  // Read enough UTF-16 units for the longest possible code points in each window.
  const leadingChars = 24;
  const followingChars = 144;
  const before = Array.from(source.slice(Math.max(0, start - 2 * leadingChars), start)).slice(-leadingChars).join("");
  const after = Array.from(source.slice(start, start + 2 * followingChars)).slice(0, followingChars).join("");
  return (start > before.length ? "…" : "") + before + after
    + (start + after.length < source.length ? "…" : "");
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

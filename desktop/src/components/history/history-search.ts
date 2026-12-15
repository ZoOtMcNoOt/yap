import type { PreviewSearchFailureState } from "@/lib/history-preview-loader";

const noUnavailablePreviewPaths: ReadonlySet<string> = new Set();

export type HistorySearchFailureState = PreviewSearchFailureState;

export function normalizeHistorySearchText(text: string) {
  return text.normalize("NFC").toLowerCase();
}

type MatchRange = { start: number; end: number };

export function* transcriptSearchMatches(text: string, normalizedQuery: string): Generator<MatchRange> {
  if (!normalizedQuery) return;
  const composed = text.normalize("NFC");
  const folded = composed.toLowerCase();
  let index = folded.indexOf(normalizedQuery);
  if (index < 0) return;

  // An unchanged suffix uses a constant offset, even if case folding expanded an earlier letter.
  let alignedFrom = 0;
  if (composed !== text || folded.length !== text.length) {
    let suffix = text.length;
    while (suffix > 0 && text.charCodeAt(suffix - 1) < 128) suffix--;
    alignedFrom = folded.length - (text.length - suffix);
  }
  const shift = text.length - folded.length;
  const segmenter = index < alignedFrom
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : undefined;
  let sourceOffset = 0;
  let foldedEnd = 0;
  // Skip whole blocks before a distant first hit. Cutting only between graphemes preserves
  // normalization across combining marks and the range of a hit inside a grapheme.
  const blockSize = 4_096;
  if (segmenter && index >= blockSize) {
    const graphemes = segmenter.segment(text);
    while (index - foldedEnd >= blockSize && sourceOffset + blockSize < text.length) {
      const boundary = graphemes.containing(sourceOffset + blockSize)!;
      const nextOffset = boundary.index + boundary.segment.length;
      const foldedLength = normalizeHistorySearchText(text.slice(sourceOffset, nextOffset)).length;
      if (foldedEnd + foldedLength > index) break;
      sourceOffset = nextOffset;
      foldedEnd += foldedLength;
    }
  }
  const segments = segmenter?.segment(text.slice(sourceOffset))[Symbol.iterator]();
  let current = segments?.next();
  if (current && !current.done) foldedEnd += normalizeHistorySearchText(current.value.segment).length;
  function segmentAt(offset: number) {
    while (current && !current.done && offset >= foldedEnd) {
      current = segments?.next();
      if (current && !current.done) foldedEnd += normalizeHistorySearchText(current.value.segment).length;
    }
    return current?.value;
  }
  while (index >= 0) {
    const end = index + normalizedQuery.length;
    if (index >= alignedFrom) {
      yield { start: index + shift, end: end + shift };
    } else {
      const first = segmentAt(index);
      const last = segmentAt(end - 1);
      if (!first || !last) return;
      yield { start: sourceOffset + first.index, end: sourceOffset + last.index + last.segment.length };
    }
    index = folded.indexOf(normalizedQuery, end);
  }
}

export function indexTranscriptMatches(text: string, normalizedQuery: string) {
  // Dense queries can match a million times in one admitted transcript.
  const matchesPerPage = 256;
  const pages: Uint32Array[] = [];
  let count = 0;
  for (const { start, end } of transcriptSearchMatches(text, normalizedQuery)) {
    const slot = (count % matchesPerPage) * 2;
    if (slot === 0) pages.push(new Uint32Array(matchesPerPage * 2));
    const page = pages[pages.length - 1];
    page[slot] = start;
    page[slot + 1] = end;
    count++;
  }
  return {
    count,
    at(index: number): MatchRange | undefined {
      if (index < 0 || index >= count) return;
      const page = pages[Math.floor(index / matchesPerPage)];
      const slot = (index % matchesPerPage) * 2;
      return { start: page[slot], end: page[slot + 1] };
    },
  };
}

export type HistorySearchPassage = { text: string; match: MatchRange };

export function historySearchPassage(source: string, normalizedQuery: string): HistorySearchPassage | null {
  const match = transcriptSearchMatches(source, normalizedQuery).next();
  if (match.done) return null;
  const { start, end } = match.value;

  // Read enough UTF-16 units for the longest possible code points in each window.
  const leadingChars = 24;
  const followingChars = 144;
  const before = Array.from(source.slice(Math.max(0, start - 2 * leadingChars), start)).slice(-leadingChars).join("");
  const after = Array.from(source.slice(start, start + 2 * followingChars)).slice(0, followingChars).join("");
  const prefix = (start > before.length ? "…" : "") + before;
  return {
    text: prefix + after + (start + after.length < source.length ? "…" : ""),
    match: { start: prefix.length, end: prefix.length + Math.min(end - start, after.length) },
  };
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

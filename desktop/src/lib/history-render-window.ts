export const historyRenderWindowSize = 80;

export function expandedHistoryLimit(entries: { outputPath: string }[], expandedPaths: ReadonlySet<string>) {
  for (let index = entries.length - 1; index >= expandedPaths.size; index--) {
    if (expandedPaths.has(entries[index].outputPath)) return index + 1;
  }
  return expandedPaths.size;
}

export function renderHistoryWindow<T>(entries: T[], limit = historyRenderWindowSize) {
  const normalizedLimit = Math.max(0, Math.floor(limit));
  const visibleEntries = entries.slice(0, normalizedLimit);

  return {
    hiddenCount: Math.max(0, entries.length - visibleEntries.length),
    nextLimit: Math.min(entries.length, normalizedLimit + historyRenderWindowSize),
    visibleEntries,
  };
}

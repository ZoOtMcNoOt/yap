import { describe, expect, it, vi } from "vitest";

import { groupHistoryByDay } from "@/lib/display-format";
import { expandedHistoryLimit, historyRenderWindowSize, renderHistoryWindow } from "@/lib/history-render-window";

describe("history render window", () => {
  it("labels local calendar days and times across a year boundary", () => {
    const today = new Date(2026, 0, 1, 9, 3);
    const yesterday = new Date(2025, 11, 31, 23, 59);
    const earlier = new Date(2025, 11, 30, 12);
    const entries = [yesterday, today, earlier].map((date) => ({ createdAt: date.toISOString() }));
    entries.push({ createdAt: "unknown" });
    vi.useFakeTimers({ now: today });
    try {
      const groups = groupHistoryByDay(entries);
      const dayFormat = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "short", day: "numeric" });
      const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
      expect(groups.map((group) => group.label)).toEqual(["Today", "Yesterday", dayFormat.format(earlier), "Earlier"]);
      expect(groups.map((group) => group.rows[0].time)).toEqual([
        timeFormat.format(today), timeFormat.format(yesterday), timeFormat.format(earlier), "Saved",
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("renders the first history window and reports hidden rows", () => {
    const entries = Array.from({ length: historyRenderWindowSize + 5 }, (_, index) => index);

    const window = renderHistoryWindow(entries);

    expect(window.visibleEntries).toHaveLength(historyRenderWindowSize);
    expect(window.hiddenCount).toBe(5);
    expect(window.nextLimit).toBe(entries.length);
  });

  it("keeps expanded recordings visible as newer saves evict the oldest at the retention limit", () => {
    const entries = Array.from({ length: 499 }, (_, index) => ({ outputPath: `recording-${index}` }));
    const expanded = new Set(entries.map((entry) => entry.outputPath));
    const refreshed = [{ outputPath: "newest" }, { outputPath: "new" }, ...entries].slice(0, 500);
    const window = renderHistoryWindow(refreshed, expandedHistoryLimit(refreshed, expanded));
    expect(window.visibleEntries).toContain(entries[497]);
    expect(window.visibleEntries).not.toContain(entries[498]);
    expect(window.hiddenCount).toBe(0);
  });

  it("clamps invalid limits without expanding the list", () => {
    const window = renderHistoryWindow([1, 2, 3], -10);

    expect(window.visibleEntries).toEqual([]);
    expect(window.hiddenCount).toBe(3);
    expect(window.nextLimit).toBe(3);
  });

  it("advances by another fixed window", () => {
    const entries = Array.from({ length: historyRenderWindowSize * 3 }, (_, index) => index);

    const window = renderHistoryWindow(entries, historyRenderWindowSize + 10);

    expect(window.visibleEntries).toHaveLength(historyRenderWindowSize + 10);
    expect(window.hiddenCount).toBe(historyRenderWindowSize * 2 - 10);
    expect(window.nextLimit).toBe(historyRenderWindowSize * 2 + 10);
  });
});

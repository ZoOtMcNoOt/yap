import { describe, expect, it } from "vitest";

import {
  historySearchFailurePaths,
  historySearchPassage,
  isHistoryBodySearchPending,
  projectHistorySearchDisplay,
} from "@/components/history/history-search";

describe("history panel transcript search", () => {
  it("shows the first matching passage in its original case after Unicode lowercase expansion", () => {
    const text = "İ".repeat(1_000) + "🚲".repeat(24) + "Café opens Friday. " + "x".repeat(300);
    const passage = historySearchPassage(text, "café");
    expect(passage).toMatch(/^…🚲{24}Café opens Friday\./u);
    expect(passage).toMatch(/…$/);
    expect(Array.from(passage!)).toHaveLength(170);
    expect(historySearchPassage(text, "absent")).toBeNull();
  });

  it("settles failed preview reads as unavailable instead of pending forever", () => {
    expect(isHistoryBodySearchPending({
      cachedOutputPaths: new Set(),
      hasPreviewLoader: true,
      outputPaths: ["failed.txt"],
      searchBodies: true,
      terminalOutputPaths: new Set(["failed.txt"]),
    })).toBe(false);
    expect(projectHistorySearchDisplay({
      hasResults: false,
      hasUnavailableBodies: true,
      indexingBodies: false,
    })).toBe("unavailable");
  });

  it("keeps terminal preview failures across body-search query edits", () => {
    const failure = {
      paths: new Set(["failed.txt"]),
    };

    expect(historySearchFailurePaths(failure, true))
      .toEqual(new Set(["failed.txt"]));
    expect(historySearchFailurePaths(failure, false)).toEqual(new Set());
    expect(isHistoryBodySearchPending({
      cachedOutputPaths: new Set(),
      hasPreviewLoader: true,
      outputPaths: ["failed.txt"],
      searchBodies: true,
      terminalOutputPaths: historySearchFailurePaths(failure, true),
    })).toBe(false);
  });

  it("keeps visible results while body indexing or failures make them incomplete", () => {
    expect(projectHistorySearchDisplay({ hasResults: true, indexingBodies: true }))
      .toBe("results");
    expect(projectHistorySearchDisplay({
      hasResults: true,
      hasUnavailableBodies: true,
      indexingBodies: false,
    })).toBe("results");
  });
});

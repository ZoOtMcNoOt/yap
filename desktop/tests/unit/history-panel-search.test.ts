import { describe, expect, it } from "vitest";

import {
  historySearchFailurePaths,
  historySearchPassage,
  indexTranscriptMatches,
  isHistoryBodySearchPending,
  projectHistorySearchDisplay,
} from "@/components/history/history-search";

describe("history panel transcript search", () => {
  it("shows the first matching passage in its original case after Unicode lowercase expansion", () => {
    const text = "İ".repeat(1_000) + "🚲".repeat(24) + "Café opens Friday. " + "x".repeat(300);
    const passage = historySearchPassage(text, "café")?.text;
    expect(passage).toMatch(/^…🚲{24}Café opens Friday\./u);
    expect(passage).toMatch(/…$/);
    expect(Array.from(passage!)).toHaveLength(170);
    expect(historySearchPassage(text, "absent")).toBeNull();
  });

  it("keeps original match ranges across a dense transcript and a decomposed final occurrence", () => {
    const text = "İ Café ".repeat(512) + "Cafe\u0301 followed by the closing remarks.";
    const matches = indexTranscriptMatches(text, "café");
    expect(matches.count).toBe(513);
    for (const index of [0, 255, 256, 511]) {
      const range = matches.at(index)!;
      expect(text.slice(range.start, range.end)).toBe("Café");
      expect(range.start).toBe(7 * index + 2);
    }
    const final = matches.at(512)!;
    expect(text.slice(final.start, final.end)).toBe("Cafe\u0301");
  });

  it("maps a late first hit back to whole graphemes across long Unicode text", () => {
    const prefix = "İ".repeat(4095);
    const combined = "e" + "\u0301".repeat(4200);
    const emoji = "👩🏽‍💻";
    const text = prefix + combined + emoji + " passed — next " + emoji;
    const insideCombined = indexTranscriptMatches(text, "é");
    expect(insideCombined.at(0)).toEqual({ start: prefix.length, end: prefix.length + combined.length });
    const insideEmoji = indexTranscriptMatches(text, "💻");
    expect(insideEmoji.count).toBe(2);
    expect(insideEmoji.at(0)).toEqual({ start: text.indexOf(emoji), end: text.indexOf(emoji) + emoji.length });
    expect(insideEmoji.at(1)).toEqual({ start: text.lastIndexOf(emoji), end: text.length });
    const passage = historySearchPassage(text, "💻")!;
    expect(passage.text.slice(passage.match.start, passage.match.end)).toBe(emoji);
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

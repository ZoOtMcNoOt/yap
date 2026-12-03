import { describe, expect, it } from "vitest";

import { isCanonicalYapLiveHistoryEntry, normalizeTranscriptHistory } from "@/history-model";
import { groupHistoryByDay } from "@/lib/display-format";
import { localCaptureTitles } from "@/lib/local-capture-titles";
import { projectSavedSession, savedSessionToTranscriptHistoryEntry } from "@/native-history";

const calendar = { locale: "en-US", timeZone: "UTC", today: "", yesterday: "" };
const instant = Date.parse("2026-11-25T23:12:00.201Z");

function session(id: string, createdAtMs = instant) {
  const base = `/fixtures/live-${id}`;
  return { sessionId: id, name: `live-${id}`, origin: "live" as const, sourcePath: base + ".wav",
    outputPath: base + ".txt", captureCommitPath: base + ".commit.json", createdAtMs };
}

describe("saved capture names", () => {
  it("uses the catalog's synthesized name, with no current-writer ID requirement or filename inference", () => {
    const older = savedSessionToTranscriptHistoryEntry(session("s-package-dictation"));
    const authored = savedSessionToTranscriptHistoryEntry({ ...session("s-note"), name: "Board memo" });
    const imported = projectSavedSession({ ...session("s-import"), origin: "remote" });
    const stale = projectSavedSession(session("s-stale-copy"));
    expect(isCanonicalYapLiveHistoryEntry(stale)).toBe(true);
    const titles = localCaptureTitles([older, authored, imported, stale], calendar);
    expect([...titles.keys()]).toEqual([older.outputPath]);
    expect(titles.get(older.outputPath)?.replace(/\s/g, " ")).toBe("11:12:00 PM · Recording");
    expect(older.name).toBe("live-s-package-dictation");
  });

  it("preserves unknown dates and distinguishes real millisecond and session identity collisions", () => {
    const saved = ["s-aaa-shared", "s-bbb-shared", "s-another"].map((id, i) =>
      savedSessionToTranscriptHistoryEntry(session(id, instant + (i === 2 ? 1 : 0))));
    const missing = [0, 1e30].map((at, i) => savedSessionToTranscriptHistoryEntry(session(`s-unknown-${i}`, at)));
    const titles = localCaptureTitles([...saved, ...missing], calendar);
    expect([...titles.values()].map((n) => n.replace(/\s/g, " "))).toEqual([
      "11:12:00.201 PM · Recording · a-shared", "11:12:00.201 PM · Recording · b-shared",
      "11:12:00.202 PM · Recording", "Recording · Time unavailable · wn-0", "Recording · Time unavailable · wn-1",
    ]);
    expect(groupHistoryByDay(missing, calendar).map(({ label }) => label)).toEqual(["Earlier"]);
  });
  it("keeps a newer saved entry when missing dates and the catalog limit meet", () => {
    const dated = Array.from({ length: 499 }, (_, i) => projectSavedSession(session(`s-dated-${i}`, instant - i)));
    const missing = projectSavedSession(session("s-unknown", 0));
    const newest = { ...dated[0], outputPath: "/saved/browser.txt", createdAt: new Date(instant + 1).toISOString() };
    const merged = normalizeTranscriptHistory([...dated, missing, newest]);
    expect(merged).toHaveLength(500);
    expect(merged[0]).toBe(newest);
    expect(merged).not.toContain(missing);
  });

});

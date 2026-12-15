import { describe, expect, it } from "vitest";

import {
  isSpeakerTranscriptTurn,
  projectSpeakerTranscript,
  speakerTranscriptSpeakerLabel,
  speakerTranscriptPageSize,
  speakerTurnAtPassage,
  type SpeakerTranscriptTurn,
} from "@/lib/speaker-transcript";

function turn(index: number, startMs = index * 10): SpeakerTranscriptTurn {
  return {
    turnId: `turn-${String(index + 1).padStart(6, "0")}`,
    speakerId: "speaker-1",
    startMs,
    endMs: startMs + 10,
    text: `Turn ${index + 1}`,
  };
}

describe("speaker transcript projection", () => {
  it("preserves canonical identity even when intervals and speakers are duplicated", () => {
    const first = turn(0, 0);
    const second = { ...turn(1, 0), endMs: first.endMs };

    expect(isSpeakerTranscriptTurn(first)).toBe(true);
    expect(isSpeakerTranscriptTurn(second)).toBe(true);
    expect(first.turnId).not.toBe(second.turnId);
  });

  it("collapses a one-speaker result to the canonical plain transcript", () => {
    expect(projectSpeakerTranscript([turn(0), turn(1)], 0)).toEqual({
      mode: "plain",
    });
  });

  it("keeps speaker attribution when more than one speaker is present", () => {
    const secondSpeaker = { ...turn(1), speakerId: "speaker-2" };

    const projection = projectSpeakerTranscript([turn(0), secondSpeaker], 0);

    expect(projection.mode).toBe("attributed");
    if (projection.mode !== "attributed") throw new Error("Expected attributed projection");
    expect(projection.turns).toEqual([turn(0), secondSpeaker]);
  });

  it("accepts the session ceiling and preserves unknown attribution", () => {
    expect(isSpeakerTranscriptTurn({ ...turn(0), speakerId: "speaker-64" })).toBe(true);
    expect(isSpeakerTranscriptTurn({ ...turn(0), speakerId: null })).toBe(true);
    expect(isSpeakerTranscriptTurn({ ...turn(0), speakerId: "speaker-65" })).toBe(false);
    expect(speakerTranscriptSpeakerLabel("speaker-64")).toBe("Speaker 64");
    expect(speakerTranscriptSpeakerLabel(null)).toBe("Unknown speaker");
  });

  it("does not hide attribution when any turn is unknown", () => {
    const projection = projectSpeakerTranscript(
      [turn(0), { ...turn(1), speakerId: null }],
      0,
    );

    expect(projection.mode).toBe("attributed");
  });

  it("uses the original UTF-16 span when identical passages belong to different speakers", () => {
    const first = { ...turn(0), text: "Café 🍋" };
    const second = { ...turn(1), speakerId: "speaker-2", text: first.text };
    const text = `${first.text}\n\n${second.text}\n`;
    const start = text.lastIndexOf("🍋");
    expect(speakerTurnAtPassage(text, [first, second], { start, end: start + 2 })).toEqual({
      turn: second, page: 0, start: 5, end: 7,
    });
  });

  it("leaves separate transcripts and matches across speakers unattributed", () => {
    const turns = [turn(0), turn(1)];
    const text = "Turn 1 Turn 2";
    expect(speakerTurnAtPassage(text, turns, { start: 4, end: 11 })).toBeUndefined();
    expect(speakerTurnAtPassage(text + " appendix", turns, { start: 0, end: 4 })).toBeUndefined();
    expect(speakerTurnAtPassage("Turn 1 other", turns, { start: 0, end: 4 })).toBeUndefined();
  });

  function overlap(index: number, startMs: number, endMs: number) {
    return { ...turn(index, startMs), endMs, overlapGroupId: "overlap-000001" };
  }

  it("clips a chain to each turn even when the published speaker label repeats", () => {
    const turns = [overlap(0, 0, 1000), overlap(1, 700, 1800), overlap(2, 1500, 2200)];
    expect(projectSpeakerTranscript(turns, 0)).toMatchObject({
      mode: "attributed",
      overlapLabels: ["Overlap 0:00.7–0:01", "Overlap 0:00.7–0:01, 0:01.5–0:01.8", "Overlap 0:01.5–0:01.8"],
    });
  });

  it("coalesces continuous overlap and clips nested and duplicate turns", () => {
    const turns = [
      overlap(0, 0, 1300), overlap(1, 50, 800), overlap(2, 50, 800),
      overlap(3, 800, 1250), { ...overlap(4, 900, 910), speakerId: null },
    ];
    expect(projectSpeakerTranscript(turns, 0)).toMatchObject({
      overlapLabels: [
        "Overlap 0:00.05–0:01.25", "Overlap 0:00.05–0:00.8", "Overlap 0:00.05–0:00.8",
        "Overlap 0:00.8–0:01.25", "Overlap 0:00.9–0:00.91",
      ],
    });
  });

  it("does not infer overlap from touching endpoints, missing or different group IDs", () => {
    const turns = [
      overlap(0, 0, 1000), overlap(1, 1000, 2000),
      { ...overlap(2, 1500, 1600), overlapGroupId: "overlap-000002" },
      turn(3, 1510), turn(4, 1510),
    ];
    expect(projectSpeakerTranscript(turns, 0)).toMatchObject({
      overlapLabels: [undefined, undefined, undefined, undefined, undefined],
    });
  });

  it("bounds a long turn's label while preserving the count and later turns' exact ranges", () => {
    const turns = [overlap(0, 0, 10000), ...Array.from({ length: 500 }, (_, i) =>
      overlap(i + 1, i * 20, i * 20 + 10))];
    const first = projectSpeakerTranscript(turns, 0);
    const last = projectSpeakerTranscript(turns, 2);
    if (first.mode !== "attributed" || last.mode !== "attributed") throw new Error("Missing overlap");
    expect(first.overlapLabels[0]).toBe("Overlap 0:00–0:00.01, 0:00.02–0:00.03 and 498 more");
    expect(last.overlapLabels.at(-1)).toBe("Overlap 0:09.98–0:09.99");
  });

  it("keeps every attributed page within the fixed DOM bound", () => {
    const turns = Array.from({ length: speakerTranscriptPageSize * 3 + 17 }, (_, index) => turn(index));
    turns[1] = { ...turns[1], speakerId: "speaker-2" };

    const first = projectSpeakerTranscript(turns, 0);
    const middle = projectSpeakerTranscript(turns, 1);
    const last = projectSpeakerTranscript(turns, Number.MAX_SAFE_INTEGER);

    expect(first.mode).toBe("attributed");
    expect(middle.mode).toBe("attributed");
    expect(last.mode).toBe("attributed");
    if (first.mode !== "attributed" || middle.mode !== "attributed" || last.mode !== "attributed") {
      throw new Error("Expected attributed projections");
    }
    expect(first.turns).toHaveLength(speakerTranscriptPageSize);
    expect(middle.turns).toHaveLength(speakerTranscriptPageSize);
    expect(last.turns).toHaveLength(17);
    expect(last.index).toBe(3);
    expect(last.end).toBe(turns.length);
  });
});

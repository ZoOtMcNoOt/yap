import { expect, it, vi } from "vitest";
import { readAcceptedWordTimings } from "@/accepted-word-timings";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

const selected = {
  revision: 2, correctedText: "Café  opens!", requestId: "fixture", revisionPath: "/saved/2.json",
  sourceRevisionSha256: "a".repeat(64), correctedSha256: "b".repeat(64),
  sourceSha256: "c".repeat(64), terminologySnapshotSha256: "d".repeat(64),
};
const identity = {
  outputPath: "/saved/original.txt", revision: 2, acceptedRevisionSha256: "f".repeat(64),
  sourceRevisionSha256: selected.sourceRevisionSha256, correctedSha256: selected.correctedSha256,
};
const first = { text: "Café", sourceWordIndex: 1, startMs: 82, endMs: 103 };
const next = { text: "opens!", sourceWordIndex: 3, startMs: 490, endMs: 756 };
const timing = { status: "matched", words: [first, next] };

it("reads intervals for the exact displayed revision without sending edited text", async () => {
  invoke.mockResolvedValue({ ...identity, timing });
  await expect(readAcceptedWordTimings(identity.outputPath, selected, identity.acceptedRevisionSha256)).resolves.toEqual(timing);
  expect(invoke).toHaveBeenLastCalledWith("read_accepted_word_timings", identity);
});

it("refuses another owner, missing words, duplicate indices and invalid intervals", async () => {
  for (const receipt of [
    ...[timing, { status: "noUniqueMatch" }, { status: "noSourceWords" }].map(reply => ({ ...identity, acceptedRevisionSha256: "1".repeat(64), timing: reply })),
    { ...identity, revision: 1, timing }, { ...identity, acceptedRevisionSha256: "", timing },
    { ...identity, sourceRevisionSha256: "other", timing },
    { ...identity, outputPath: "/other", timing }, { ...identity, correctedSha256: "other", timing },
    ...[[], [next], [next, first], [first, {...next, startMs: 98}],
      [first, {...next, endMs: 490}], [first, {...next, sourceWordIndex: 1}],
      [first, {...next, sourceWordIndex: 16384}], [first, {...next, text: "invented"}],
    ].map(words => ({ ...identity, timing: { status: "matched", words } })),
  ]) {
    invoke.mockResolvedValue(receipt);
    await expect(readAcceptedWordTimings(identity.outputPath, selected, identity.acceptedRevisionSha256)).rejects.toThrow();
  }
});

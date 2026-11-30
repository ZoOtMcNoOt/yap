import { beforeEach, expect, it, vi } from "vitest";

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));
import { readAcceptedTranscriptCorrection, exportAcceptedTranscriptCorrection } from "@/transcript-correction";

const path = "/recordings/transcript.txt";
const receipt = (number = 2) => ({
  schemaVersion: 1, outputPath: path, sourceRevisionSha256: "a".repeat(64),
  sourceSha256: "b".repeat(64), revisionCount: 2, acceptedRevisionSha256: "f".repeat(64),
  acceptedRevision: {
    requestId: `accepted-${number}`, revision: number,
    sourceRevisionSha256: "a".repeat(64), sourceSha256: "b".repeat(64),
    terminologySnapshotSha256: "c".repeat(64), correctedSha256: "d".repeat(64),
    correctedText: "Reviewed café — 日本語🦀", revisionPath: `/saved/correction-${number}.json`,
  },
});

beforeEach(() => { invokeMock.mockReset(); });

it("opens latest by default and sends an explicit earlier revision without changing text", async () => {
  invokeMock.mockResolvedValue(receipt());
  expect(await readAcceptedTranscriptCorrection(path)).toEqual(receipt());
  expect(invokeMock).toHaveBeenLastCalledWith("read_accepted_transcript_correction", {outputPath: path, revision: null});
  invokeMock.mockResolvedValue(receipt(1));
  expect(await readAcceptedTranscriptCorrection(path, 1)).toEqual(receipt(1));
  expect(invokeMock).toHaveBeenLastCalledWith("read_accepted_transcript_correction", {outputPath: path, revision: 1});
});

it("rejects a substituted revision, source, count or malformed accepted record", async () => {
  for (const value of [
    {...receipt(1), acceptedRevisionSha256: null},
    receipt(2), {...receipt(1), outputPath: "/another/transcript.txt"},
    ...[-1, 0, 1, 65, true, undefined].map(revisionCount => ({...receipt(2), revisionCount})),
    {...receipt(1), acceptedRevision: {...receipt(1).acceptedRevision, sourceSha256: "e".repeat(64)}},
    {...receipt(1), acceptedRevision: null},
  ]) {
    invokeMock.mockResolvedValue(value);
    await expect(readAcceptedTranscriptCorrection(path, 1)).rejects.toThrow();
  }
});

it("empty history remains usable but invalid or missing explicit selections are refused", async () => {
  invokeMock.mockResolvedValue({...receipt(), revisionCount: 0, acceptedRevision: null, acceptedRevisionSha256: null});
  expect((await readAcceptedTranscriptCorrection(path)).acceptedRevision).toBeNull();
  await expect(readAcceptedTranscriptCorrection(path, 1)).rejects.toThrow();
  invokeMock.mockClear();
  for (const revision of [0, -1, 65, 1.5, Number.NaN]) {
    await expect(readAcceptedTranscriptCorrection(path, revision)).rejects.toThrow();
  }
  expect(invokeMock).not.toHaveBeenCalled();
});

it("exports only the selected earlier revision and rejects a substituted saved receipt", async () => {
  const selected = receipt(1).acceptedRevision;
  const selection = { format: "text" as const, acceptedRevisionSha256: "f".repeat(64) };
  invokeMock.mockResolvedValue({status: "saved", path: "/review/earlier.txt", revision: 1, correctedSha256: selected.correctedSha256, acceptedRevisionSha256: selection.acceptedRevisionSha256});
  expect((await exportAcceptedTranscriptCorrection(path, selected, selection)).status).toBe("saved");
  expect(invokeMock).toHaveBeenLastCalledWith("export_accepted_transcript_correction", {outputPath: path, revision: 1, correctedSha256: selected.correctedSha256, acceptedRevisionSha256: selection.acceptedRevisionSha256});
  invokeMock.mockResolvedValue({status: "saved", path: "/review/latest.txt", revision: 2, correctedSha256: selected.correctedSha256, acceptedRevisionSha256: selection.acceptedRevisionSha256});
  await expect(exportAcceptedTranscriptCorrection(path, selected, selection)).rejects.toThrow("did not match");
  invokeMock.mockResolvedValue({status: "saved", path: "  ", revision: 1, correctedSha256: selected.correctedSha256, acceptedRevisionSha256: selection.acceptedRevisionSha256});
  await expect(exportAcceptedTranscriptCorrection(path, selected, selection)).rejects.toThrow("did not match");
  invokeMock.mockResolvedValue({status: "saved", path: "/review/earlier.txt", revision: 1, correctedSha256: selected.correctedSha256, acceptedRevisionSha256: "1".repeat(64)});
  await expect(exportAcceptedTranscriptCorrection(path, selected, selection)).rejects.toThrow("did not match");
});

it.each(["wordTimings", "backup"] as const)("binds %s receipts to the selected file and format", async (format) => {
  const selected = receipt(1).acceptedRevision;
  const selection = { format, acceptedRevisionSha256: "f".repeat(64) };
  const saved = {
    ...selection, status: "saved", revision: 1, path: "/review/words.json",
    sourceRevisionSha256: selected.sourceRevisionSha256, correctedSha256: selected.correctedSha256,
  };
  invokeMock.mockResolvedValue(saved);
  await expect(exportAcceptedTranscriptCorrection(path, selected, selection)).resolves.toEqual(saved);
  expect(invokeMock).toHaveBeenLastCalledWith("export_accepted_revision_json", {
    outputPath: path, selection: { ...selection, revision: 1, sourceRevisionSha256: selected.sourceRevisionSha256, correctedSha256: selected.correctedSha256 },
  });
  for (const wrong of [{ format: undefined }, { acceptedRevisionSha256: undefined }, { sourceRevisionSha256: undefined }, { sourceRevisionSha256: "wrong" }, { correctedSha256: "wrong" }, { revision: 2 }]) {
    invokeMock.mockResolvedValue({ ...saved, ...wrong });
    await expect(exportAcceptedTranscriptCorrection(path, selected, selection)).rejects.toThrow("Check the selected destination");
  }
});

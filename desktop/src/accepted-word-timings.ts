import { invoke } from "@tauri-apps/api/core";
import type { PublishedTranscriptCorrection } from "@/transcript-correction";

type TimedWord = Readonly<{
  text: string;
  sourceWordIndex: number;
  startMs: number;
  endMs: number;
}>;

export type AcceptedWordTiming =
  | { status: "matched"; words: TimedWord[] }
  | { status: "noSourceWords" | "noUniqueMatch" };

export async function readAcceptedWordTimings(
  outputPath: string,
  revision: PublishedTranscriptCorrection,
  acceptedRevisionSha256: string,
): Promise<AcceptedWordTiming> {
  const request = {
    outputPath,
    acceptedRevisionSha256,
    revision: revision.revision,
    correctedSha256: revision.correctedSha256,
    sourceRevisionSha256: revision.sourceRevisionSha256,
  };
  const result = await invoke<typeof request & { timing: AcceptedWordTiming }>(
    "read_accepted_word_timings",
    request,
  );
  if (
    !result || result.outputPath !== outputPath ||
    !/^[0-9a-f]{64}$/.test(acceptedRevisionSha256) ||
    result.acceptedRevisionSha256 !== acceptedRevisionSha256 ||
    result.revision !== request.revision ||
    result.sourceRevisionSha256 !== request.sourceRevisionSha256 ||
    result.correctedSha256 !== request.correctedSha256 || !result.timing
  ) throw new Error("Word timings did not match this saved revision.");
  const timing = result.timing;
  if (timing.status === "noSourceWords" || timing.status === "noUniqueMatch") return timing;

  const tokens = revision.correctedText.match(/[^\p{White_Space}]+/gu) ?? [];
  let lastIndex = -1;
  let lastEnd = 0;
  if (
    timing.status !== "matched" || !Array.isArray(timing.words) ||
    timing.words.length === 0 || timing.words.length > 16_384 ||
    timing.words.length !== tokens.length ||
    !timing.words.every((word, i) => {
      if (!word || word.text !== tokens[i] ||
        !Number.isSafeInteger(word.sourceWordIndex) || word.sourceWordIndex <= lastIndex ||
        word.sourceWordIndex >= 16_384 ||
        !Number.isSafeInteger(word.startMs) || word.startMs < lastEnd ||
        !Number.isSafeInteger(word.endMs) || word.endMs <= word.startMs
      ) return false;
      lastIndex = word.sourceWordIndex;
      lastEnd = word.endMs;
      return true;
    })
  ) throw new Error("The word timing intervals did not match this saved revision.");
  return timing;
}

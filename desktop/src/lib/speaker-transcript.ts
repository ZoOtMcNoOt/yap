import { formatElapsed } from "@/lib/display-format";

export type SpeakerTranscriptTurn = {
  turnId: string;
  speakerId: string | null;
  startMs: number;
  endMs: number;
  text: string;
  overlapGroupId?: string;
};

export function isSpeakerTranscriptTurn(value: unknown): value is SpeakerTranscriptTurn {
  if (!value || typeof value !== "object") return false;
  const turn = value as Record<string, unknown>;
  return typeof turn.turnId === "string"
    && /^turn-\d{6}$/.test(turn.turnId)
    && (turn.speakerId === null
      || (typeof turn.speakerId === "string"
        && /^speaker-(?:[1-9]|[1-5][0-9]|6[0-4])$/.test(turn.speakerId)))
    && Number.isSafeInteger(turn.startMs)
    && Number.isSafeInteger(turn.endMs)
    && Number(turn.startMs) >= 0
    && Number(turn.endMs) > Number(turn.startMs)
    && typeof turn.text === "string"
    && turn.text.length > 0
    && (turn.overlapGroupId === undefined || typeof turn.overlapGroupId === "string");
}

export const speakerTranscriptPageSize = 200;

export type SpeakerTurnMatch = {
  turn: SpeakerTranscriptTurn;
  page: number;
  start: number;
  end: number;
};

export function speakerTurnAtPassage(
  text: string,
  turns: SpeakerTranscriptTurn[],
  match: { start: number; end: number },
): SpeakerTurnMatch | undefined {
  // The published turn text and the plain transcript can differ. Only align a
  // passage if every turn matches the original in order, apart from separators.
  let offset = 0;
  let found: SpeakerTurnMatch | undefined;
  for (const [index, turn] of turns.entries()) {
    while (offset < text.length && /\s/.test(text[offset])) offset++;
    if (!text.startsWith(turn.text, offset)) return;
    const end = offset + turn.text.length;
    if (match.start >= offset && match.end <= end) {
      found = {
        turn,
        page: Math.floor(index / speakerTranscriptPageSize),
        start: match.start - offset,
        end: match.end - offset,
      };
    }
    offset = end;
  }
  return !text.slice(offset).trim() ? found : undefined;
}

export type SpeakerTranscriptPage = {
  end: number;
  index: number;
  pageCount: number;
  start: number;
  turns: SpeakerTranscriptTurn[];
};

export type SpeakerTranscriptProjection =
  | { mode: "plain" }
  | ({ mode: "attributed" } & SpeakerTranscriptPage);

export function projectSpeakerTranscript(
  turns: SpeakerTranscriptTurn[],
  requestedIndex: number,
): SpeakerTranscriptProjection {
  const firstSpeakerId = turns[0]?.speakerId;
  if (firstSpeakerId && turns.every(({ speakerId }) => speakerId === firstSpeakerId)) {
    return { mode: "plain" };
  }

  const pageCount = Math.max(1, Math.ceil(turns.length / speakerTranscriptPageSize));
  const index = Math.min(Math.max(0, requestedIndex), pageCount - 1);
  const start = index * speakerTranscriptPageSize;
  const end = Math.min(turns.length, start + speakerTranscriptPageSize);
  return {
    end,
    index,
    mode: "attributed",
    pageCount,
    start,
    turns: turns.slice(start, end),
  };
}

export function speakerTimestampLabel(milliseconds: number) {
  const second = formatElapsed(Math.floor(milliseconds / 1000));
  const fraction = String(milliseconds % 1000).padStart(3, "0").replace(/0+$/, "");
  return fraction ? `${second}.${fraction}` : second;
}

export function speakerTurnEndLabel(turn: SpeakerTranscriptTurn) {
  // Match the whole-second player clock unless a fractional start or a short turn needs both precise boundaries.
  return turn.startMs % 1000 !== 0 || turn.endMs - turn.startMs < 1000
    ? speakerTimestampLabel(turn.endMs)
    : formatElapsed(Math.floor(turn.endMs / 1000));
}

export function speakerTranscriptSpeakerLabel(speakerId: string | null): string {
  return speakerId ? `Speaker ${speakerId.slice("speaker-".length)}` : "Unknown speaker";
}

export type SpeakerPlaybackTimeline = { sourceResultSha256: string; durationSamples: number; verifiedPlaybackPath: string };

export type SpeakerTranscriptDetailState =
  | { status: "unavailable" }
  | { status: "loading" }
  | { message: string; status: "error" }
  | { status: "invalidated"; message: string; hadTurns: boolean }
  | {
      identity: { origin: "remote"; sessionId: string; outputPath: string };
      canChoosePlaybackFile?: boolean;
      playbackFileFormat?: "flac" | "wav";
      sourceResultSha256: string;
      status: "ready";
      turns: SpeakerTranscriptTurn[];
    };

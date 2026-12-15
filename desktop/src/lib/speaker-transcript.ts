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

type OverlapGroup = {
  latestEnd: number;
  ranges: { startMs: number; endMs: number }[];
  cursor: number;
};

function speakerOverlapLabels(turns: SpeakerTranscriptTurn[], page: SpeakerTranscriptTurn[]) {
  const groups = new Map<string, OverlapGroup>();
  for (const { overlapGroupId } of page) {
    if (overlapGroupId) groups.set(overlapGroupId, { latestEnd: 0, ranges: [], cursor: 0 });
  }
  if (!groups.size) return [];

  // Native turns are ordered by start time. A group can span pages and contain
  // gaps in overlap. Each arriving turn overlaps until it or the last active turn ends.
  for (const { overlapGroupId, startMs, endMs } of turns) {
    const group = overlapGroupId && groups.get(overlapGroupId);
    if (!group) continue;
    if (startMs < group.latestEnd) {
      const end = Math.min(endMs, group.latestEnd);
      const last = group.ranges[group.ranges.length - 1];
      if (last && startMs <= last.endMs) last.endMs = Math.max(last.endMs, end);
      else group.ranges.push({ startMs, endMs: end });
    }
    group.latestEnd = Math.max(group.latestEnd, endMs);
  }

  return page.map(({ overlapGroupId, startMs, endMs }) => {
    const group = overlapGroupId && groups.get(overlapGroupId);
    if (!group) return;
    const { ranges } = group;
    while (group.cursor < ranges.length && ranges[group.cursor].endMs <= startMs) group.cursor++;
    let end = group.cursor;
    while (end < ranges.length && ranges[end].startMs < endMs) end++;
    if (end === group.cursor) return;

    const shown = ranges.slice(group.cursor, Math.min(end, group.cursor + 2)).map(range =>
      `${speakerTimestampLabel(Math.max(startMs, range.startMs))}–${speakerTimestampLabel(Math.min(endMs, range.endMs))}`);
    const more = end - group.cursor - shown.length;
    return `Overlap ${shown.join(", ")}${more ? ` and ${more} more` : ""}`;
  });
}

export type SpeakerTranscriptPage = {
  overlapLabels: (string | undefined)[];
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
  if (firstSpeakerId && turns.every(turn => turn.speakerId === firstSpeakerId && !turn.overlapGroupId)) {
    return { mode: "plain" };
  }

  const pageCount = Math.max(1, Math.ceil(turns.length / speakerTranscriptPageSize));
  const index = Math.min(Math.max(0, requestedIndex), pageCount - 1);
  const start = index * speakerTranscriptPageSize;
  const end = Math.min(turns.length, start + speakerTranscriptPageSize);
  const page = turns.slice(start, end);
  return {
    end,
    index,
    mode: "attributed",
    pageCount,
    start,
    turns: page,
    overlapLabels: speakerOverlapLabels(turns, page),
  };
}

export function speakerTimestampLabel(milliseconds: number) {
  const second = formatElapsed(Math.floor(milliseconds / 1000));
  const fraction = String(milliseconds % 1000).padStart(3, "0").replace(/0+$/, "");
  return fraction ? `${second}.${fraction}` : second;
}

export function speakerTurnEndLabel(turn: SpeakerTranscriptTurn) {
  // Match the whole-second player clock unless rounding would obscure a short turn, fractional start or overlap.
  return turn.overlapGroupId || turn.startMs % 1000 !== 0 || turn.endMs - turn.startMs < 1000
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

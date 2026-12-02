import { useCallback, useEffect, useState } from "react";

import { loadHistorySpeakerTranscript } from "@/history-catalog";
import type { TranscriptHistoryEntry } from "@/history-model";
import type { SpeakerTranscriptDetailState } from "@/lib/speaker-transcript";

const unavailableSpeakerTranscript: SpeakerTranscriptDetailState = { status: "unavailable" };
const loadingSpeakerTranscript: SpeakerTranscriptDetailState = { status: "loading" };

type IdentityBoundSpeakerTranscript = {
  detail: SpeakerTranscriptDetailState;
  identity: string;
  attempt: number;
};

export function useHistorySpeakerTranscript(entry?: TranscriptHistoryEntry) {
  const [loaded, setLoaded] = useState<IdentityBoundSpeakerTranscript>();
  const [attempt, setAttempt] = useState(0);
  const refresh = useCallback(() => setAttempt((current) => current + 1), []);
  const sessionId = entry?.speakerTranscriptAvailable ? entry.sessionId : undefined;
  const outputPath = entry?.speakerTranscriptAvailable ? entry.outputPath : undefined;
  const identity = sessionId && outputPath
    ? `${sessionId}\0${outputPath}`
    : undefined;

  useEffect(() => {
    if (!identity || !sessionId || !outputPath) {
      setLoaded(undefined);
      return;
    }

    let current = true;
    const source = { origin: "remote" as const, outputPath, sessionId };
    void loadHistorySpeakerTranscript(source).then(
      (loaded) => {
        if (!current) return;
        setLoaded({
          detail: {
            identity: source,
            canChoosePlaybackFile: loaded.canChoosePlaybackFile === true,
            playbackFileFormat: loaded.playbackFileFormat,
            sourceResultSha256: loaded.sourceResultSha256,
            status: "ready",
            turns: loaded.turns,
          },
          identity,
          attempt,
        });
      },
      (error: unknown) => {
        if (!current) return;
        setLoaded({
          detail: {
            message: error instanceof Error ? error.message : "Speaker transcript could not be loaded.",
            status: "error",
          },
          identity,
          attempt,
        });
      },
    );
    return () => {
      current = false;
    };
  }, [attempt, identity, outputPath, sessionId]);

  function invalidate(message: string) {
    setLoaded(current => {
      if (!current || current.identity !== identity || current.attempt !== attempt || current.detail.status !== "ready") return current;
      return { ...current, detail: { status: "invalidated", message, hadTurns: current.detail.turns.length > 0 } };
    });
  }

  if (!identity) return { detail: unavailableSpeakerTranscript, refresh, invalidate };
  const detail = loaded?.identity === identity && loaded.attempt === attempt
    ? loaded.detail
    : loadingSpeakerTranscript;
  return { detail, refresh, invalidate };
}

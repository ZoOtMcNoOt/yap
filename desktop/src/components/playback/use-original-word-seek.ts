import { invoke } from "@tauri-apps/api/core";
import { useLayoutEffect, useRef, useState } from "react";

import type { NativeHistoryIdentity } from "@/history-catalog";
import { speakerTimestampLabel, type SpeakerPlaybackTimeline } from "@/lib/speaker-transcript";

export type OriginalWordSource = { identity: NativeHistoryIdentity; sourceResultSha256: string };
export type OriginalPlaybackRequest = "requested" | "unavailable" | OriginalWordSource;
type Position = {
  sourceResultSha256: string;
  verifiedPlaybackPath: string;
  word: string;
  wordIndex: number;
  startSample: number;
  endSample: number;
  durationSamples: number;
};

async function verify(source: OriginalWordSource, admission: string, wordIndex: number, word: string) {
  const position = await invoke<Position | null>("history_original_word_position", {
    ...source, playbackPath: admission, wordIndex,
  }).catch(() => null);
  if (!position || position.verifiedPlaybackPath !== admission
    || position.sourceResultSha256 !== source.sourceResultSha256
    || position.wordIndex !== wordIndex || position.word !== word
    || ![position.startSample, position.endSample, position.durationSamples].every(Number.isSafeInteger)
    || position.startSample < 0 || position.startSample >= position.endSample
    || position.endSample > position.durationSamples) return null;
  return position;
}

export function useOriginalWordSeek(
  source: OriginalWordSource | undefined, timeline: SpeakerPlaybackTimeline | undefined,
  publishedText: string | undefined, audio: HTMLAudioElement | null,
  onLost: (path: string, audio: HTMLAudioElement) => void, onPositioned: () => void,
) {
  // The published text file ends in LF. Its aligned final word does not.
  const text = publishedText?.endsWith("\n") ? publishedText.slice(0, -1) : publishedText;
  const path = timeline?.verifiedPlaybackPath;
  const [notice, setNotice] = useState("");
  const request = useRef(0);
  const pending = useRef<HTMLButtonElement | null>(null);

  useLayoutEffect(() => {
    setNotice("");
    return () => { request.current++; pending.current = null; };
  }, [source, timeline, text, audio]);

  function cancel() {
    request.current++;
    pending.current = null;
    setNotice("");
  }

  async function seek(offset: number, button: HTMLButtonElement) {
    if (!source || !timeline || !path || !text || !audio || audio.currentSrc !== path || pending.current === button) return;
    pending.current = button;
    // Published aligned words render as the exact transcript joined by single spaces.
    const start = text.lastIndexOf(" ", offset - 1) + 1;
    const index = text.slice(0, start).split(" ").length - 1;
    const word = text.slice(start).split(" ", 1)[0];
    const attempt = ++request.current;
    setNotice("Checking the original recording…");
    const position = await verify(source, path, index, word);
    if (request.current !== attempt) return;
    pending.current = null;
    setNotice("");
    if (!audio.isConnected || audio.currentSrc !== path || !button.isConnected
      || button.closest("[hidden], [inert], [aria-hidden='true']")) return;
    if (!position || position.durationSamples !== timeline.durationSamples) {
      audio.pause();
      if (document.activeElement === button) button.parentElement?.querySelector("input")?.focus();
      onLost(path, audio);
      return;
    }
    const seconds = position.startSample / 16_000;
    if (!audio.error && seconds < audio.duration) {
      for (let i = 0; i < audio.seekable.length; i++) {
        if (seconds < audio.seekable.start(i) || seconds >= audio.seekable.end(i)) continue;
        try {
          audio.pause();
          audio.currentTime = seconds;
          if (document.activeElement === button) onPositioned();
          setNotice(`Positioned at “${word}” · ${speakerTimestampLabel(position.startSample / 16)}. Press Play to listen.`);
          return;
        } catch {
          break;
        }
      }
    }
    setNotice("This passage is not ready to play. Try again.");
  }

  return {
    cancel,
    seek: source && path && audio && text ? seek : undefined,
    notice: notice || "Find a phrase, then choose Go to audio to hear the original words.",
  };
}

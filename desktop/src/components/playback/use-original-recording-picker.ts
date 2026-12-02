import { invoke } from "@tauri-apps/api/core";
import { useCallback, useLayoutEffect, useRef, useState } from "react";

import { isVerifiedSpeakerPlaybackPath, releaseRecordingPlaybackPath } from "@/lib/playback-admission";
import type { SpeakerPlaybackTimeline, SpeakerTranscriptDetailState } from "@/lib/speaker-transcript";

type SpeakerSource = Extract<SpeakerTranscriptDetailState, { status: "ready" }>;
type PickerReply = { status: "ready"; timeline: SpeakerPlaybackTimeline }
  | { status: "cancelled" | "mismatch" | "unavailable" };
type PickerState = { status: "ready"; timeline: SpeakerPlaybackTimeline; focusTransport: boolean }
  | { status: "idle" | "pending" | "mismatch" | "unavailable" | "lost" | "failed" };
type Review = { source: SpeakerSource; pending: boolean; owned?: string };

function release(path: string) {
  void releaseRecordingPlaybackPath(path).catch(() => undefined);
}

export function useOriginalRecordingPicker(source: SpeakerSource | undefined) {
  const review = useRef<Review | undefined>(undefined);
  const [state, setState] = useState<PickerState>({ status: "idle" });

  useLayoutEffect(() => {
    setState({ status: "idle" });
    if (!source) return;
    const owner: Review = { source, pending: false };
    review.current = owner;
    return () => {
      review.current = undefined;
      if (owner.owned) release(owner.owned);
    };
  }, [source]);

  async function choose(button: HTMLButtonElement) {
    const owner = review.current;
    if (!owner || owner.source !== source || owner.pending || owner.owned) return;
    owner.pending = true;
    setState({ status: "pending" });
    const hadFocus = document.activeElement === button;
    let reply: PickerReply;
    try {
      reply = await invoke<PickerReply>("history_choose_speaker_playback", {
        identity: owner.source.identity, sourceResultSha256: owner.source.sourceResultSha256,
      });
    } catch {
      owner.pending = false;
      if (review.current === owner) setState({ status: "failed" });
      return;
    }
    owner.pending = false;
    const timeline = reply?.status === "ready" ? reply.timeline : undefined;
    const path = timeline?.verifiedPlaybackPath;
    const protectedUrl = typeof path === "string" && isVerifiedSpeakerPlaybackPath(path) ? path : undefined;
    if (review.current !== owner) {
      if (protectedUrl) release(protectedUrl);
      return;
    }
    const restoreFocus = hadFocus && (document.activeElement === document.body || document.activeElement === button);
    if (protectedUrl && timeline?.sourceResultSha256 === owner.source.sourceResultSha256
      && Number.isSafeInteger(timeline.durationSamples) && timeline.durationSamples > 0) {
      owner.owned = protectedUrl;
      setState({ status: "ready", timeline, focusTransport: restoreFocus });
      return;
    }
    if (protectedUrl) release(protectedUrl);
    if (reply?.status === "cancelled" || reply?.status === "mismatch") {
      setState({ status: reply.status === "cancelled" ? "idle" : "mismatch" });
      if (restoreFocus) button.focus({ preventScroll: true });
    } else {
      if (restoreFocus) button.closest("section")?.querySelector<HTMLElement>('[role="status"]')?.focus({ preventScroll: true });
      setState({ status: "unavailable" });
    }
  }

  const lose = useCallback((path: string) => {
    const owner = review.current;
    if (!owner?.owned || owner.owned !== path) return;
    owner.owned = undefined;
    release(path);
    setState({ status: "lost" });
  }, []);

  const currentState: PickerState = source && review.current?.source === source ? state : { status: "idle" };
  return { state: currentState, choose, lose };
}

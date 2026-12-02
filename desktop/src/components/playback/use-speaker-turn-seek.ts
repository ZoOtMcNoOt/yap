import { invoke } from "@tauri-apps/api/core";
import { useLayoutEffect, useReducer, useRef, useState } from "react";

import { isRuntimePlaybackPath } from "@/lib/playback-admission";
import { speakerTurnStartLabel, type SpeakerTranscriptDetailState } from "@/lib/speaker-transcript";

type SpeakerSource = Extract<SpeakerTranscriptDetailState, { status: "ready" }>;
type Timeline = { sourceResultSha256: string; durationSamples: number; verifiedPlaybackPath: string };
type Binding = { audio: HTMLAudioElement; source: SpeakerSource; admission: string; timeline: Timeline };

function ready(audio: HTMLAudioElement, path: string) {
  return audio.isConnected && audio.currentSrc === path && !audio.error
    && audio.readyState >= HTMLMediaElement.HAVE_METADATA && Number.isFinite(audio.duration) && audio.duration > 0;
}

function withinTimeline(startMs: number, { audio, timeline }: Binding) {
  const seconds = startMs / 1000;
  if (!Number.isSafeInteger(startMs) || startMs < 0 || startMs * 16 >= timeline.durationSamples
    || seconds >= audio.duration) return false;
  const ranges = audio.seekable;
  for (let index = 0; index < ranges.length; index++) {
    if (seconds >= ranges.start(index) && seconds < ranges.end(index)) return true;
  }
  return false;
}

async function verify(source: SpeakerSource, playbackPath: string, verifiedPath: string) {
  const timeline = await invoke<Timeline | null>("history_speaker_playback_timeline", {
    identity: source.identity, playbackPath, sourceResultSha256: source.sourceResultSha256,
  }).catch(() => null);
  if (timeline?.verifiedPlaybackPath === verifiedPath && timeline.sourceResultSha256 === source.sourceResultSha256
    && Number.isSafeInteger(timeline.durationSamples) && timeline.durationSamples > 0) return timeline;
}

export function useSpeakerTurnSeek(
  audio: HTMLAudioElement | null, source: SpeakerSource | undefined, admission: string | undefined, page: number,
) {
  const [binding, setBinding] = useState<Binding>();
  const [notice, setNotice] = useState("");
  const request = useRef(0);
  const [, refreshRanges] = useReducer((value: number) => value + 1, 0);

  useLayoutEffect(() => {
    setNotice("");
    return () => { request.current++; };
  }, [admission, audio, source, page]);

  useLayoutEffect(() => {
    setBinding(undefined);
    if (!audio || !source || !admission || !isRuntimePlaybackPath(admission)) return;
    // The native grant must identify the protected route on this same loopback lease.
    const verifiedUrl = new URL(admission);
    verifiedUrl.pathname = verifiedUrl.pathname.replace("/media/", "/verified-media/");
    const path = audio.currentSrc;
    if ((path !== admission && path !== verifiedUrl.href) || !ready(audio, path)) return;
    let current = true;
    void verify(source, path, verifiedUrl.href).then(timeline => {
      if (current && timeline && ready(audio, path)) setBinding({ audio, source, admission, timeline });
    });
    audio.addEventListener("progress", refreshRanges);
    audio.addEventListener("canplay", refreshRanges);
    return () => {
      current = false;
      audio.removeEventListener("progress", refreshRanges);
      audio.removeEventListener("canplay", refreshRanges);
    };
  }, [admission, audio, source]);

  const active = binding?.audio === audio && binding?.source === source && binding?.admission === admission ? binding : undefined;
  function canSeek(startMs: number) {
    return Boolean(active && ready(active.audio, active.timeline.verifiedPlaybackPath) && withinTimeline(startMs, active));
  }

  function cancelPendingSeek() {
    request.current++;
    setNotice("");
  }

  async function seek(startMs: number, button: HTMLButtonElement) {
    if (!active || !canSeek(startMs)) return;
    const attempt = ++request.current;
    const path = active.timeline.verifiedPlaybackPath;
    const confirmed = await verify(active.source, path, path);
    if (request.current !== attempt || !button.isConnected
      || button.closest("[hidden], [inert], [aria-hidden='true']")) return;
    if (confirmed?.durationSamples === active.timeline.durationSamples && canSeek(startMs)) {
      try {
        active.audio.currentTime = startMs / 1000;
        setNotice(`Playback position set to ${speakerTurnStartLabel(startMs)}.`);
        return;
      } catch {
        // An unloaded media element can lose its seekable range between the check and assignment.
      }
    }
    if (document.activeElement === button) button.closest("section")?.focus({ preventScroll: true });
    setBinding(undefined);
    setNotice("This recording position is no longer available.");
  }

  return { verifiedPlaybackPath: active?.timeline.verifiedPlaybackPath, canSeek, seek, cancelPendingSeek, notice };
}

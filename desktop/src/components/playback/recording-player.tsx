import { isTauri } from "@tauri-apps/api/core";
import { ArrowClockwise } from "@phosphor-icons/react/ArrowClockwise";
import { DownloadSimple } from "@phosphor-icons/react/DownloadSimple";
import { FileAudio } from "@phosphor-icons/react/FileAudio";
import { FolderOpen } from "@phosphor-icons/react/FolderOpen";
import { Pause } from "@phosphor-icons/react/Pause";
import { Play } from "@phosphor-icons/react/Play";
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";

import { roundedMediaSecond, seekRatioFromBounds } from "@/components/playback/recording-seek";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { formatElapsed } from "@/lib/display-format";
import type { RecordingJobView } from "@/lib/recording-job";
import { cn } from "@/lib/utils";

type RecordingPlayerProps = {
  item: RecordingJobView;
  onOpen: (path: string) => void;
  onSaveAudio?: () => void;
  onReveal: (path: string) => void;
  onPlayReady?: (button: HTMLButtonElement | null) => void;
  onReadyAudio?: (element: HTMLAudioElement | null) => void;
  onManualTransport?: () => void;
  pickedPlaybackPath?: string;
  focusPlayButton?: boolean;
  onPickedUnavailable?: (path: string, audio: HTMLAudioElement) => void;
  variant?: "panel" | "modal";
};

export function RecordingPlayer({
  verifiedPlaybackPath,
  ...props
}: RecordingPlayerProps & { verifiedPlaybackPath?: string }) {
  const [recordingPath, setRecordingPath] = useState(props.pickedPlaybackPath ?? props.item.playbackPath);
  const usedTransport = useRef(false);
  const [focused, setFocused] = useState(false);

  useLayoutEffect(() => {
    // A verified URL starts with a fresh byte stream. Never replace a transport in use.
    if (verifiedPlaybackPath && !focused && !usedTransport.current) setRecordingPath(verifiedPlaybackPath);
  }, [focused, verifiedPlaybackPath]);

  return (
    <RecordingTransport
      {...props}
      key={recordingPath}
      recordingPath={recordingPath}
      onFocusChange={setFocused}
      onInteract={() => { usedTransport.current = true; }}
    />
  );
}

function RecordingTransport({
  item, onOpen, onSaveAudio, onReveal, onReadyAudio, onPlayReady, onManualTransport, onInteract, onFocusChange, recordingPath,
  pickedPlaybackPath, focusPlayButton, onPickedUnavailable, variant = "panel",
}: RecordingPlayerProps & { onInteract: () => void; onFocusChange: (focused: boolean) => void; recordingPath?: string }) {
  const displayedSecondRef = useRef(0);
  const dragPointerIdRef = useRef<number | undefined>(undefined);
  const audioRef = useRef<HTMLAudioElement>(null);
  const playButton = useRef<HTMLButtonElement>(null);
  const lightweightTrackRef = useRef<HTMLDivElement>(null);
  const errorId = useId();
  const [currentSeconds, setCurrentSeconds] = useState(0);
  const [progressSeconds, setProgressSeconds] = useState(0);
  const [durationSeconds, setDurationSeconds] = useState<number>();
  const [failed, setFailed] = useState(false);
  const [transport, setTransport] = useState<"paused" | "waiting" | "playing" | "ended">("paused");
  const playing = transport === "playing" || transport === "waiting";
  const sourcePath = pickedPlaybackPath ? undefined : item.sourcePath;
  const waveformMode = durationSeconds === undefined ? "pending" : "lightweight";
  const playbackStatus = failed ? "Playback unavailable"
    : durationSeconds === undefined || transport === "waiting" ? "Loading audio"
    : transport === "ended" ? "Finished"
    : playing ? "Playing" : "Paused";
  const playbackAction = failed ? "Retry playback of" : playing ? "Pause recording" : "Play recording";
  const canSeek = !failed && durationSeconds !== undefined && durationSeconds > 0;

  useLayoutEffect(() => {
    const audio = audioRef.current;
    if (!canSeek || !audio || !onReadyAudio) return;
    onReadyAudio(audio);
    return () => onReadyAudio(null);
  }, [canSeek, durationSeconds, onReadyAudio]);

  useLayoutEffect(() => {
    if (!canSeek || !onPlayReady) return;
    onPlayReady(playButton.current);
    return () => onPlayReady(null);
  }, [canSeek, onPlayReady]);

  useLayoutEffect(() => {
    if (focusPlayButton) playButton.current?.focus({ preventScroll: true });
  }, [focusPlayButton]);

  if (!isTauri()) return null;
  const saveCopy = onSaveAudio && (
    <Button onClick={onSaveAudio} size="sm" type="button" variant="outline">
      <DownloadSimple data-icon="inline-start" />
      Save WAV copy…
    </Button>
  );
  if (!recordingPath || (!sourcePath && !pickedPlaybackPath)) {
    return saveCopy ? <section aria-label="Recording actions" className="border-b px-5 py-3 sm:px-8">{saveCopy}</section> : null;
  }

  function setDisplaySeconds(seconds: number) {
    const wholeSeconds = Math.floor(seconds);
    if (displayedSecondRef.current === wholeSeconds) return;
    displayedSecondRef.current = wholeSeconds;
    setCurrentSeconds(wholeSeconds);
  }

  function syncMediaDuration() {
    const duration = audioRef.current?.duration;
    if (duration && Number.isFinite(duration)) {
      setDurationSeconds(duration);
    }
  }

  function syncMediaTime() {
    const currentTime = audioRef.current?.currentTime;
    if (currentTime !== undefined && Number.isFinite(currentTime)) {
      setProgressSeconds(currentTime);
      setDisplaySeconds(currentTime);
    }
  }

  function seekToRatio(ratio: number) {
    const audio = audioRef.current;
    const duration = durationSeconds ?? audio?.duration;
    if (!duration || !Number.isFinite(duration)) return;

    onInteract();
    onManualTransport?.();
    const nextSeconds = Math.max(0, Math.min(duration, ratio * duration));
    if (audio) audio.currentTime = nextSeconds;
    setProgressSeconds(nextSeconds);
    setDisplaySeconds(nextSeconds);
  }

  function seekBy(deltaSeconds: number) {
    const audio = audioRef.current;
    const duration = durationSeconds ?? audio?.duration;
    const currentTime = audio?.currentTime;
    if (currentTime === undefined || !duration || !Number.isFinite(duration)) return;
    seekToRatio((currentTime + deltaSeconds) / duration);
  }

  function seekFromPointer(event: ReactPointerEvent<HTMLDivElement>) {
    if (!canSeek) return;
    const track = lightweightTrackRef.current;
    const ratio = seekRatioFromBounds(
      event.clientX,
      (track ?? event.currentTarget).getBoundingClientRect(),
    );
    if (ratio !== undefined) seekToRatio(ratio);
  }

  function finishPointerSeek(event: ReactPointerEvent<HTMLDivElement>) {
    if (dragPointerIdRef.current !== event.pointerId) return;
    dragPointerIdRef.current = undefined;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }

  function togglePlayback() {
    onInteract();
    onManualTransport?.();
    const audio = audioRef.current;
    if (!audio) {
      setFailed(true);
      return;
    }
    if (failed || audio.paused) {
      setFailed(false);
      if (audio.error) {
        setDurationSeconds(undefined);
        setProgressSeconds(0);
        setDisplaySeconds(0);
        audio.load();
      }
      void audio.play().catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setTransport("paused");
        setFailed(true);
      });
    } else {
      audio.pause();
    }
  }

  const lightweightProgress = durationSeconds
    ? Math.max(0, Math.min(100, (progressSeconds / durationSeconds) * 100))
    : 0;

  return (
    <section
      aria-label="Recording playback"
      onFocusCapture={() => onFocusChange(true)}
      onBlurCapture={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) onFocusChange(false);
      }}
      className={cn(
        "grid gap-2 border-b bg-card py-3",
        variant === "modal" ? "px-5 sm:px-8" : "px-4 sm:px-5",
      )}
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-64 items-center gap-3">
          <Button
            aria-describedby={failed ? errorId : undefined}
            ref={playButton}
            aria-label={`${playbackAction} ${item.name}`}
            onPointerDown={onInteract}
            onClick={togglePlayback}
            size="icon-lg"
            type="button"
            variant="secondary"
          >
            {failed ? <ArrowClockwise /> : playing ? <Pause /> : <Play className="translate-x-px" />}
          </Button>
          <div className="grid shrink-0 gap-0.5">
            <span className="text-sm font-medium">{playbackStatus}</span>
            <span className="text-xs tabular-nums text-muted-foreground">
              {formatElapsed(currentSeconds)}
              {durationSeconds !== undefined && ` / ${formatElapsed(roundedMediaSecond(durationSeconds))}`}
            </span>
          </div>
          <div
            aria-label={`Seek recording ${item.name}`}
            aria-disabled={!canSeek}
            aria-valuemax={roundedMediaSecond(durationSeconds)}
            aria-valuemin={0}
            aria-valuenow={Math.min(currentSeconds, roundedMediaSecond(durationSeconds))}
            aria-valuetext={`${formatElapsed(currentSeconds)}${durationSeconds === undefined ? "" : ` of ${formatElapsed(roundedMediaSecond(durationSeconds))}`}`}
            className="relative h-11 min-w-12 flex-1 cursor-pointer rounded-md outline-none ring-offset-background hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 aria-disabled:cursor-default [&>div]:pointer-events-none"
            data-waveform-mode={waveformMode}
            onKeyDown={(event) => {
              if (!canSeek) return;
              if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
                event.preventDefault();
                seekBy(-5);
              } else if (event.key === "ArrowRight" || event.key === "ArrowUp") {
                event.preventDefault();
                seekBy(5);
              } else if (event.key === "PageDown") {
                event.preventDefault();
                seekBy(-30);
              } else if (event.key === "PageUp") {
                event.preventDefault();
                seekBy(30);
              } else if (event.key === "Home") {
                event.preventDefault();
                seekToRatio(0);
              } else if (event.key === "End") {
                event.preventDefault();
                seekToRatio(1);
              }
            }}
            onPointerCancel={finishPointerSeek}
            onPointerDown={(event) => {
              if (!canSeek) return;
              dragPointerIdRef.current = event.pointerId;
              event.currentTarget.setPointerCapture(event.pointerId);
              seekFromPointer(event);
            }}
            onPointerMove={(event) => {
              if (dragPointerIdRef.current === event.pointerId) seekFromPointer(event);
            }}
            onPointerUp={(event) => {
              if (dragPointerIdRef.current === event.pointerId) seekFromPointer(event);
              finishPointerSeek(event);
            }}
            role="slider"
            tabIndex={canSeek ? 0 : -1}
          >
            <div
              className="pointer-events-none absolute inset-x-2 top-1/2 h-1 -translate-y-1/2 rounded-full bg-muted-foreground"
              data-testid="lightweight-seek-track"
              ref={lightweightTrackRef}
            >
              <div
                className="relative h-full rounded-full bg-primary transition-[width] duration-100 ease-linear motion-reduce:transition-none"
                style={{ width: waveformMode === "lightweight" ? `${lightweightProgress}%` : "0%" }}
              >
                {canSeek && <span className="absolute right-0 top-1/2 size-2.5 translate-x-1/2 -translate-y-1/2 rounded-full bg-primary" />}
              </div>
            </div>
          </div>
        </div>
        {sourcePath && (
          <ButtonGroup aria-label="Recording actions">
            {saveCopy}
            <Button
              aria-label={`Open recording ${item.name}`}
              onClick={() => onOpen(sourcePath)}
              size="sm"
              type="button"
              variant="secondary"
            >
              <FileAudio data-icon="inline-start" />
              Open
            </Button>
            <Button
              aria-label={`Reveal recording ${item.name}`}
              onClick={() => onReveal(sourcePath)}
              size="sm"
              type="button"
              variant="ghost"
            >
              <FolderOpen data-icon="inline-start" />
              Reveal
            </Button>
          </ButtonGroup>
        )}
      </div>
      {failed ? (
        <p className="text-sm text-muted-foreground" id={errorId}>
          {sourcePath ? "Retry playback or open the recording from disk." : "Retry playback."}
        </p>
      ) : null}
      <audio
        aria-hidden="true"
        className="hidden"
        onDurationChange={syncMediaDuration}
        onEmptied={() => setDurationSeconds(undefined)}
        onSeeking={event => {
          onInteract();
          if (event.currentTarget.paused && !event.currentTarget.ended) setTransport("paused");
        }}
        onEnded={() => {
          setTransport("ended");
          syncMediaTime();
        }}
        onError={event => {
          if (pickedPlaybackPath) onPickedUnavailable?.(pickedPlaybackPath, event.currentTarget);
          setTransport("paused");
          setFailed(true);
        }}
        onLoadedMetadata={syncMediaDuration}
        onPause={event => setTransport(event.currentTarget.ended ? "ended" : "paused")}
        onPlay={() => { onInteract(); setTransport("waiting"); }}
        onPlaying={() => setTransport("playing")}
        onWaiting={event => { if (!event.currentTarget.paused) setTransport("waiting"); }}
        onTimeUpdate={syncMediaTime}
        preload="metadata"
        ref={audioRef}
        src={recordingPath}
      />
    </section>
  );
}

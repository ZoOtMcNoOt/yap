import type { useArchivistIngestion } from "@/components/archivist/use-archivist-ingestion";
import type { TranscriptReviewFailure } from "@/hooks/use-transcript-file-actions";
import type { TimedExportFormat } from "@/speaker-transcript-export";
import { Copy } from "@phosphor-icons/react/Copy";
import { DownloadSimple } from "@phosphor-icons/react/DownloadSimple";
import { FolderOpen } from "@phosphor-icons/react/FolderOpen";
import { FileText } from "@phosphor-icons/react/FileText";
import { Books } from "@phosphor-icons/react/Books";
import { Question as HelpCircle } from "@phosphor-icons/react/Question";
import { ArrowCounterClockwise as RotateCcw } from "@phosphor-icons/react/ArrowCounterClockwise";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Ref } from "react";

import { TranscriptReading, type TranscriptFindVisit } from "@/components/transcript-reading";
import { RecordingPlayer } from "@/components/playback/recording-player";
import { useOriginalRecordingPicker } from "@/components/playback/use-original-recording-picker";
import { useOriginalWordSeek, type OriginalPlaybackRequest } from "@/components/playback/use-original-word-seek";
import { useSpeakerTurnSeek } from "@/components/playback/use-speaker-turn-seek";
import { recordingActivityDescription, recordingActivityLabel, recordingRetryTime } from "@/components/playback/recording-status";
import { TranscriptResultSummaryLine } from "@/components/transcript-result-summary";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Kbd, KbdGroup } from "@/components/ui/kbd";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { formatElapsed } from "@/lib/display-format";
import {
  isRecordingActive,
  isRecordingFinished,
  queuedServerMessage,
  type RecordingJobView,
} from "@/lib/recording-job";
import { projectTranscriptText } from "@/lib/transcript-text";
import {
  projectSpeakerTranscript,
  speakerTranscriptSpeakerLabel,
  speakerTimestampLabel,
  speakerTurnEndLabel,
  type SpeakerTranscriptDetailState,
} from "@/lib/speaker-transcript";
import { cn } from "@/lib/utils";

const recordingPickerMessage = (format: "flac" | "wav" = "wav") => ({
  idle: `Choose the original ${format.toUpperCase()} to listen from a timestamp.`,
  pending: "Waiting for the original recording…",
  mismatch: `That file doesn’t match this transcript. Choose the original ${format.toUpperCase()}.`,
  retryable: "Couldn’t open the recording for playback. Try choosing the file again.",
  lost: `Playback is no longer available. Choose the original ${format.toUpperCase()} again.`,
  unavailable: "Speaker playback is unavailable for this saved transcript.",
});

const timedExportOptions = [
  {
    format: "json",
    label: "Export timed speakers",
    accessibleLabel: "Export timed speaker transcript",
    description: "Save original timed turns and anonymous speaker IDs as JSON.",
  },
  {
    format: "webvtt",
    label: "Export subtitles",
    accessibleLabel: "Export WebVTT subtitles",
    description: "Save original timed turns as a WebVTT subtitle track.",
  },
] as const;

export function TranscriptPanel({
  className,
  elapsedSeconds,
  exportBusy,
  exportError,
  failureRef,
  replacementAction,
  item,
  knowledgeStaging,
  languageLabelReview,
  onCopy,
  onCorrect,
  originalPlaybackRequest,
  onPlayReady,
  onOriginalPositioned,
  onExport,
  onExportTimed,
  speakerFailure,
  onOpen,
  onSaveAudio,
  onOpenHelp,
  onRetry,
  onReloadText,
  onReveal,
  running,
  searchQuery,
  findVisit,
  speakerTranscript,
  text,
  textError,
  variant = "panel",
}: {
  className?: string;
  elapsedSeconds: number;
  exportBusy?: boolean;
  exportError?: string;
  failureRef?: Ref<HTMLDivElement>;
  replacementAction?: { label: string; run: () => void };
  item?: RecordingJobView;
  knowledgeStaging?: ReturnType<typeof useArchivistIngestion>;
  languageLabelReview?: ReactNode;
  onCopy: (item: RecordingJobView) => void;
  originalPlaybackRequest?: OriginalPlaybackRequest;
  onOriginalPositioned?: () => void;
  onPlayReady?: (button: HTMLButtonElement | null) => void;
  onCorrect?: () => void;
  onExport?: (item: RecordingJobView) => void;
  onExportTimed?: (format: TimedExportFormat) => void;
  speakerFailure?: TranscriptReviewFailure;
  onOpen: (path: string) => void;
  onSaveAudio?: () => void;
  onOpenHelp?: () => void;
  onRetry: (id: string, opener: HTMLButtonElement) => void;
  onReloadText?: (path: string) => void;
  onReveal: (path: string) => void;
  running: boolean;
  searchQuery?: string;
  findVisit?: TranscriptFindVisit;
  speakerTranscript?: SpeakerTranscriptDetailState;
  text?: string;
  textError?: string;
  variant?: "panel" | "modal";
}) {
  const retryTime = recordingRetryTime(item);
  const modal = variant === "modal";
  const TranscriptArea = modal ? "div" : ScrollArea;
  const output = item?.outputPath;
  const isDone = isRecordingFinished(item?.status);
  const isRunning = item ? isRecordingActive(item.status) : false;
  const chooseSource = item?.requiresNewSource ? replacementAction : undefined;
  const isError = item?.status === "failed";
  const [speakerPageIndex, setSpeakerPageIndex] = useState(0);
  const firstTurnRef = useRef<HTMLElement>(null);
  const focusPageStart = useRef(false);
  const hasSeparateSpeakerTranscript = speakerTranscript?.status !== undefined
    && speakerTranscript.status !== "unavailable";
  const speakerTurns = speakerTranscript?.status === "ready" ? speakerTranscript.turns : undefined;
  const invalidated = speakerTranscript?.status === "invalidated";
  const showTimedActions = isDone && (invalidated || (speakerTranscript?.status === "ready" && onExportTimed));
  const hasSubtitleTurns = invalidated ? speakerTranscript.hadTurns : Boolean(speakerTurns?.length);
  const speakerProjection = useMemo(
    () => speakerTurns?.length ? projectSpeakerTranscript(speakerTurns, speakerPageIndex) : undefined,
    [speakerTurns, speakerPageIndex],
  );
  const speakerPage = speakerProjection?.mode === "attributed" ? speakerProjection : undefined;
  const transcriptText = projectTranscriptText(text);
  const [readyAudio, setReadyAudio] = useState<HTMLAudioElement | null>(null);
  const seekSource = speakerPage && transcriptText.state === "ready" && speakerTranscript?.status === "ready"
    && speakerTranscript.identity.outputPath === item?.outputPath ? speakerTranscript : undefined;
  const original = typeof originalPlaybackRequest === "object" ? originalPlaybackRequest : undefined;
  const pickerSource = original ?? (modal && !item?.playbackPath && seekSource?.canChoosePlaybackFile ? seekSource : undefined);
  const picker = useOriginalRecordingPicker(pickerSource);
  const picked = picker.state.status === "ready" ? picker.state : undefined;
  const playbackPath = picked?.timeline.verifiedPlaybackPath ?? item?.playbackPath;
  const wordNotice = useRef<HTMLParagraphElement>(null);
  const wordSeek = useOriginalWordSeek(
    original, picked?.timeline, !textError && transcriptText.state === "ready" ? transcriptText.text : undefined,
    readyAudio, picker.lose, () => {
      onOriginalPositioned?.();
      wordNotice.current?.scrollIntoView({ block: "start" });
    },
  );
  const turnSeek = useSpeakerTurnSeek(readyAudio, seekSource, playbackPath, speakerPageIndex, picked?.timeline, picker.lose);
  const isMac = navigator.platform.startsWith("Mac");
  const stagingStatusRef = useRef<HTMLParagraphElement>(null);
  const copyButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setSpeakerPageIndex(0);
  }, [item?.id, speakerTranscript?.status === "ready" ? speakerTranscript.sourceResultSha256 : undefined]);

  function openSpeakerPage(index: number) {
    focusPageStart.current = true;
    setSpeakerPageIndex(index);
  }

  useLayoutEffect(() => {
    if (!focusPageStart.current) return;
    focusPageStart.current = false;
    const turn = firstTurnRef.current;
    turn?.focus({ preventScroll: true });
    turn?.scrollIntoView({ block: "start" });
  }, [speakerPageIndex]);

  useEffect(() => {
    if (!isDone || !item?.outputPath) return;

    function onKeyDown(event: globalThis.KeyboardEvent) {
      const copyModifier = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
      if (!event.defaultPrevented && copyModifier && event.shiftKey && !event.altKey && event.key.toLowerCase() === "c") {
        const button = copyButtonRef.current;
        if (!button || button.closest('[aria-hidden="true"], [inert]')) return;
        event.preventDefault();
        button.click();
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isDone, isMac, item?.outputPath]);

  return (
    <Card
      className={cn(
        modal
          ? "flex h-full min-h-0 min-w-0 flex-col gap-0 rounded-none bg-background py-0"
          : "surface-workspace-inset flex min-h-[420px] min-w-0 flex-col bg-card py-0 xl:sticky xl:top-5 xl:min-h-[calc(100vh-180px)]",
        className,
      )}
    >
      <CardHeader className={cn("gap-3 border-b", modal ? "bg-card px-5 py-4 sm:px-8 sm:py-5" : "p-4 sm:p-5")}>
        <div className="min-w-0">
          <CardTitle className="recording-title truncate pr-7 text-lg">{item?.name ?? "Transcript"}</CardTitle>
          <CardDescription>
            {isDone
              ? (
                <>
                  Saved locally
                  <span className="hidden sm:inline">
                    {" "}
                    ·{" "}
                    <KbdGroup className="inline-flex align-bottom">
                      <Kbd>{isMac ? "Command" : "Ctrl"}</Kbd>
                      <Kbd>Shift</Kbd>
                      <Kbd>C</Kbd>
                    </KbdGroup>{" "}
                    to copy{hasSeparateSpeakerTranscript ? " plain text" : ""}
                  </span>
                </>
              )
              : retryTime
                ? "Waiting to retry"
                : isRunning
                  ? item ? recordingActivityLabel(item.status) : "Working"
                  : isError
                    ? "Transcription failed"
                    : item
                      ? "Waiting in queue"
                      : "Select a file or finish a transcription to preview text here."}
          </CardDescription>
          <TranscriptResultSummaryLine className="mt-2" summary={item?.resultSummary} />
          {knowledgeStaging ? (
            <p
              className={cn(
                "mt-2 text-xs",
                knowledgeStaging.error ? "text-destructive" : "text-muted-foreground",
              )}
              ref={stagingStatusRef}
              tabIndex={-1}
              role={knowledgeStaging.error ? "alert" : "status"}
            >
              {knowledgeStaging.error || knowledgeStaging.statusLine}
            </p>
          ) : null}
        </div>
        {output ? (
          <CardAction className="col-span-full col-start-1 row-span-1 row-start-2 w-full justify-self-stretch">
            <div
              aria-label="Transcript actions"
              className="flex flex-wrap gap-2"
              role="group"
            >
              <Button
                ref={copyButtonRef}
                aria-keyshortcuts={isMac ? "Meta+Shift+C" : "Control+Shift+C"}
                aria-label={`${hasSeparateSpeakerTranscript ? "Copy plain-text transcript" : "Copy transcript"} for ${item.name}`}
                onClick={() => void onCopy(item)}
                size="sm"
                type="button"
              >
                <Copy data-icon="inline-start" />
                {hasSeparateSpeakerTranscript ? "Copy text" : "Copy"}
              </Button>
              <Button
                aria-label={`${hasSeparateSpeakerTranscript ? "Open plain-text transcript" : "Open transcript"} for ${item.name}`}
                onClick={() => onOpen(output)}
                size="sm"
                type="button"
                variant="secondary"
              >
                <FileText data-icon="inline-start" />
                {hasSeparateSpeakerTranscript ? "Open text" : "Open"}
              </Button>
              {isDone && onExport ? (
                <Button
                  aria-label={`Export original transcript for ${item.name}`}
                  aria-disabled={exportBusy || undefined}
                  className="aria-disabled:pointer-events-none aria-disabled:opacity-50"
                  onClick={() => { if (!exportBusy) onExport(item); }}
                  size="sm"
                  title="Save the original transcript as UTF-8 text. Choose a new filename; existing files are preserved."
                  type="button"
                  variant="secondary"
                >
                  <DownloadSimple data-icon="inline-start" />
                  {exportBusy ? "Exporting…" : "Export text"}
                </Button>
              ) : null}
              {isDone && onCorrect ? (
                <Button onClick={onCorrect} size="sm" type="button" variant="secondary">
                  Review corrections
                </Button>
              ) : null}
              {showTimedActions ? (
                timedExportOptions.filter(option => option.format === "json" || hasSubtitleTurns).map(option => (
                  <Button
                    key={option.format}
                    aria-label={`${option.accessibleLabel} for ${item.name}`}
                    aria-disabled={exportBusy || invalidated || undefined}
                    className="aria-disabled:pointer-events-none aria-disabled:opacity-50"
                    onClick={() => { if (!exportBusy && !invalidated) onExportTimed?.(option.format); }}
                    size="sm"
                    title={option.description}
                    type="button"
                    variant="secondary"
                  >
                    <DownloadSimple data-icon="inline-start" />
                    {option.label}
                  </Button>
                ))
              ) : null}
              {knowledgeStaging?.retryStatus ? (
                <Button
                  onClick={() => {
                    knowledgeStaging.retryStatus?.();
                    stagingStatusRef.current?.focus();
                  }}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  <RotateCcw data-icon="inline-start" />Retry staging status
                </Button>
              ) : knowledgeStaging ? (
                <Button
                  aria-label={`Stage ${item.name} for knowledge review`}
                  disabled={!knowledgeStaging.canStage}
                  onClick={knowledgeStaging.stage}
                  size="sm"
                  title={knowledgeStaging.statusLine}
                  type="button"
                  variant="secondary"
                >
                  <Books data-icon="inline-start" />
                  {knowledgeStaging.staged
                    ? "Staged"
                    : knowledgeStaging.active
                      ? "Staging…"
                      : "Stage for knowledge"}
                </Button>
              ) : null}
            </div>
          </CardAction>
        ) : null}
      </CardHeader>
      {exportError ? (
        <p className="border-b px-5 py-3 text-sm text-destructive" role="alert">
          {exportError}
        </p>
      ) : null}
      {speakerFailure ? (
        <div className="grid justify-items-start gap-2 border-b px-5 py-3 text-sm">
          <p className="text-destructive" role="alert">{speakerFailure.message}</p>
          {speakerFailure.refresh && (
            <Button size="sm" type="button" variant="outline" onClick={speakerFailure.refresh}>
              <RotateCcw data-icon="inline-start" />Refresh speaker transcript
            </Button>
          )}
        </div>
      ) : null}
      <CardContent
        aria-label={modal ? "Recording review content" : undefined}
        className={cn("flex min-h-0 flex-1 flex-col p-0", modal && "overflow-y-auto *:shrink-0")}
        role={modal ? "region" : undefined}
        tabIndex={modal ? 0 : undefined}
      >
        {originalPlaybackRequest && !original && !playbackPath && (
          <p role="status" className="border-b px-5 py-3 text-sm text-muted-foreground sm:px-8">
            {originalPlaybackRequest === "unavailable" ? "Original recording unavailable." : "Opening original recording…"}
          </p>
        )}
        {original && picked && !textError && transcriptText.state !== "empty" && (
          <p ref={wordNotice} role="status" className="wrap-anywhere border-b px-5 py-2 text-sm text-muted-foreground sm:px-8">
            {wordSeek.notice}
          </p>
        )}
        {pickerSource && picker.state.status !== "ready" ? (
          <section aria-label="Recording playback" className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3 border-b bg-muted/40 px-5 py-4 sm:px-8">
            <div className="min-w-0 flex-1 basis-64">
              <h3 className="text-sm font-semibold">{original ? "Listen to original words" : "Listen to speaker turns"}</h3>
              <p className="mt-1 text-sm text-muted-foreground" role="status" tabIndex={-1}>
                {original && picker.state.status === "unavailable" ? "Word playback is unavailable for this saved transcript."
                  : original && picker.state.status === "idle" ? "Choose the original WAV to listen from a word you find. Your correction stays unchanged."
                  : recordingPickerMessage(seekSource?.playbackFileFormat)[picker.state.status]}
              </p>
            </div>
            {picker.state.status !== "unavailable" && (
              <Button
                ref={picker.chooseButton}
                aria-disabled={picker.state.status === "pending"}
                onClick={event => void picker.choose(event.currentTarget)}
                size="sm"
                type="button"
                variant="outline"
              >
                <FolderOpen data-icon="inline-start" />
                Choose original recording
              </Button>
            )}
          </section>
        ) : item ? (
          <RecordingPlayer
            key={JSON.stringify([item.id, item.outputPath, playbackPath])}
            item={item}
            pickedPlaybackPath={picked?.timeline.verifiedPlaybackPath}
            focusPlayButton={picked?.focusTransport}
            onPickedUnavailable={picker.lose}
            onPlayReady={onPlayReady}
            onReadyAudio={setReadyAudio}
            onManualTransport={original ? wordSeek.cancel : turnSeek.cancelPendingSeek}
            verifiedPlaybackPath={turnSeek.verifiedPlaybackPath}
            onSaveAudio={onSaveAudio}
            onOpen={onOpen}
            onReveal={onReveal}
            variant={variant}
          />
        ) : null}
        {languageLabelReview}
        <TranscriptArea className={cn("min-h-[280px] bg-[var(--surface-transcript)]", modal ? "grow" : "flex-1")}>
          <div className={cn("min-h-[280px]", modal ? "mx-auto w-full max-w-[76ch] px-5 py-5 sm:px-8 sm:py-7" : "p-5")}>
            {item?.status === "partial" && item.error ? (
              <Alert className="mb-5">
                <HelpCircle />
                <AlertDescription>{item.error}</AlertDescription>
              </Alert>
            ) : null}
            {isDone && textError ? (
              <div className="grid gap-4">
                <Alert variant="destructive">
                  <HelpCircle />
                  <AlertDescription>{textError}</AlertDescription>
                </Alert>
                {item?.outputPath && onReloadText ? (
                  <Button className="w-fit" onClick={() => onReloadText(item.outputPath!)} type="button" variant="outline">
                    <RotateCcw data-icon="inline-start" />
                    Retry reading transcript
                  </Button>
                ) : null}
              </div>
            ) : isDone ? (
              transcriptText.state === "ready" ? (
                <TranscriptReading
                  key={item?.outputPath}
                  findVisit={findVisit}
                  isMac={isMac}
                  onShowSpeakerPage={setSpeakerPageIndex}
                  searchQuery={searchQuery}
                  onSeekOriginal={wordSeek.seek}
                  singleSpeaker={speakerProjection?.mode === "plain"}
                  speakerTurns={speakerTurns}
                  text={transcriptText.text}
                >
                  {speakerPage ? (passage) => (
                    <div className="space-y-5" data-testid="speaker-attributed-transcript">
                      <span className="sr-only" role="status">{turnSeek.notice}</span>
                      {speakerPage.turns.map((turn, index) => (
                        <section
                          key={turn.turnId}
                          aria-current={passage?.turn === turn || undefined}
                          className="rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                          ref={index === 0 ? firstTurnRef : undefined}
                          tabIndex={-1}
                        >
                          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                            {speakerTranscriptSpeakerLabel(turn.speakerId)}
                            {" · "}
                            {turnSeek.canSeek(turn.startMs) ? (
                              <button
                                aria-label={`Seek to ${speakerTranscriptSpeakerLabel(turn.speakerId)} at ${speakerTimestampLabel(turn.startMs)}`}
                                className="inline-flex min-h-6 cursor-pointer items-center rounded-sm text-primary underline decoration-current/60 underline-offset-4 hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                                onClick={event => void turnSeek.seek(turn.startMs, event.currentTarget)}
                                type="button"
                              >{speakerTimestampLabel(turn.startMs)}</button>
                            ) : speakerTimestampLabel(turn.startMs)}
                            {"–"}
                            {speakerTurnEndLabel(turn)}
                          </p>
                          {speakerPage.overlapLabels[index] && (
                            <p className="mb-1 text-xs tabular-nums text-muted-foreground">{speakerPage.overlapLabels[index]}</p>
                          )}
                          <p className="whitespace-pre-wrap break-words text-[15px] leading-7 text-foreground">
                            {passage?.turn === turn ? (
                              <>
                                {turn.text.slice(0, passage.start)}
                                <mark className="passage-match passage-match-current scroll-mt-14 scroll-mb-3">{turn.text.slice(passage.start, passage.end)}</mark>
                                {turn.text.slice(passage.end)}
                              </>
                            ) : turn.text}
                          </p>
                        </section>
                      ))}
                      {speakerPage.pageCount > 1 ? (
                        <div
                          className="flex flex-wrap items-center justify-between gap-3 border-t pt-4"
                          data-testid="speaker-transcript-pagination"
                        >
                          <p className="text-xs text-muted-foreground">
                            Turns {speakerPage.start + 1}–{speakerPage.end} of {speakerTurns?.length}
                          </p>
                          <ButtonGroup aria-label="Speaker transcript pages">
                            <Button
                              disabled={speakerPage.index === 0}
                              onClick={() => openSpeakerPage(speakerPage.index - 1)}
                              size="sm"
                              type="button"
                              variant="secondary"
                            >
                              Previous
                            </Button>
                            <Button
                              disabled={speakerPage.index + 1 >= speakerPage.pageCount}
                              onClick={() => openSpeakerPage(speakerPage.index + 1)}
                              size="sm"
                              type="button"
                              variant="secondary"
                            >
                              Next
                            </Button>
                          </ButtonGroup>
                        </div>
                      ) : null}
                    </div>
                  ) : undefined}
                </TranscriptReading>
              ) : transcriptText.state === "empty" ? (
                <p className="text-[15px] leading-7 text-muted-foreground">{transcriptText.text}</p>
              ) : (
                <div className="flex flex-col gap-3">
                  <Skeleton className="h-4 w-3/4" />
                  <Skeleton className="h-4 w-full" />
                  <Skeleton className="h-4 w-5/6" />
                  <p className="text-sm text-muted-foreground">{transcriptText.text}</p>
                </div>
              )
            ) : retryTime && item ? (
              <div className="grid gap-2" role="status">
                {item.error && <p className="text-sm">{item.error}</p>}
                <p className="text-sm text-muted-foreground">Next automatic attempt after {retryTime}.</p>
              </div>
            ) : isError ? (
              <div className="flex flex-col gap-4">
                <Alert ref={failureRef} tabIndex={-1} variant="destructive">
                  <HelpCircle />
                  <AlertDescription>{item.error}</AlertDescription>
                </Alert>
                <Button className="w-fit" onClick={chooseSource?.run ?? ((event) => onRetry(item.id, event.currentTarget))} type="button">
                  {chooseSource ? <FolderOpen data-icon="inline-start" /> : <RotateCcw data-icon="inline-start" />}
                  {chooseSource?.label ?? "Retry transcription"}
                </Button>
              </div>
            ) : item ? (
              <div className="flex flex-col gap-3">
                <Badge variant="secondary">
                  {isRunning ? (
                    elapsedSeconds ? (
                      <>
                        Transcribing · <span className="tabular-nums">{formatElapsed(elapsedSeconds)}</span>
                      </>
                    ) : (
                      item ? recordingActivityLabel(item.status) : "Transcribing"
                    )
                  ) : running ? (
                    "Transcribing"
                  ) : (
                    "Queued"
                  )}
                </Badge>
                <p className="text-[15px] leading-7 text-muted-foreground">
                  {isRunning ? recordingActivityDescription(item.status) : item.route === "serverBatch"
                    ? queuedServerMessage
                    : "The finished transcript will appear here as soon as the local run completes."}
                </p>
              </div>
            ) : (
              <Empty className="border-0 bg-transparent">
                <EmptyMedia>
                  <FileText />
                </EmptyMedia>
                <div>
                  <EmptyTitle>No transcript selected</EmptyTitle>
                  <EmptyDescription>
                    Drop a recording on Transcribe or pick one from Home.
                  </EmptyDescription>
                  {onOpenHelp ? (
                    <Button
                      className="mt-2 h-auto px-0 text-muted-foreground"
                      onClick={onOpenHelp}
                      size="sm"
                      type="button"
                      variant="link"
                    >
                      How this works
                    </Button>
                  ) : null}
                </div>
              </Empty>
            )}
          </div>
        </TranscriptArea>
      </CardContent>
    </Card>
  );
}

import type { TranscriptReviewFailure } from "@/hooks/use-transcript-file-actions";
import type { TimedExportFormat } from "@/speaker-transcript-export";
import { useCallback, useRef, type ComponentProps, type ReactNode } from "react";

import { TranscriptPanel } from "@/components/panels/transcript-panel";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { RecordingJobView } from "@/lib/recording-job";
import type { SpeakerTranscriptDetailState } from "@/lib/speaker-transcript";

export function TranscriptReviewDialog({
  elapsedSeconds,
  exportBusy,
  exportError,
  item,
  knowledgeStaging,
  languageLabelReview,
  searchQuery,
  findVisit,
  returnFocusTo,
  originalPlaybackRequest,
  onCopy,
  onCorrect,
  onExport,
  onExportTimed,
  speakerFailure,
  onOpen,
  onSaveAudio,
  onOpenChange,
  onOpenHelp,
  onRetry,
  onReloadText,
  onReveal,
  open,
  running,
  speakerTranscript,
  text,
  textError,
}: {
  elapsedSeconds: number;
  exportBusy?: boolean;
  exportError?: string;
  item?: RecordingJobView;
  knowledgeStaging?: ComponentProps<typeof TranscriptPanel>["knowledgeStaging"];
  languageLabelReview?: ReactNode;
  searchQuery?: string;
  findVisit?: ComponentProps<typeof TranscriptPanel>["findVisit"];
  originalPlaybackRequest?: ComponentProps<typeof TranscriptPanel>["originalPlaybackRequest"];
  returnFocusTo?: HTMLButtonElement;
  onCopy: (item: RecordingJobView) => void;
  onCorrect?: () => void;
  onExport?: (item: RecordingJobView) => void;
  onExportTimed?: (format: TimedExportFormat) => void;
  speakerFailure?: TranscriptReviewFailure;
  onOpen: (path: string) => void;
  onSaveAudio?: () => void;
  onOpenChange: (open: boolean) => void;
  onOpenHelp?: () => void;
  onRetry: (id: string) => void;
  onReloadText?: (path: string) => void;
  onReveal: (path: string) => void;
  open: boolean;
  running: boolean;
  speakerTranscript?: SpeakerTranscriptDetailState;
  text?: string;
  textError?: string;
}) {
  const dialog = useRef<HTMLDivElement>(null);
  const readyPlay = useRef<HTMLButtonElement | null>(null);
  const onPlayReady = useCallback((button: HTMLButtonElement | null) => {
    readyPlay.current = button;
    if (button && dialog.current === document.activeElement) button.focus();
  }, []);

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent
        ref={dialog}
        returnFocusTo={returnFocusTo}
        onOpenAutoFocus={originalPlaybackRequest ? event => {
          event.preventDefault();
          (readyPlay.current ?? dialog.current)?.focus();
        } : undefined}
        className="h-[min(720px,calc(100vh-40px))] w-[1120px] !max-w-[calc(100vw-40px)] gap-0 overflow-hidden rounded-2xl border-0 bg-card p-0 shadow-[0_24px_80px_rgba(0,0,0,0.22)] duration-150 data-[state=closed]:zoom-out-100 data-[state=open]:zoom-in-100 motion-reduce:animate-none"
        onEscapeKeyDown={(event) => {
          const field = event.target;
          if (field instanceof HTMLInputElement && field.type === "search" && (field.value || event.isComposing)) {
            event.preventDefault();
          }
        }}
      >
        <DialogHeader className="sr-only">
          <DialogTitle>{item?.name ?? "Recording review"}</DialogTitle>
          <DialogDescription>Recording playback and transcript review.</DialogDescription>
        </DialogHeader>
        {item ? (
          <TranscriptPanel
            elapsedSeconds={elapsedSeconds}
            exportBusy={exportBusy}
            exportError={exportError}
            item={item}
            knowledgeStaging={knowledgeStaging}
            languageLabelReview={languageLabelReview}
            onCopy={onCopy}
            onCorrect={onCorrect}
            originalPlaybackRequest={originalPlaybackRequest}
            onOriginalPositioned={() => readyPlay.current?.focus()}
            onPlayReady={originalPlaybackRequest ? onPlayReady : undefined}
            onExport={onExport}
            onExportTimed={onExportTimed}
            speakerFailure={speakerFailure}
            onSaveAudio={onSaveAudio}
            onOpen={onOpen}
            onOpenHelp={onOpenHelp}
            onRetry={onRetry}
            onReloadText={onReloadText}
            onReveal={onReveal}
            running={running}
            searchQuery={searchQuery}
            findVisit={findVisit}
            speakerTranscript={speakerTranscript}
            text={text}
            textError={textError}
            variant="modal"
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

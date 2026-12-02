import type { TranscriptReviewFailure } from "@/hooks/use-transcript-file-actions";
import type { TimedExportFormat } from "@/speaker-transcript-export";
import type { ComponentProps, ReactNode } from "react";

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
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent
        returnFocusTo={returnFocusTo}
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

import { CaretLeft } from "@phosphor-icons/react/CaretLeft";
import { CaretRight } from "@phosphor-icons/react/CaretRight";
import { FileText } from "@phosphor-icons/react/FileText";
import { Copy } from "@phosphor-icons/react/Copy";
import { DownloadSimple } from "@phosphor-icons/react/DownloadSimple";
import { FloppyDisk as Save } from "@phosphor-icons/react/FloppyDisk";
import { Sparkle as Sparkles } from "@phosphor-icons/react/Sparkle";
import { type Ref, useEffect, useId, useRef } from "react";

import { AcceptedWordTimings } from "@/components/transcript-correction/accepted-word-timings";
import { TranscriptCorrectionPreview } from "@/components/transcript-correction/transcript-correction-preview";
import { useAcceptedTranscriptCorrection } from "@/components/transcript-correction/use-accepted-transcript-correction";
import { useTranscriptCorrection } from "@/components/transcript-correction/use-transcript-correction";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { RequestCancelButton } from "@/components/ui/request-cancel-button";
import { ButtonGroup } from "@/components/ui/button-group";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import { basename } from "@/lib/media-file";
import { isRecordingFinished, type RecordingJobView } from "@/lib/recording-job";
import type {
  AcceptedCorrectionExportAction,
  AcceptedCorrectionExportFailure,
} from "@/hooks/use-transcript-file-actions";

export function TranscriptCorrectionPanel({
  available,
  headingRef,
  exportBusy,
  exportFailure,
  onExportAccepted,
  item,
  onOpenHelp,
  onOpenHistory,
  onReadOriginal,
  onListenToOriginal,
  onFindOriginalWord,
  onOpenSettings,
  originalText,
}: {
  available: boolean;
  headingRef?: Ref<HTMLDivElement>;
  exportBusy: boolean;
  exportFailure?: AcceptedCorrectionExportFailure;
  onExportAccepted: AcceptedCorrectionExportAction;
  item?: RecordingJobView;
  onOpenHelp?: () => void;
  onOpenHistory?: () => void;
  onListenToOriginal?: (opener: HTMLButtonElement) => void;
  onFindOriginalWord?: (opener: HTMLButtonElement, sourceResultSha256: string) => void;
  onReadOriginal?: (opener: HTMLButtonElement) => void;
  onOpenSettings?: () => void;
  originalText?: string;
}) {
  const statusId = useId();
  const statusRef = useRef<HTMLParagraphElement>(null);
  const correction = useTranscriptCorrection({ available, item });
  const awaitingTranscript = item && !isRecordingFinished(item.status)
    && item.status !== "failed" && item.status !== "cancelled";
  const sourceHeading = awaitingTranscript ? "Waiting on a transcript" : "No transcript to correct";
  const saved = useAcceptedTranscriptCorrection({
    outputPath: item?.outputPath ?? "",
    ready: correction.ready,
    publication: correction.published?.revisionPath,
  });
  const exportError =
    exportFailure?.path === item?.outputPath &&
    exportFailure?.revision === saved.revision?.revision &&
    exportFailure?.correctedSha256 === saved.revision?.correctedSha256 &&
    exportFailure?.isCurrentRead?.() !== false
      ? exportFailure?.message
      : undefined;
  const exportButtonRef = useRef<HTMLButtonElement>(null);
  const exportErrorRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (exportError && document.activeElement === exportButtonRef.current) {
      exportErrorRef.current?.scrollIntoView({
        block: "nearest",
        behavior: "instant",
      });
    }
  }, [exportError]);
  return (
    <Card className="surface-workspace-inset min-w-0 bg-card py-0">
      <CardHeader className="p-4 sm:p-5">
        <Badge
          className="w-fit"
          variant={correction.ready && available ? "default" : "secondary"}
        >
          <Sparkles data-icon="inline-start" />
          Transcript correction
        </Badge>
        <CardTitle
          aria-level={2}
          className="mt-3 w-fit max-w-full rounded-sm text-2xl outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          ref={headingRef}
          role="heading"
          tabIndex={-1}
        >
          {correction.ready ? "Review transcript corrections" : sourceHeading}
        </CardTitle>
        <CardDescription className="break-words">
          {item
            ? item.name
            : "Choose a finished transcript. Your original stays unchanged."}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4 p-4 sm:p-5">
        <div className="flex flex-wrap gap-2">
          {correction.ready && onReadOriginal && (
            <Button onClick={event => onReadOriginal(event.currentTarget)} type="button" variant="outline">
              <FileText data-icon="inline-start" />
              Read original transcript
            </Button>
          )}
          {onOpenHistory ? (
            <Button onClick={onOpenHistory} type="button" variant="outline">
              Choose a transcript
            </Button>
          ) : null}
          {!available && onOpenSettings ? (
            <Button onClick={onOpenSettings} type="button" variant="outline">
              Check server settings
            </Button>
          ) : null}
          {correction.active ? (
            <RequestCancelButton
              onCancel={correction.cancel}
              requestId={correction.view?.requestId}
            />
          ) : (
            <Button
              aria-describedby={!correction.canRun ? statusId : undefined}
              disabled={!correction.canRun}
              onClick={() => void correction.run()}
              type="button"
              variant={correction.correctedText ? "secondary" : "default"}
            >
              <Sparkles data-icon="inline-start" />
              {correction.correctedText ? "Run again" : "Correct transcript"}
            </Button>
          )}
          {correction.correctedText ? (
            <ButtonGroup aria-label="Corrected transcript actions">
              <Button
                onClick={() => void correction.copy()}
                type="button"
                variant="secondary"
              >
                <Copy data-icon="inline-start" />
                Copy
              </Button>
              <Button
                disabled={
                  !correction.view?.applied ||
                  Boolean(correction.published) ||
                  correction.publishing
                }
                onClick={() => void correction.publish()}
                type="button"
                variant="default"
              >
                {correction.publishing ? (
                  <Spinner data-icon="inline-start" />
                ) : (
                  <Save data-icon="inline-start" />
                )}
                Save revision
              </Button>
            </ButtonGroup>
          ) : null}
        </div>

        <div className="text-sm leading-6 text-muted-foreground">
          <p id={statusId} ref={statusRef} role="status" tabIndex={-1}>{correction.statusLine}</p>
          {correction.correctedText ? (
            <p>Saving accepts these suggested edits as a separate revision.</p>
          ) : null}
        </div>
        {correction.error ? (
          <Alert variant="destructive">
            <AlertDescription>
              <p>{correction.error} Raw transcript unchanged.</p>
              {correction.retryStatus ? (
                <Button
                  className="w-fit"
                  onClick={() => {
                    correction.retryStatus?.();
                    statusRef.current?.focus();
                  }}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  Retry status
                </Button>
              ) : null}
            </AlertDescription>
          </Alert>
        ) : null}

        {correction.ready ? (
          <div className="grid gap-2 border-t border-border/60 pt-4">
            {saved.revisionCount > 1 ? (
              <RevisionPicker
                count={saved.revisionCount}
                selected={saved.selectedRevision}
                disabled={exportBusy}
                onSelect={saved.selectRevision}
              />
            ) : null}
            <div
              className="flex flex-wrap items-center justify-between gap-2 text-sm"
            >
              <p aria-live="polite" className="font-medium">
                {saved.loading
                  ? "Reading saved corrections…"
                  : saved.revision
                    ? `Saved accepted revision ${saved.revision.revision}`
                    : "Saved corrections"}
              </p>
              {saved.revision ? (
                <div
                  className="flex flex-wrap gap-2"
                  role="group"
                  aria-label="Saved correction actions"
                >
                  <Button
                    onClick={() => void saved.copy()}
                    type="button"
                    variant="outline"
                  >
                    <Copy data-icon="inline-start" />
                    Copy saved correction
                  </Button>
                  <Button
                    aria-label="Export saved correction"
                    aria-disabled={exportBusy || undefined}
                    className="aria-disabled:pointer-events-none aria-disabled:opacity-50"
                    onClick={(event) => {
                      if (exportBusy) return;
                      exportButtonRef.current = event.currentTarget;
                      void saved.exportRevision(onExportAccepted);
                    }}
                    title="Save this accepted revision as UTF-8 text. Choose a new filename; existing files are preserved."
                    type="button"
                    variant="outline"
                  >
                    <DownloadSimple data-icon="inline-start" />
                    {exportBusy ? "Exporting…" : "Export saved correction"}
                  </Button>
                  <Button
                    aria-disabled={exportBusy || undefined}
                    className="aria-disabled:pointer-events-none aria-disabled:opacity-50"
                    onClick={(event) => {
                      if (exportBusy || !saved.acceptedRevisionSha256) return;
                      exportButtonRef.current = event.currentTarget;
                      void saved.exportRevision(onExportAccepted, "backup");
                    }}
                    title="Save an exact copy of this revision, including its corrected text and recovery metadata."
                    type="button"
                    variant="outline"
                  >
                    <Save data-icon="inline-start" />
                    Back up saved revision
                  </Button>
                </div>
              ) : null}
            </div>
            {exportError ? (
              <Alert ref={exportErrorRef} variant="destructive">
                <AlertDescription>{exportError}</AlertDescription>
              </Alert>
            ) : null}
            {exportError ? (
              <Button
                className="w-fit"
                disabled={exportBusy || saved.loading}
                onClick={() => void saved.reload()}
                type="button"
                variant="outline"
              >
                Refresh saved corrections
              </Button>
            ) : null}
            {saved.error ? (
              <Alert variant="destructive">
                <AlertDescription>
                  <p>{saved.error}</p>
                  {saved.missingRevision ? (
                    <p>Look for <code className="break-all">correction-{String(saved.missingRevision).padStart(20, "0")}.json</code> or a renamed copy.</p>
                  ) : null}
                  {saved.restoreError ? <p>{saved.restoreError}</p> : null}
                </AlertDescription>
              </Alert>
            ) : null}
            {saved.damage && !saved.checkedPath ? (
              <Button className="w-fit" disabled={saved.restoring} onClick={() => void saved.restore()} type="button" variant="outline">
                Check backup for revision {saved.damage.revision}…
              </Button>
            ) : null}
            {saved.damage && saved.checkedPath ? (
              <div className="grid scroll-my-3 gap-2 text-sm">
                <p id="damaged-correction-instructions">
                  The backup matches. Move the damaged file below to a private folder outside the recording.
                  Leave any .receipt file in place, then choose Retry saved corrections to restore the backup.
                </p>
                <label htmlFor="damaged-correction-path">
                  Damaged file for revision {saved.damage.revision}
                </label>
                <input
                  className="w-full rounded border bg-background px-2 py-1"
                  aria-describedby="damaged-correction-instructions"
                  autoFocus
                  id="damaged-correction-path"
                  onFocus={(event) => {
                    event.currentTarget.select();
                    event.currentTarget.parentElement?.scrollIntoView({ block: "nearest" });
                  }}
                  readOnly
                  value={saved.checkedPath}
                />
              </div>
            ) : null}
            {saved.missingRevision ? (
              <Button
                aria-disabled={saved.restoring}
                className="w-fit aria-disabled:opacity-50"
                onClick={() => void saved.restore()}
                type="button"
                variant="outline"
              >
                Restore revision {saved.missingRevision} from backup…
              </Button>
            ) : null}
            {saved.error ? (
              <Button
                disabled={saved.restoring}
                className="w-fit"
                onClick={() => void saved.reload()}
                type="button"
                variant="outline"
              >
                Retry saved corrections
              </Button>
            ) : null}
            {!saved.loading && !saved.error && !saved.revision ? (
              <p className="text-sm leading-6 text-muted-foreground">
                No accepted revision is saved for this transcript.
              </p>
            ) : null}
            {saved.revision && saved.acceptedRevisionSha256 && item?.outputPath ? (
              <AcceptedWordTimings
                key={JSON.stringify([item.outputPath, saved.revision.revision, saved.acceptedRevisionSha256])}
                path={item.outputPath}
                revision={saved.revision}
                acceptedRevisionSha256={saved.acceptedRevisionSha256}
                onListenToOriginal={onListenToOriginal}
                onFindOriginalWord={onFindOriginalWord}
                onRefresh={exportError ? undefined : saved.reload}
                exportBusy={exportBusy}
                onExport={(button) => {
                  exportButtonRef.current = button;
                  void saved.exportRevision(onExportAccepted, "wordTimings");
                }}
              />
            ) : null}
            {saved.revision && correction.correctedText ? (
              <details className="min-w-0 rounded-lg border border-border p-3">
                <summary className="w-fit cursor-pointer rounded-sm text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  Read the previously accepted revision
                </summary>
                <pre className="mt-3 max-h-[260px] overflow-auto whitespace-pre-wrap break-words font-sans text-[15px] leading-7">
                  {saved.revision.correctedText}
                </pre>
              </details>
            ) : null}
          </div>
        ) : null}

        {correction.ready || originalText !== undefined ? (
          <TranscriptCorrectionPreview
            key={JSON.stringify([item?.outputPath, saved.revision?.revision, saved.acceptedRevisionSha256])}
            savedComparison={!correction.correctedText && Boolean(saved.revision && saved.acceptedRevisionSha256)}
            corrected={correction.correctedText ?? saved.revision?.correctedText}
            correctedTitle={
              correction.correctedText
                ? "Suggested correction"
                : saved.revision
                  ? `Saved revision ${saved.revision.revision}`
                  : "Suggested correction"
            }
            original={originalText}
          />
        ) : null}

        {correction.published ? (
          <Alert>
            <Save />
            <AlertDescription>
              Saved immutable revision {correction.published.revision} as{" "}
              <span className="font-medium text-foreground">
                {basename(correction.published.revisionPath)}
              </span>
            </AlertDescription>
          </Alert>
        ) : null}
        {!correction.ready && onOpenHelp ? (
          <Button
            className="h-auto w-fit px-0"
            onClick={onOpenHelp}
            type="button"
            variant="link"
          >
            How transcript correction works
          </Button>
        ) : null}
      </CardContent>
    </Card>
  );
}

function RevisionPicker({ count, selected, disabled, onSelect }: {
  count: number;
  selected: number;
  disabled: boolean;
  onSelect: (number: number) => void;
}) {
  const id = useId();

  function step(delta: -1 | 1) {
    const target = selected + delta;
    const unavailable = disabled || target < 1 || target > count;
    const older = delta === -1;
    const label = older ? "Older" : "Newer";
    // Reaching either end keeps keyboard focus on the action just used.
    return (
      <Button
        aria-disabled={unavailable || undefined}
        aria-label={`${label} revision`}
        className="aria-disabled:opacity-50"
        onClick={() => { if (!unavailable) onSelect(target); }}
        size="sm"
        tabIndex={unavailable ? -1 : undefined}
        type="button"
        variant="outline"
      >
        {older && <CaretLeft aria-hidden="true" />}
        {label}
        {!older && <CaretRight aria-hidden="true" />}
      </Button>
    );
  }

  return (
    <div className="grid min-w-0 gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label htmlFor={id} className="text-sm font-medium">Accepted revision</label>
        <ButtonGroup aria-label="Browse saved revisions">
          {step(-1)}
          {step(1)}
        </ButtonGroup>
      </div>
      <select
        id={id}
        className="h-10 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
        disabled={disabled}
        value={selected}
        onChange={(event) => onSelect(Number(event.target.value))}
      >
        {Array.from({ length: count }, (_, index) => {
          const number = count - index;
          return (
            <option key={number} value={number}>
              Revision {number}{number === count ? " · Latest" : ""}
            </option>
          );
        })}
      </select>
    </div>
  );
}

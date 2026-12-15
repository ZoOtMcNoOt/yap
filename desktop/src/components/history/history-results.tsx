import { Copy } from "@phosphor-icons/react/Copy";
import { memo } from "react";

import type { HistorySearchPassage } from "@/components/history/history-search";
import { HistoryActionMenu } from "@/components/history/history-action-menu";
import type { HistoryEntryActions } from "@/components/history/history-panel-contract";
import { HistoryEntryPreview } from "@/components/panels/history-entry-preview";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import {
  Table,
  TableBody,
  TableCell,
  TableRow,
} from "@/components/ui/table";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  isAudioOnlySavedRecording,
  isRecoverableTranscriptHistoryEntry,
  isRecoveredAudioRecording,
  isUntrustedNativeLiveTranscriptHistoryEntry,
} from "@/native-history";
import type { TranscriptHistoryEntry } from "@/history-model";
import type { HistoryDayGroup } from "@/lib/display-format";
import { cn } from "@/lib/utils";

const HistoryEntryRow = memo(function HistoryEntryRow({
  actions,
  entry,
  captureTitle,
  time,
  loadPreviewText,
  previewText,
  onSelect,
  selected,
  passage,
}: {
  actions: HistoryEntryActions;
  entry: TranscriptHistoryEntry;
  captureTitle?: string;
  time: string;
  loadPreviewText: (entry: TranscriptHistoryEntry) => Promise<string>;
  previewText?: string;
  onSelect: (entry: TranscriptHistoryEntry) => void;
  selected: boolean;
  passage?: HistorySearchPassage;
}) {
  const name = captureTitle ?? entry.name;
  const recoverable = isRecoverableTranscriptHistoryEntry(entry);
  const hideOnly = isUntrustedNativeLiveTranscriptHistoryEntry(entry);
  const audioOnly = isAudioOnlySavedRecording(entry);
  const recoveredAudio = isRecoveredAudioRecording(entry);
  const selectable = !recoverable && !hideOnly && !audioOnly;

  function selectEntry() {
    onSelect(entry);
  }

  return (
    <TableRow
      aria-current={selected ? "true" : undefined}
      className={cn(
        selected && "border-primary/30 bg-[var(--primary-soft)]/40 hover:bg-[var(--primary-soft)]/40",
      )}
      data-state={selected ? "selected" : undefined}
      data-history-entry-row
    >
      <TableCell
        colSpan={captureTitle ? 2 : 1}
        className={cn(
          "max-w-0 py-3 whitespace-normal align-top",
          selectable && "cursor-pointer",
        )}
        onClick={selectable ? selectEntry : undefined}
      >
        <div className="flex min-w-0 items-start gap-2">
          {audioOnly ? (
            <button aria-label={`${recoveredAudio ? "Open recovered recording" : "Open recording"} ${name}`} className="min-w-0 text-left" data-history-result onClick={() => actions.onOpen(entry)} type="button">
              <span className={captureTitle ? "block wrap-anywhere font-medium" : "block truncate font-medium"}>{name}</span>
              <span className="text-xs text-muted-foreground">{recoveredAudio ? "Recovered partial audio" : "Saved audio"}</span>
            </button>
          ) : recoverable ? (
            <div className="min-w-0">
              <span className={captureTitle ? "block wrap-anywhere font-medium" : "block truncate font-medium"}>{name}</span>
              <span className="text-xs text-muted-foreground">Partial recording</span>
            </div>
          ) : hideOnly ? (
            <span className="truncate text-sm text-muted-foreground">{name}</span>
          ) : (
            <HistoryEntryPreview
              name={name}
              wrapTitle={Boolean(captureTitle)}
              entry={entry}
              onLoadPreviewText={loadPreviewText}
              previewText={previewText}
              onReview={selectEntry}
              passage={passage}
            />
          )}
        </div>
        {(audioOnly || (selectable && entry.origin === "live")) && entry.warning ? (
          <p className="mt-1 text-xs text-muted-foreground">{entry.warning}</p>
        ) : null}
      </TableCell>
      {!captureTitle && <TableCell
        className={cn("w-px py-3.5 text-right align-top text-xs tabular-nums text-muted-foreground @max-sm/library:hidden", selectable && "cursor-pointer")}
        onClick={selectable ? selectEntry : undefined}
      >
        <span className="recording-time">{time}</span>
      </TableCell>}
      <TableCell className="w-px py-2 align-top text-right">
        <div className="flex items-center justify-end gap-0.5">
          {selectable ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  aria-label={`Copy transcript for ${name}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    actions.onCopy(entry);
                  }}
                  size="icon-xs"
                  title="Copy"
                  type="button"
                  variant="ghost"
                >
                  <Copy />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Copy</TooltipContent>
            </Tooltip>
          ) : null}
          <HistoryActionMenu actions={actions} entry={entry} isPrimaryAction={!selectable && !audioOnly} name={name} />
        </div>
        {!captureTitle && <span className="recording-time mt-1 hidden text-xs text-muted-foreground @max-sm/library:block">{time}</span>}
      </TableCell>
    </TableRow>
  );
});

export function HistoryResults({
  browseHintId,
  captureTitles,
  actions,
  groups,
  hiddenCount,
  indexingBodies,
  loadPreviewText,
  previewTextByPath,
  nextLimit,
  onRetrySearch,
  onSelect,
  onShowOlder,
  selectedOutputPath,
  matchedPassages,
  unavailablePreviewPaths,
}: {
  browseHintId?: string;
  actions: HistoryEntryActions;
  captureTitles: ReadonlyMap<string, string>;
  groups: HistoryDayGroup<TranscriptHistoryEntry>[];
  hiddenCount: number;
  indexingBodies: boolean;
  loadPreviewText: (entry: TranscriptHistoryEntry) => Promise<string>;
  previewTextByPath: Readonly<Record<string, string>>;
  nextLimit: number;
  onRetrySearch: () => void;
  onSelect: (entry: TranscriptHistoryEntry) => void;
  onShowOlder: (nextLimit: number) => void;
  selectedOutputPath?: string;
  matchedPassages: ReadonlyMap<string, HistorySearchPassage>;
  unavailablePreviewPaths: ReadonlySet<string>;
}) {
  return (
    <div className="flex flex-col gap-5">
      {indexingBodies || unavailablePreviewPaths.size > 0 ? (
        <div
          aria-live="polite"
          className="flex items-center justify-between gap-3 text-xs text-muted-foreground"
          role="status"
        >
          <span>
            {indexingBodies
              ? "Searching more transcript text. Results may be incomplete."
              : "Some transcript text is unavailable. Results may be incomplete."}
          </span>
          {unavailablePreviewPaths.size > 0 ? (
            <Button onClick={onRetrySearch} size="sm" type="button" variant="ghost">
              Retry
            </Button>
          ) : null}
        </div>
      ) : null}
      {groups.map((group, index) => (
        <section key={group.key}>
          <div className="flex items-center gap-2 px-2 pb-1 text-xs text-muted-foreground">
            <h3 className="flex grow items-center gap-3 font-semibold after:h-px after:grow after:bg-border">{group.label}</h3>
            {index === 0 && browseHintId && (
              <span id={browseHintId} className="inline-flex items-center gap-1">
                <Kbd aria-hidden="true">↓</Kbd>
                <span aria-hidden="true">Browse</span>
                <span className="sr-only">Press Down arrow in the search field to browse matching recordings.</span>
              </span>
            )}
          </div>
          <Table>
            <TableBody>
              {group.rows.map(({ entry, time }) => (
                <HistoryEntryRow
                  actions={actions}
                  captureTitle={captureTitles.get(entry.outputPath)}
                  entry={entry}
                  key={entry.outputPath}
                  time={time}
                  loadPreviewText={loadPreviewText}
                  previewText={previewTextByPath[entry.outputPath]}
                  onSelect={onSelect}
                  selected={entry.outputPath === selectedOutputPath}
                  passage={matchedPassages.get(entry.outputPath)}
                />
              ))}
            </TableBody>
          </Table>
        </section>
      ))}
      {hiddenCount ? (
        <Button
          className="self-center"
          onClick={() => onShowOlder(nextLimit)}
          size="sm"
          type="button"
          variant="outline"
        >
          Show older
        </Button>
      ) : null}
    </div>
  );
}

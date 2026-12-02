import { Copy } from "@phosphor-icons/react/Copy";

import type { HistorySearchPassage } from "@/components/history/history-search";
import { HistoryActionMenu } from "@/components/history/history-action-menu";
import type { HistoryEntryActions } from "@/components/history/history-panel-contract";
import { HistoryEntryPreview } from "@/components/panels/history-entry-preview";
import { Button } from "@/components/ui/button";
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

function HistoryEntryRow({
  actions,
  entry,
  time,
  loadPreviewText,
  previewText,
  onSelect,
  selectedOutputPath,
  passage,
}: {
  actions: HistoryEntryActions;
  entry: TranscriptHistoryEntry;
  time: string;
  loadPreviewText: (entry: TranscriptHistoryEntry) => Promise<string>;
  previewText?: string;
  onSelect: (entry: TranscriptHistoryEntry) => void;
  selectedOutputPath?: string;
  passage?: HistorySearchPassage;
}) {
  const selected = entry.outputPath === selectedOutputPath;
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
        className={cn(
          "max-w-0 py-3 whitespace-normal align-top",
          selectable && "cursor-pointer",
        )}
        onClick={selectable ? selectEntry : undefined}
      >
        <div className="flex min-w-0 items-start gap-2">
          {audioOnly ? (
            <button aria-label={`${recoveredAudio ? "Open recovered recording" : "Open recording"} ${entry.name}`} className="min-w-0 text-left" onClick={() => actions.onOpen(entry)} type="button">
              <span className="block truncate font-medium">{entry.name}</span>
              <span className="text-xs text-muted-foreground">{recoveredAudio ? "Recovered partial audio" : "Saved audio"}</span>
            </button>
          ) : recoverable ? (
            <div className="min-w-0">
              <span className="block truncate font-medium">{entry.name}</span>
              <span className="text-xs text-muted-foreground">Partial recording</span>
            </div>
          ) : hideOnly ? (
            <span className="truncate text-sm text-muted-foreground">{entry.name}</span>
          ) : (
            <HistoryEntryPreview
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
      <TableCell
        className={cn("w-px py-3.5 text-right align-top text-xs tabular-nums text-muted-foreground", selectable && "cursor-pointer")}
        onClick={selectable ? selectEntry : undefined}
      >
        <span className="recording-time">{time}</span>
      </TableCell>
      <TableCell className="w-px py-2 align-top text-right">
        <div className="flex items-center justify-end gap-0.5">
          {selectable ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  aria-label={`Copy transcript for ${entry.name}`}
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
          <HistoryActionMenu actions={actions} entry={entry} />
        </div>
      </TableCell>
    </TableRow>
  );
}

export function HistoryResults({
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
  actions: HistoryEntryActions;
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
      {groups.map((group) => (
        <section key={group.key}>
          <h3 className="flex items-center gap-3 px-2 pb-1 text-xs font-semibold text-muted-foreground after:h-px after:grow after:bg-border">
            {group.label}
          </h3>
          <Table>
            <TableBody>
              {group.rows.map(({ entry, time }) => (
                <HistoryEntryRow
                  actions={actions}
                  entry={entry}
                  key={entry.outputPath}
                  time={time}
                  loadPreviewText={loadPreviewText}
                  previewText={previewTextByPath[entry.outputPath]}
                  onSelect={onSelect}
                  selectedOutputPath={selectedOutputPath}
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

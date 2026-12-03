import { FileAudio } from "@phosphor-icons/react/FileAudio";
import { Plus } from "@phosphor-icons/react/Plus";
import { MagnifyingGlass as Search } from "@phosphor-icons/react/MagnifyingGlass";
import { X } from "@phosphor-icons/react/X";
import { type KeyboardEvent, useCallback, useId, useLayoutEffect, useMemo, useRef, useState } from "react";

import type { HistoryEntryActions, HistoryPanelProps } from "@/components/history/history-panel-contract";
import { HistoryResults } from "@/components/history/history-results";
import { projectHistorySearchDisplay } from "@/components/history/history-search";
import { useHistorySearch } from "@/components/history/use-history-search";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { ScrollArea } from "@/components/ui/scroll-area";
import type { TranscriptHistoryEntry } from "@/history-model";
import { groupHistoryByDay } from "@/lib/display-format";
import { expandedHistoryLimit, renderHistoryWindow } from "@/lib/history-render-window";

export function HistoryPanel({
  authorityRevision,
  calendar,
  captureTitles,
  catalogState = "ready",
  entries,
  onCopy,
  onDelete,
  onDeleteRecoverable,
  onExportRecovered,
  onHide,
  onLoadPreviewText,
  onOpen,
  onOpenHelp,
  onPreview,
  onRecover,
  onRetryCatalog,
  onReveal,
  onSelect,
  onTranscribe,
  selectedOutputPath,
}: HistoryPanelProps) {
  const library = useRef<HTMLDivElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const browseHint = useId();
  const transcribeAction = useRef<HTMLButtonElement>(null);
  const hideRequest = useRef(0);
  const afterHide = useRef<{ trigger: HTMLButtonElement; neighbors: HTMLButtonElement[] }>(undefined);
  const [searchFilter, setSearchFilter] = useState("");
  const [expandedPaths, setExpandedPaths] = useState<ReadonlySet<string>>();
  const {
    bodyQuery,
    filteredEntries,
    indexingBodies,
    loadPreviewText,
    matchedPassages,
    previewTextByPath,
    retrySearchFailures,
    unavailablePreviewPaths,
  } = useHistorySearch({
    captureTitles,
    entries,
    onLoadPreviewText,
    query: searchFilter,
  });

  const historyWindow = useMemo(() => {
    const limit = expandedPaths ? expandedHistoryLimit(filteredEntries, expandedPaths) : undefined;
    return renderHistoryWindow(filteredEntries, limit);
  }, [filteredEntries, expandedPaths]);
  const visibleGroups = useMemo(
    () => groupHistoryByDay(historyWindow.visibleEntries, calendar),
    [historyWindow.visibleEntries, calendar],
  );
  const searchDisplay = projectHistorySearchDisplay({
    hasUnavailableBodies: unavailablePreviewPaths.size > 0,
    hasResults: visibleGroups.length > 0,
    indexingBodies,
  });
  const canBrowse = Boolean(searchFilter.trim()) && visibleGroups.length > 0;
  useLayoutEffect(() => () => {
    hideRequest.current++;
    afterHide.current = undefined;
  }, [authorityRevision, searchFilter]);

  const hideEntry = useCallback((entry: TranscriptHistoryEntry, trigger: HTMLButtonElement) => {
    const request = ++hideRequest.current;
    const menuItem = document.activeElement;
    void onHide(entry, () => {
      if (request !== hideRequest.current || !library.current?.contains(trigger)) return;
      if (document.activeElement !== trigger && document.activeElement !== menuItem) return;
      const visible = Array.from(library.current.querySelectorAll<HTMLButtonElement>("[data-history-actions]"));
      const index = visible.indexOf(trigger);
      afterHide.current = { trigger, neighbors: [visible[index + 1], visible[index - 1]].filter(Boolean) };
    });
  }, [onHide]);

  useLayoutEffect(() => {
    const handoff = afterHide.current;
    if (!handoff || handoff.trigger.isConnected) return;
    afterHide.current = undefined;
    if (!document.hasFocus() || document.activeElement !== document.body) return;
    const target = handoff.neighbors.find((button) => button.isConnected)
      ?? searchInput.current ?? transcribeAction.current;
    target?.focus();
  }, [entries]);

  const actions = useMemo<HistoryEntryActions>(() => ({
    onCopy,
    onDelete,
    onDeleteRecoverable,
    onExportRecovered,
    onHide: hideEntry,
    onOpen,
    onPreview,
    onRecover,
    onReveal,
  }), [onCopy, onDelete, onDeleteRecoverable, onExportRecovered, hideEntry, onOpen, onPreview, onRecover, onReveal]);
  const selectEntry = useCallback(
    (entry: TranscriptHistoryEntry) => onSelect(entry, bodyQuery),
    [bodyQuery, onSelect],
  );

  function retrySearch() {
    retrySearchFailures();
    searchInput.current?.focus();
  }

  function updateSearch(value: string) {
    setSearchFilter(value);
    setExpandedPaths(undefined);
  }

  function clearSearch() {
    updateSearch("");
    searchInput.current?.focus();
  }

  function browseResults(event: KeyboardEvent<HTMLDivElement>) {
    if (!canBrowse || event.defaultPrevented || event.nativeEvent.isComposing
      || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
      || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return;

    const fromSearch = event.target === searchInput.current;
    if (fromSearch && event.key === "ArrowUp") return;
    if (!fromSearch && (!(event.target instanceof HTMLButtonElement)
      || !event.target.hasAttribute("data-history-result") || event.target.hasAttribute("aria-haspopup"))) return;

    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button[data-history-result]"));
    const current = fromSearch ? -1 : buttons.indexOf(event.target as HTMLButtonElement);
    if (!fromSearch && current < 0) return;
    const next = current + (event.key === "ArrowDown" ? 1 : -1);
    event.preventDefault();
    (next === -1 ? searchInput.current : buttons[next])?.focus();
  }

  const transcribeButton = onTranscribe && (
    <Button onClick={onTranscribe} ref={transcribeAction} type="button">
      <Plus aria-hidden="true" data-icon="inline-start" />
      Transcribe a recording
    </Button>
  );

  return (
    <Card ref={library} className="surface-workspace-inset @container/library min-w-0 bg-card py-0" onKeyDown={browseResults}>
      <CardContent className="grid gap-4 p-4 sm:p-5">
        {catalogState === "loading" ? (
          <p className="text-sm text-muted-foreground" role="status">Loading transcript history…</p>
        ) : catalogState === "error" ? (
          <div className="flex flex-wrap items-center gap-3 text-sm" role="alert">
            <p>Transcript history could not be loaded. Your saved files are unchanged.</p>
            {onRetryCatalog ? <Button onClick={onRetryCatalog} size="sm" type="button" variant="outline">Retry history</Button> : null}
          </div>
        ) : null}
        {entries.length ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-4">
              <div className="grid w-full min-w-0 items-center @md/library:max-w-sm @md/library:flex-1">
                <Search aria-hidden="true" className="pointer-events-none z-10 col-start-1 row-start-1 ml-3 size-4 text-muted-foreground" />
                <Input
                  ref={searchInput}
                  aria-describedby={canBrowse ? browseHint : undefined}
                  aria-keyshortcuts={canBrowse ? "ArrowDown" : undefined}
                  aria-label="Search past transcripts"
                  autoComplete="off"
                  autoCorrect="off"
                  className="col-start-1 row-start-1 pr-10 pl-9"
                  onChange={(event) => updateSearch(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape" && searchFilter) {
                      event.stopPropagation();
                      clearSearch();
                    }
                  }}
                  placeholder="Search past transcripts"
                  spellCheck={false}
                  value={searchFilter}
                />
                {searchFilter && (
                  <Button
                    aria-label="Clear search"
                    className="col-start-1 row-start-1 mr-1 justify-self-end"
                    onClick={clearSearch}
                    size="icon-sm"
                    type="button"
                    variant="ghost"
                  >
                    <X />
                  </Button>
                )}
              </div>
              {transcribeButton}
            </div>
            <ScrollArea
              aria-busy={indexingBodies || undefined}
              className="h-[min(620px,calc(100vh-230px))] pr-3"
            >
              {searchDisplay === "results" ? (
                <HistoryResults
                  browseHintId={canBrowse ? browseHint : undefined}
                  captureTitles={captureTitles}
                  actions={actions}
                  groups={visibleGroups}
                  hiddenCount={historyWindow.hiddenCount}
                  indexingBodies={indexingBodies}
                  loadPreviewText={loadPreviewText}
                  previewTextByPath={previewTextByPath}
                  nextLimit={historyWindow.nextLimit}
                  onRetrySearch={retrySearch}
                  matchedPassages={matchedPassages}
                  onSelect={selectEntry}
                  onShowOlder={(limit) => setExpandedPaths(new Set(filteredEntries.slice(0, limit).map((entry) => entry.outputPath)))}
                  selectedOutputPath={selectedOutputPath}
                  unavailablePreviewPaths={unavailablePreviewPaths}
                />
              ) : searchDisplay === "indexing" ? (
                <div
                  aria-live="polite"
                  className="flex items-center justify-center py-8 text-sm text-muted-foreground"
                >
                  Searching transcript text...
                </div>
              ) : searchDisplay === "unavailable" ? (
                <div className="flex flex-col items-center gap-3 py-8 text-sm text-muted-foreground">
                  <p>Some transcripts are unavailable. No available recordings match that search.</p>
                  <Button
                    onClick={retrySearch}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    Retry search
                  </Button>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-3 py-8 text-sm text-muted-foreground">
                  <p>No recordings match that search.</p>
                  <Button onClick={clearSearch} size="sm" type="button" variant="outline">
                    Show all recordings
                  </Button>
                </div>
              )}
            </ScrollArea>
          </>
        ) : catalogState === "ready" ? (
          <Empty className="min-h-64 gap-4 border-0 bg-muted px-6 py-8">
            <EmptyMedia className="size-14 rounded-2xl border-0 bg-accent text-primary">
              <FileAudio aria-hidden="true" className="size-7" weight="duotone" />
            </EmptyMedia>
            <div>
              <EmptyTitle className="text-xl tracking-tight">No recordings yet</EmptyTitle>
              <EmptyDescription className="mt-1 text-sm">
                Finished transcriptions will appear here, grouped by day.
              </EmptyDescription>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
                {transcribeButton}
                {onOpenHelp ? (
                  <Button className="h-auto px-0 text-muted-foreground" onClick={onOpenHelp} size="sm" type="button" variant="link">
                    Learn more
                  </Button>
                ) : null}
              </div>
            </div>
          </Empty>
        ) : null}
      </CardContent>
    </Card>
  );
}

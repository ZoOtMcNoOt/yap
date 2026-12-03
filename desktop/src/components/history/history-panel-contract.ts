import type { currentHistoryCalendar } from "@/lib/display-format";
import type { TranscriptHistoryEntry } from "@/history-model";

export type HistoryEntryActions = {
  onCopy: (entry: TranscriptHistoryEntry) => void;
  onDelete: (entry: TranscriptHistoryEntry) => void;
  onDeleteRecoverable: (entry: TranscriptHistoryEntry) => void;
  onExportRecovered: (sessionId: string) => void;
  onHide: (entry: TranscriptHistoryEntry, trigger: HTMLButtonElement) => void;
  onOpen: (entry: TranscriptHistoryEntry) => void;
  onPreview: (entry: TranscriptHistoryEntry) => void;
  onRecover: (entry: TranscriptHistoryEntry) => void;
  onReveal: (entry: TranscriptHistoryEntry) => void;
};

export type HistoryPanelProps = Omit<HistoryEntryActions, "onHide"> & {
  authorityRevision: string;
  onHide: (entry: TranscriptHistoryEntry, beforeRemoval: () => void) => Promise<void>;
  calendar: ReturnType<typeof currentHistoryCalendar>;
  captureTitles: ReadonlyMap<string, string>;
  entries: TranscriptHistoryEntry[];
  catalogState?: "loading" | "ready" | "error";
  onRetryCatalog?: () => void;
  onLoadPreviewText?: (entry: TranscriptHistoryEntry) => Promise<string>;
  onOpenHelp?: () => void;
  onTranscribe?: () => void;
  onSelect: (entry: TranscriptHistoryEntry, searchQuery?: string) => void;
  selectedOutputPath?: string;
};

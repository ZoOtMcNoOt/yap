import { useEffect, useId, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { TranscriptResultSummaryLine } from "@/components/transcript-result-summary";
import type { TranscriptHistoryEntry } from "@/history-model";

export function HistoryEntryPreview({
  entry,
  onLoadPreviewText,
  previewText,
  onReview,
}: {
  entry: TranscriptHistoryEntry;
  onLoadPreviewText?: (entry: TranscriptHistoryEntry) => Promise<string>;
  previewText?: string;
  onReview?: (origin?: DOMRect) => void;
}) {
  const [loading, setLoading] = useState(false);
  const [visible, setVisible] = useState(false);
  const previewId = useId();
  const buttonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    setVisible(false);
  }, [entry.outputPath]);

  useEffect(() => {
    if (!onLoadPreviewText || visible) return;
    const button = buttonRef.current;
    if (!button || !("IntersectionObserver" in window)) {
      setVisible(true);
      return;
    }

    const observer = new IntersectionObserver(
      ([item]) => {
        if (!item?.isIntersecting) return;
        setVisible(true);
        observer.disconnect();
      },
      { rootMargin: "240px 0px" },
    );
    observer.observe(button);
    return () => observer.disconnect();
  }, [entry.outputPath, onLoadPreviewText, visible]);

  useEffect(() => {
    if (!onLoadPreviewText || !visible || previewText !== undefined) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    const finish = () => {
      if (!cancelled) setLoading(false);
    };
    void onLoadPreviewText(entry).then(finish, finish);
    return () => {
      cancelled = true;
    };
  }, [entry, onLoadPreviewText, previewText, visible]);

  if (!onLoadPreviewText) {
    return (
      <span className="flex min-w-0 flex-col gap-1">
        <span className="truncate font-medium">{entry.name}</span>
        <TranscriptResultSummaryLine summary={entry.resultSummary} />
      </span>
    );
  }

  const label = previewText === undefined
    ? (loading ? "Loading transcript..." : entry.name)
    : previewText.trim() || "Empty transcript.";

  return (
    <Button
      ref={buttonRef}
      aria-describedby={label !== entry.name ? previewId : undefined}
      aria-label={`Review recording ${entry.name}`}
      className="h-auto w-full min-w-0 justify-start rounded-sm p-0 text-left font-medium hover:bg-transparent hover:underline"
      onClick={(event) => {
        event.stopPropagation();
        const row = event.currentTarget.closest("[data-history-entry-row]");
        onReview?.(row?.getBoundingClientRect());
      }}
      size="sm"
      type="button"
      variant="ghost"
    >
      <span className="flex min-w-0 flex-col gap-1">
        <span className="block w-full truncate text-left font-medium">{entry.name}</span>
        {label !== entry.name && (
          <span id={previewId} className="line-clamp-4 wrap-anywhere whitespace-normal text-left font-normal text-muted-foreground">{label}</span>
        )}
        <TranscriptResultSummaryLine summary={entry.resultSummary} />
      </span>
    </Button>
  );
}

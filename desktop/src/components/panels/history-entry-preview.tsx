import { useEffect, useId, useRef, useState } from "react";

import type { HistorySearchPassage } from "@/components/history/history-search";
import { Button } from "@/components/ui/button";
import { TranscriptResultSummaryLine } from "@/components/transcript-result-summary";
import type { TranscriptHistoryEntry } from "@/history-model";

export function HistoryEntryPreview({
  entry,
  name = entry.name,
  wrapTitle,
  onLoadPreviewText,
  previewText,
  onReview,
  passage,
}: {
  entry: TranscriptHistoryEntry;
  name?: string;
  wrapTitle?: boolean;
  onLoadPreviewText?: (entry: TranscriptHistoryEntry) => Promise<string>;
  previewText?: string;
  onReview?: () => void;
  passage?: HistorySearchPassage;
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

  const match = passage?.match;

  if (!onLoadPreviewText) {
    return (
      <span className="flex min-w-0 flex-col gap-1">
        <span className="truncate font-medium">{name}</span>
        <TranscriptResultSummaryLine summary={entry.resultSummary} />
      </span>
    );
  }

  const label = passage?.text ?? (previewText === undefined
    ? (loading ? "Loading transcript..." : entry.name)
    : previewText.trim() || "Empty transcript.");

  return (
    <Button
      ref={buttonRef}
      aria-describedby={label !== entry.name ? previewId : undefined}
      aria-label={`Review recording ${name}`}
      data-history-result
      className="group h-auto w-full min-w-0 justify-start rounded-sm p-0 text-left font-medium hover:bg-transparent active:scale-100"
      onClick={(event) => {
        event.stopPropagation();
        onReview?.();
      }}
      size="sm"
      type="button"
      variant="ghost"
    >
      <span className="flex min-w-0 flex-col gap-1">
        <span className={`recording-title block w-full text-left text-[15px] font-semibold group-hover:underline group-focus-visible:underline @max-sm/library:whitespace-normal @max-sm/library:wrap-anywhere ${wrapTitle ? "whitespace-normal wrap-anywhere" : "truncate"}`}>{name}</span>
        {label !== entry.name && (
          <span id={previewId} className={`line-clamp-2 wrap-anywhere whitespace-normal text-left font-normal text-muted-foreground ${match ? "@max-sm/library:line-clamp-3" : ""}`}>
            {match ? (
              <>
                {label.slice(0, match.start)}
                <mark className="passage-match">{label.slice(match.start, match.end)}</mark>
                {label.slice(match.end)}
              </>
            ) : label}
          </span>
        )}
        <TranscriptResultSummaryLine className="whitespace-normal wrap-anywhere" summary={entry.resultSummary} />
      </span>
    </Button>
  );
}

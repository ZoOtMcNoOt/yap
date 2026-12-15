import { useId, useLayoutEffect, useRef, useState } from "react";
import { readAcceptedWordTimings, type AcceptedWordTiming } from "@/accepted-word-timings";
import { Button } from "@/components/ui/button";
import { formatElapsed } from "@/lib/display-format";
import type { PublishedTranscriptCorrection } from "@/transcript-correction";

const pageSize = 20;

function clock(ms: number) {
  return `${formatElapsed(Math.floor(ms / 1000))}.${String(ms % 1000).padStart(3, "0")}`;
}

export function AcceptedWordTimings({ path, revision, acceptedRevisionSha256, exportBusy, onRefresh, onExport, onListenToOriginal, onFindOriginalWord }: {
  path: string;
  revision: PublishedTranscriptCorrection;
  acceptedRevisionSha256: string;
  exportBusy: boolean;
  onListenToOriginal?: (opener: HTMLButtonElement) => void;
  onFindOriginalWord?: (opener: HTMLButtonElement, sourceResultSha256: string) => void;
  onRefresh?: () => Promise<void>;
  onExport: (button: HTMLButtonElement) => void;
}) {
  const panelId = useId();
  const generation = useRef(0);
  const [open, setOpen] = useState(false);
  const [timing, setTiming] = useState<AcceptedWordTiming>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [page, setPage] = useState(0);
  const tableRef = useRef<HTMLTableElement>(null);
  const start = page * pageSize;

  useLayoutEffect(() => {
    const table = tableRef.current;
    table?.focus({ preventScroll: true });
    table?.scrollIntoView({ block: "start" });
  }, [page]);

  const read = async () => {
    const request = ++generation.current;
    setTiming(undefined);
    setLoading(true);
    setError("");
    try {
      const result = await readAcceptedWordTimings(path, revision, acceptedRevisionSha256);
      if (request === generation.current) setTiming(result);
    } catch (cause) {
      if (request === generation.current) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (request === generation.current) setLoading(false);
    }
  };
  return (
    <div className="min-w-0 rounded-lg border p-3 text-sm">
      <Button
        aria-controls={panelId}
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
          if (open) {
            generation.current++;
            setPage(0);
            setTiming(undefined);
            setError("");
            setLoading(false);
          } else {
            void read();
          }
        }}
        type="button"
        variant="outline"
      >
        Word timings for revision {revision.revision}
      </Button>
      <div id={panelId} hidden={!open}>
        {loading && <p role="status" className="mt-2">Reading source word timings…</p>}
        {error && <div className="mt-2 grid justify-items-start gap-2">
          <p role="alert">{error}</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => void read()}>Retry word timings</Button>
            {onRefresh && <Button variant="outline" disabled={exportBusy} onClick={() => void onRefresh()}>Refresh saved corrections</Button>}
          </div>
        </div>}
        {timing?.status === "noSourceWords" && <p className="mt-2">This transcript has no saved word-level timing evidence.</p>}
        {timing?.status === "noUniqueMatch" && <p className="mt-2">This revision’s words could not all be matched uniquely to the timed original.</p>}
        {timing && timing.status !== "noSourceWords" && onFindOriginalWord && (
          <Button className="mt-2" type="button" variant="outline" onClick={event => onFindOriginalWord(event.currentTarget, revision.sourceRevisionSha256)}>
            Find in original recording
          </Button>
        )}
        {timing && onListenToOriginal && (
          <Button className="mt-2" type="button" variant="outline" onClick={event => onListenToOriginal(event.currentTarget)}>
            Listen to original recording
          </Button>
        )}
        {timing?.status === "matched" && <>
          <Button
            aria-disabled={exportBusy || undefined}
            className="mt-2 aria-disabled:pointer-events-none aria-disabled:opacity-50"
            onClick={(event) => { if (!exportBusy) onExport(event.currentTarget); }}
            title="Save all matched words and source intervals as JSON."
            type="button"
            variant="outline"
          >
            Export word timings
          </Button>
          <table
            ref={tableRef}
            tabIndex={timing.words.length > pageSize ? -1 : undefined}
            className="mt-3 w-full scroll-mt-3 text-left tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <caption className="pb-2 text-left text-muted-foreground">Times from the original recording</caption>
            <thead><tr><th scope="col">Word</th><th scope="col">Start</th><th scope="col">End</th></tr></thead>
            <tbody>{timing.words.slice(start, start + pageSize).map(word =>
              <tr key={word.sourceWordIndex}>
                <td className="break-all pr-2">{word.text}</td>
                <td className="pr-2">{clock(word.startMs)}</td><td>{clock(word.endMs)}</td>
              </tr>
            )}</tbody>
          </table>
          {timing.words.length > pageSize && <div className="mt-2 flex flex-wrap items-center gap-2">
            <Button variant="outline" disabled={!page} onClick={() => setPage(page - 1)}>Previous words</Button>
            <span aria-live="polite">{start + 1}–{Math.min(start + pageSize, timing.words.length)} of {timing.words.length}</span>
            <Button variant="outline" disabled={start + pageSize >= timing.words.length} onClick={() => setPage(page + 1)}>Next words</Button>
          </div>}
        </>}
      </div>
    </div>
  );
}

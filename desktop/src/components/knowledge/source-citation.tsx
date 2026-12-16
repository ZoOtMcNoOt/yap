import { CaretLeft } from "@phosphor-icons/react/CaretLeft";
import { CaretRight } from "@phosphor-icons/react/CaretRight";
import { Graph } from "@phosphor-icons/react/Graph";
import { useId, type ReactNode } from "react";

import { CopyReviewValue } from "@/components/knowledge/copy-proposal-reference";
import { Button } from "@/components/ui/button";
import type { LibrarianEvidenceItem } from "@/librarian";

export type SourceExploration = {
  pending: boolean;
  open: (citation: LibrarianEvidenceItem, trigger: HTMLButtonElement) => void;
};

// Each response belongs to one generation. Keep result order and source
// numbers intact, even when a later passage ranks ahead of an earlier one.
export function usePassageOrder(items: readonly LibrarianEvidenceItem[]) {
  const scope = useId();
  return items.map((item, index) => {
    const matches = items.flatMap((candidate, source) =>
      candidate.conceptId === item.conceptId && candidate.sourceRevision === item.sourceRevision &&
      candidate.contentSha256 === item.contentSha256
        ? [{ source, start: candidate.charStart }] : []
    ).sort((a, b) => a.start - b.start);
    if (matches.length < 2 || matches.some(({ start }, i) =>
      !Number.isSafeInteger(start) || start < 0 || start === matches[i - 1]?.start
    )) return;
    const sources = matches.map(match => match.source);
    return { scope, sources, position: sources.indexOf(index) };
  });
}

type PassageOrder = { scope: string; sources: number[]; position: number };

function PassageSteps({ order }: { order: PassageOrder }) {
  const { scope, position, sources } = order;
  function step(delta: -1 | 1) {
    const target = sources[position + delta];
    const direction = delta === -1 ? "Earlier" : "Later";
    const label = target !== undefined ? `${direction} passage, Source ${target + 1}` : `${direction} passage`;
    return (
      <Button
        aria-label={label}
        disabled={target === undefined}
        onClick={() => {
          const heading = document.getElementById(`${scope}-${target}`);
          heading?.focus({ preventScroll: true });
          heading?.scrollIntoView({ block: "start" });
        }}
        size="icon-sm"
        title={label}
        type="button"
        variant="ghost"
      >
        {delta === -1 ? <CaretLeft /> : <CaretRight />}
      </Button>
    );
  }
  return (
    <div role="group" aria-label="Cited passages in document order" className="flex items-center rounded-lg bg-muted text-xs font-medium tabular-nums">
      {step(-1)}
      <span className="px-1" id={`${scope}-${sources[position]}-order`}>Passage {position + 1} of {sources.length}</span>
      {step(1)}
    </div>
  );
}

export function SourceCitation({
  citation,
  index,
  order,
  children,
  exploration,
  copyable = false,
}: {
  citation: LibrarianEvidenceItem;
  index: number;
  order?: PassageOrder;
  children?: ReactNode;
  exploration?: SourceExploration;
  copyable?: boolean;
}) {
  const name =
    citation.conceptId.split("/").pop()?.replace(/[-_]+/g, " ") ||
    citation.conceptId;
  const citationLine = [
    `Concept: ${JSON.stringify(citation.conceptId)}`,
    `Revision: ${JSON.stringify(citation.sourceRevision)}`,
    `SHA-256: ${citation.contentSha256}`,
    `Characters: [${citation.charStart}, ${citation.charEnd})`,
  ].join(" · ");
  return (
    <div className="grid min-w-0 grid-cols-1 gap-2 border-l-2 border-primary/40 pl-3 focus-within:border-primary">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p
          className="min-w-0 scroll-mt-4 wrap-anywhere rounded-sm text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-describedby={order && `${order.scope}-${index}-order`}
          id={order && `${order.scope}-${index}`}
          tabIndex={order ? -1 : undefined}
        >
          Source {index + 1} · {name}
        </p>
        {order && <PassageSteps order={order} />}
      </div>
      <blockquote className="whitespace-pre-wrap break-words text-[15px] leading-7">
        {citation.text}
      </blockquote>
      <details className="group min-w-0 text-xs leading-5 text-muted-foreground">
        <summary className="flex w-fit cursor-pointer list-none items-center gap-1 rounded-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
          <CaretRight aria-hidden="true" className="size-3 shrink-0 group-open:rotate-90" />
          Source {index + 1} details
        </summary>
        <p className="mt-2 break-all">{citation.conceptId}</p>
        <p>
          <span className="wrap-anywhere">{citation.sourceRevision}</span> · characters{" "}
          <span className="inline-block max-w-full wrap-anywhere">
            {citation.charStart}–{citation.charEnd}
          </span>
        </p>
        {copyable && (
          <>
            <p className="mb-2 break-all">SHA-256: {citation.contentSha256}</p>
            <CopyReviewValue
              label={`Copy passage with citation for Source ${index + 1}`}
              name="Passage with citation"
              value={`${citation.text}\n\n${citationLine}`}
            />
          </>
        )}
      </details>
      {(exploration || copyable) && (
        <div className="flex flex-wrap items-start gap-2">
          {exploration && (
            <Button
              aria-label={`Explore connections for Source ${index + 1}`}
              className="h-auto min-h-9 max-w-full whitespace-normal bg-primary/10 text-primary hover:bg-primary/15 aria-disabled:opacity-50"
              aria-disabled={exploration.pending || undefined}
              onClick={(event) => {
                if (!exploration.pending) exploration.open(citation, event.currentTarget);
              }}
              type="button"
              variant="secondary"
            >
              <Graph aria-hidden="true" /> Explore connections
            </Button>
          )}
          {copyable && (
            <CopyReviewValue
              label={`Copy source citation for Source ${index + 1}`}
              name="Source citation"
              value={citationLine}
            />
          )}
        </div>
      )}
      {children}
    </div>
  );
}

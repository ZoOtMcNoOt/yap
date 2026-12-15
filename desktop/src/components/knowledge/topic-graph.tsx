import { ArrowLeft } from "@phosphor-icons/react/ArrowLeft";
import { ArrowRight } from "@phosphor-icons/react/ArrowRight";
import { Graph } from "@phosphor-icons/react/Graph";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { KnowledgeNeighborhood } from "@/knowledge-connections";

const pageSize = 4;

export function readable(value: string) {
  return value.replace(/[_-]/g, " ");
}

export function TopicGraph({
  graph,
  select,
  selected,
}: {
  graph: KnowledgeNeighborhood;
  select: (id: string | null) => void;
  selected: string | null;
}) {
  const { relationships, nodes, conceptId } = graph;
  const root = nodes.find((node) => node.conceptId === conceptId)!;
  const [page, setPage] = useState(() => {
    // Returning from List should show the inspected link, even on a later page.
    const index = relationships.findIndex(
      (edge) => edge.relationshipId === selected,
    );
    return Math.floor(Math.max(0, index) / pageSize);
  });
  const start = page * pageSize;
  const links = relationships.slice(start, start + pageSize);
  const end = start + links.length;
  function changePage(next: number) {
    setPage(next);
    select(null);
  }

  return (
    <div
      className="connection-map grid min-w-0 gap-3 rounded-xl border bg-background p-3"
      data-testid="knowledge-topic-graph"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p role="status" className="text-xs font-medium tabular-nums text-muted-foreground">
          {relationships.length > pageSize ? `${start + 1}–${end} of ` : ""}
          {relationships.length} reviewed {relationships.length === 1 ? "link" : "links"}
        </p>
        {relationships.length > pageSize ? (
          <div className="flex gap-1">
            <Button
              size="icon-sm"
              type="button"
              variant="outline"
              aria-label="Previous connections"
              disabled={!page}
              onClick={() => changePage(page - 1)}
            >
              <ArrowLeft />
            </Button>
            <Button
              size="icon-sm"
              type="button"
              variant="outline"
              aria-label="Next connections"
              disabled={end === relationships.length}
              onClick={() => changePage(page + 1)}
            >
              <ArrowRight />
            </Button>
          </div>
        ) : null}
      </div>
      <div className="grid min-h-36 min-w-0 grid-cols-[34%_1fr] items-center">
        <div className="relative z-10 min-w-0 rounded-xl bg-primary p-3 text-primary-foreground shadow-sm">
          <Graph className="mb-2 size-5" aria-hidden="true" />
          <p className="line-clamp-3 break-words text-sm font-semibold">{root.title}</p>
          <p className="mt-1 break-words text-xs">{readable(root.type)}</p>
        </div>
        <div className="grid min-w-0">
          {links.map((edge, index) => {
            const outgoing = edge.sourceConceptId === conceptId;
            const peerId = outgoing ? edge.targetConceptId : edge.sourceConceptId;
            const peer = nodes.find((node) => node.conceptId === peerId)!;
            const from = outgoing ? root : peer;
            const to = outgoing ? peer : root;
            const label = `${from.title} ${readable(edge.type)} ${to.title}`;
            const Arrow = outgoing ? ArrowRight : ArrowLeft;
            // Each row is one viewBox high. All paths meet the root at the
            // midpoint of the visible rows regardless of text size or width.
            const y = (links.length / 2 - index) * 100;
            return (
              <div
                key={edge.relationshipId}
                className="connection-branch grid h-20 min-w-0 grid-cols-[24%_1fr] grid-rows-1 items-center"
                data-selected={edge.relationshipId === selected}
              >
                <svg
                  aria-hidden="true"
                  className="pointer-events-none h-full min-h-0 w-full overflow-visible text-input"
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                >
                  <path
                    d={`M 0 ${y} C 50 ${y}, 50 50, 100 50`}
                    fill="none"
                    stroke="currentColor"
                    pathLength="1"
                    data-outgoing={outgoing}
                    strokeWidth="1.5"
                    vectorEffect="non-scaling-stroke"
                  />
                </svg>
                <button
                  type="button"
                  aria-label={label}
                  aria-description={`Inspect link ${start + index + 1} of ${relationships.length}`}
                  title={label}
                  aria-pressed={selected === edge.relationshipId}
                  onClick={() => select(edge.relationshipId)}
                  className="grid h-[4.5rem] min-w-0 content-center gap-1 rounded-xl border bg-card px-3 text-left shadow-xs outline-none hover:border-primary focus-visible:control-focus aria-pressed:border-primary aria-pressed:bg-accent"
                >
                  <span className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-primary">
                    <Arrow weight="bold" className="size-4 shrink-0" aria-hidden="true" />
                    <span className="truncate">{readable(edge.type)}</span>
                  </span>
                  <span className="line-clamp-2 break-words text-sm font-semibold leading-4">
                    {peer.title}
                  </span>
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

import { CaretRight } from "@phosphor-icons/react/CaretRight";
import { FileAudio } from "@phosphor-icons/react/FileAudio";
import type { LibrarianEvidenceItem } from "@/librarian";
import type { ConnectionNode, RecordingLookup, RecordingPassages, ReviewedRecording } from "@/knowledge-connections";
import { ArrowRight } from "@phosphor-icons/react/ArrowRight";
import { ArrowUUpLeft } from "@phosphor-icons/react/ArrowUUpLeft";
import { Graph } from "@phosphor-icons/react/Graph";
import { ListBullets } from "@phosphor-icons/react/ListBullets";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Spinner } from "@/components/ui/spinner";
import { readable, TopicGraph } from "./topic-graph";
import type { useKnowledgeConnections } from "./use-knowledge-connections";

const authorityLabels = {
  asserted: "Source assertion",
  human_confirmed: "Confirmed by a person",
  derived: "Derived from source",
};

type SourceReturn = {
  label: string;
  restore: () => void;
  generation: string;
  citation: LibrarianEvidenceItem;
  citations: readonly LibrarianEvidenceItem[];
};

function recordingPassages(root: ConnectionNode, result: SourceReturn, recording: ReviewedRecording): RecordingPassages | undefined {
  const selected = result.citations.indexOf(result.citation) + 1;
  // Keep the numbers from the original answer or search, even if another
  // recording appears between two passages from this one.
  const items = result.citations.flatMap((item, index) =>
    item.conceptId === root.conceptId && item.sourceRevision === root.sourceRevision &&
    item.contentSha256 === root.contentSha256 && item.charEnd - item.charStart === Array.from(item.text).length
      ? [{ source: index + 1, text: item.text, charStart: item.charStart }] : []
  );
  if (items.some(item => item.source === selected)) {
    const { transcriptSha256, transcriptCharStart } = recording;
    return { selected, items, transcriptSha256, transcriptCharStart };
  }
}

export function ConnectionsPanel({
  recordingForMeeting,
  control,
  sourceReturn,
  onReviewProposals,
}: {
  recordingForMeeting?: RecordingLookup;
  control: ReturnType<typeof useKnowledgeConnections>;
  sourceReturn?: SourceReturn;
  onReviewProposals?: () => void;
}) {
  const [view, setView] = useState<"graph" | "list">("graph");
  const [copyNotice, setCopyNotice] = useState("");
  const detailsHeading = useRef<HTMLHeadingElement>(null);
  const graph = control.graph;
  const preview = useRef<HTMLQuoteElement>(null);
  const topicHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!graph) return;
    // A fast response can arrive before the browser blurs the source
    // button in the hidden source tab. Leave other visible controls alone.
    const focused = document.activeElement;
    if (focused === document.body || !focused?.getClientRects().length) {
      topicHeading.current?.focus();
      preview.current?.scrollIntoView({ block: "nearest" });
    }
  }, [graph]);
  const root = graph?.nodes.find((node) => node.conceptId === graph.conceptId);
  const recording = graph?.recording && recordingForMeeting?.(graph.recording);
  const passages = recording && graph?.recording && root && sourceReturn && sourceReturn.generation === graph.generationSha256
    ? recordingPassages(root, sourceReturn, graph.recording) : undefined;
  const passage = passages && sourceReturn?.citation.text;
  const selected = control.selected;
  const source = graph?.nodes.find(
    (node) => node.conceptId === selected?.sourceConceptId,
  );
  const target = graph?.nodes.find(
    (node) => node.conceptId === selected?.targetConceptId,
  );
  const peer =
    selected && graph
      ? graph.nodes.find(
          (node) =>
            node.conceptId ===
            (selected.sourceConceptId === graph.conceptId
              ? selected.targetConceptId
              : selected.sourceConceptId),
        )
      : null;
  const disabled =
    !control.available || control.pending || control.checkingAuthority;
  const resultsVisible = control.available && !control.checkingAuthority;
  const connections = useRef<HTMLDivElement>(null);
  function select(id: string | null) {
    control.setSelectedEdge(id);
    setCopyNotice("");
    if (id === null) return;
    // Move focus to the inspected source without requiring pointer scrolling.
    requestAnimationFrame(() => {
      const heading = detailsHeading.current;
      heading?.closest("aside")?.scrollIntoView({ block: "nearest" });
      heading?.focus();
    });
  }
  async function copyCitation() {
    if (!selected || !source || !target) return;
    const citation = selected.citation;
    try {
      await navigator.clipboard.writeText(
        `${source.title} → ${target.title}: ${readable(selected.type)} (${authorityLabels[selected.authority]})\n${citation.sourcePath}\nRevision: ${citation.sourceRevision}\nSHA-256: ${citation.contentSha256}${citation.charStart === null ? "" : `\nCharacters: ${citation.charStart}–${citation.charEnd}`}`,
      );
      setCopyNotice("Source citation copied.");
    } catch {
      setCopyNotice(
        "Citation could not be copied. You can select the source details below.",
      );
    }
  }
  const returnToSource = sourceReturn ? (
    <Button
      variant="ghost"
      size="sm"
      className="w-fit"
      onClick={sourceReturn.restore}
      type="button"
    >
      <ArrowUUpLeft /> {sourceReturn.label}
    </Button>
  ) : null;
  return (
    <section className="grid min-w-0 gap-5" aria-label="Knowledge connections">
      {!graph ? returnToSource : null}
      {!graph && !sourceReturn ? (
        <div>
          <h3 className="text-xl font-semibold tracking-tight">
            Follow an idea.
          </h3>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-muted-foreground">
            See how reviewed topics connect, and the source behind every link.
          </p>
        </div>
      ) : null}
      {!control.available ? (
        <p
          role="status"
          className="rounded-lg border bg-background p-4 text-sm"
        >
          Connections are unavailable on this server. Local recording and saved
          transcripts are still available.
        </p>
      ) : null}
      <form
        className={sourceReturn && !control.topics && !control.error
          ? "hidden"
          : "flex min-w-0 flex-wrap items-end gap-2"}
        onSubmit={(event) => {
          event.preventDefault();
          void control.browse();
        }}
      >
        <div className="grid min-w-0 flex-1 basis-48 gap-2">
          <label
            className="text-sm font-medium"
            htmlFor="connections-topic-search"
          >
            Find a topic
          </label>
          <Input
            id="connections-topic-search"
            value={control.search}
            maxLength={128}
            placeholder="A project, decision, or conversation…"
            disabled={disabled || !control.topics}
            onChange={(event) => control.setSearch(event.target.value)}
          />
        </div>
        {control.topics ? (
          <Button disabled={disabled} type="submit">
            Find topics
          </Button>
        ) : (
          <Button
            disabled={disabled}
            type="button"
            onClick={(event) => {
              // The response can replace this control with a form submit before
              // the click default runs. Admit exactly one native read.
              event.preventDefault();
              void control.browse(true);
            }}
          >
            Browse topics
          </Button>
        )}
        {control.topics ? (
          <Button
            disabled={disabled}
            type="button"
            variant="outline"
            onClick={(event) => {
              // The response can replace this control with a form submit before
              // the click default runs. Admit exactly one native read.
              event.preventDefault();
              void control.browse(true);
            }}
          >
            Refresh topics
          </Button>
        ) : null}
      </form>
      {control.pending ? (
        <div role="status" className="flex items-center gap-3 text-sm">
          <Spinner className="size-4" /> Loading connections…
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void control.cancel()}
          >
            Cancel exploration
          </Button>
        </div>
      ) : null}
      {control.checkingAuthority ? (
        <p role="status" className="text-sm text-muted-foreground">
          Checking your connection…
        </p>
      ) : null}
      {control.error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 rounded-lg border p-3 text-sm"
        >
          <p className="min-w-0 flex-1 basis-48">{control.error}</p>
          <Button
            type="button"
            disabled={disabled}
            variant="outline"
            size="sm"
            onClick={() => void control.retry()}
          >
            Try again
          </Button>
        </div>
      ) : null}
      {resultsVisible && control.topics && !graph && !control.pending ? (
        <div className="grid gap-3">
          <h4 className="text-sm font-semibold">Reviewed topics</h4>
          {control.topics.nodes.length ? (
            <ul className="grid min-w-0 gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {control.topics.nodes.map((node) => (
                <li key={node.conceptId} className="min-w-0">
                  <button
                    type="button"
                    className="flex h-full w-full min-w-0 items-center justify-between gap-3 rounded-xl border bg-background p-4 text-left outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
                    disabled={disabled}
                    onClick={() => void control.explore(node, [])}
                  >
                    <span className="min-w-0">
                      <span className="block break-words text-sm font-semibold">
                        {node.title}
                      </span>
                      <span className="mt-1 block text-xs text-muted-foreground">
                        {readable(node.type)}
                      </span>
                    </span>
                    <ArrowRight
                      className="size-4 shrink-0 text-primary"
                      aria-hidden="true"
                    />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p
              role="status"
              className="rounded-lg border border-dashed p-5 text-sm text-muted-foreground"
            >
              No reviewed topics are available for this search. Try another
              title or check your organization’s knowledge access.
            </p>
          )}
          {control.topics.hasMore ? (
            <p className="text-xs text-muted-foreground">
              Showing 12 topics you can access. Refine your search to find
              others.
            </p>
          ) : null}
        </div>
      ) : null}
      {resultsVisible && graph && root ? (
        <div className="grid min-w-0 gap-4">
          <nav
            aria-label="Exploration path"
            className="flex min-w-0 flex-wrap items-center gap-1 text-sm"
          >
            {returnToSource ?? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={disabled}
                onClick={() => void control.browse(true)}
              >
                <ArrowUUpLeft /> Topics
              </Button>
            )}
            {!recording && control.trail.map((node, index) => (
              <span
                key={`${node.conceptId}-${index}`}
                className="flex min-w-0 items-center gap-1"
              >
                <span aria-hidden="true" className="text-muted-foreground">
                  /
                </span>
                <button
                  type="button"
                  className="max-w-full break-words rounded px-2 py-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  disabled={disabled}
                  aria-current={
                    index === control.trail.length - 1 ? "page" : undefined
                  }
                  onClick={() => void control.back(index)}
                >
                  {node.title}
                </button>
              </span>
            ))}
          </nav>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h4
              ref={topicHeading}
              tabIndex={-1}
              className="min-w-0 break-words rounded text-lg font-semibold outline-none focus-visible:control-focus"
            >
              {root.title}
            </h4>
            {graph.relationships.length ? <div
              role="group"
              aria-label="Connection view"
              className="flex rounded-lg border bg-muted p-1"
            >
              <Button
                type="button"
                size="sm"
                variant={view === "graph" ? "secondary" : "ghost"}
                aria-pressed={view === "graph"}
                onClick={() => setView("graph")}
              >
                <Graph />
                Graph
              </Button>
              <Button
                type="button"
                size="sm"
                variant={view === "list" ? "secondary" : "ghost"}
                aria-pressed={view === "list"}
                onClick={() => setView("list")}
              >
                <ListBullets />
                List
              </Button>
            </div> : null}
          </div>
          {graph.hasMore ? (
            <p className="text-sm text-muted-foreground">
              Showing 16 reviewed connections. Explore a neighboring topic for
              its own connections.
            </p>
          ) : null}
          {recording ? (
            <section
              aria-label="Meeting source"
              className="grid min-w-0 gap-4 rounded-xl border bg-muted/40 p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex min-w-0 items-center gap-3">
                  <FileAudio weight="duotone" className="size-8 shrink-0 text-primary" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-muted-foreground">Original recording in History</p>
                    <p className="mt-1 break-words text-sm font-semibold">{recording.name}</p>
                  </div>
                </div>
                <Button
                  type="button"
                  aria-disabled={disabled}
                  onClick={async (event) => {
                    if (disabled) return;
                    const opener = event.currentTarget;
                    if (await control.confirmRecording() && opener.isConnected) recording.open(opener, passages);
                  }}
                >
                  Open original recording <ArrowRight />
                </Button>
              </div>
              {passage && (
                <blockquote
                  ref={preview}
                  className="line-clamp-3 scroll-mb-4 whitespace-pre-wrap wrap-anywhere border-l-2 border-primary/50 pl-3 text-sm leading-6"
                >
                  {passage}
                </blockquote>
              )}
              <div className="grid min-w-0 gap-1 border-t pt-3">
                <p className="break-all text-sm">{root.sourcePath}</p>
                <SourceDetails source={root} />
              </div>
            </section>
          ) : !graph.relationships.length ? (
            <p
              role="status"
              className="rounded-lg border border-dashed p-5 text-sm"
            >
              This reviewed topic has no connections in your current view.
            </p>
          ) : (
            <div className="grid min-w-0 items-start gap-4 min-[900px]:grid-cols-[minmax(0,1fr)_minmax(240px,0.76fr)]">
              <div ref={connections} className="grid min-w-0 gap-2">
                {view === "graph" ? (
                  <>
                    <TopicGraph
                      graph={graph}
                      select={select}
                      selected={selected?.relationshipId ?? null}
                    />
                    <p className="text-xs leading-5 text-muted-foreground">
                      Arrows show which way each link goes.
                    </p>
                  </>
                ) : (
                  <ul
                    aria-label="Reviewed connections"
                    className="grid min-w-0 gap-2"
                  >
                    {graph.relationships.map((edge) => {
                      const from = graph.nodes.find(
                        (node) => node.conceptId === edge.sourceConceptId,
                      )!;
                      const to = graph.nodes.find(
                        (node) => node.conceptId === edge.targetConceptId,
                      )!;
                      return (
                        <li className="min-w-0" key={edge.relationshipId}>
                          <button
                            type="button"
                            aria-pressed={
                              selected?.relationshipId === edge.relationshipId
                            }
                            className="w-full min-w-0 rounded-xl border bg-background p-4 text-left outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-primary aria-pressed:bg-accent"
                            onClick={() => select(edge.relationshipId)}
                          >
                            <span className="block break-words text-sm font-semibold">
                              {from.title} → {to.title}
                            </span>
                            <span className="mt-1 block break-words text-sm">
                              {readable(edge.type)}
                            </span>
                            <span className="mt-2 block text-xs text-muted-foreground">
                              {authorityLabels[edge.authority]}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
              <aside
                className="grid min-w-0 gap-3 rounded-xl border bg-background p-4 lg:sticky lg:top-4"
                aria-label="Connection source details"
              >
                <h5
                  ref={detailsHeading}
                  tabIndex={-1}
                  className="rounded text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {selected ? "Why these topics connect" : "Inspect a connection"}
                </h5>
                {selected && source && target ? (
                  <>
                    <p className="break-words text-sm leading-6">
                      <strong>{source.title}</strong> {readable(selected.type)}{" "}
                      <strong>{target.title}</strong>.
                    </p>
                    <Badge
                      variant="secondary"
                      className="w-fit whitespace-normal"
                    >
                      {authorityLabels[selected.authority]}
                    </Badge>
                    <p className="break-words text-sm text-muted-foreground">
                      {selected.citation.charStart === null
                        ? "Declared in reviewed source metadata."
                        : `Linked in source text, characters ${selected.citation.charStart}–${selected.citation.charEnd}.`}
                    </p>
                    <p className="break-all text-sm font-medium">
                      {selected.citation.sourcePath}
                    </p>
                    <SourceDetails source={selected.citation} />
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => void copyCitation()}
                      >
                        Copy source citation
                      </Button>
                      {peer && peer.conceptId !== graph.conceptId ? (
                        <Button
                          type="button"
                          size="sm"
                          className="h-auto min-h-8 max-w-full whitespace-normal text-left"
                          disabled={disabled}
                          onClick={() => void control.explore(peer)}
                        >
                          Explore {peer.title}
                          <ArrowRight />
                        </Button>
                      ) : null}
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="w-fit"
                      onClick={() =>
                        connections.current
                          ?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')
                          ?.focus()
                      }
                    >
                      <ArrowUUpLeft /> Back to connection
                    </Button>
                    {copyNotice ? (
                      <p role="status" className="text-xs">
                        {copyNotice}
                      </p>
                    ) : null}
                  </>
                ) : (
                  <p className="text-sm leading-6 text-muted-foreground">
                    Select a link to check its source or explore the next topic.
                  </p>
                )}
              </aside>
            </div>
          )}
          {!recording ? (
            <p className="text-xs leading-5 text-muted-foreground">
              Only reviewed relationships are shown here. Connection suggestions require
              human review before publication.
            </p>
          ) : null}
          {!recording && onReviewProposals ? (
            <Button
              className="w-fit"
              type="button"
              variant="outline"
              size="sm"
              onClick={onReviewProposals}
            >
              Review proposed changes
            </Button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function SourceDetails({ source }: { source: { sourceRevision: string; contentSha256: string } }) {
  return (
    <details className="group min-w-0 text-xs text-muted-foreground">
      <summary className="flex cursor-pointer list-none items-center gap-1 rounded py-1 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <CaretRight aria-hidden="true" className="size-3 shrink-0 group-open:rotate-90" />
        Source revision and fingerprint
      </summary>
      <dl className="mt-2 grid gap-2">
        <dt>Revision</dt>
        <dd className="break-all">
          {source.sourceRevision}
        </dd>
        <dt>SHA-256</dt>
        <dd className="break-all">
          {source.contentSha256}
        </dd>
      </dl>
    </details>
  );
}

import type { RecordingLookup } from "@/knowledge-connections";
import { ConnectionProposalComposer } from "@/components/curator/connection-proposal-composer";
import { useKnowledgeConnections } from "@/components/knowledge/use-knowledge-connections";
import { ConnectionsPanel } from "@/components/knowledge/connections-panel";
import { ConnectionProposalPanel } from "@/components/knowledge/connection-proposal-panel";
import { RebuildPanel } from "@/components/knowledge/rebuild-panel";
import type { ProposalHandoff } from "@/components/knowledge/use-connection-proposal";
import type { ServerConnectionSnapshot } from "@/server";
import { ArrowsClockwise } from "@phosphor-icons/react/ArrowsClockwise";
import { ChatCircleText } from "@phosphor-icons/react/ChatCircleText";
import { ClipboardText } from "@phosphor-icons/react/ClipboardText";
import { Graph } from "@phosphor-icons/react/Graph";
import { Scales } from "@phosphor-icons/react/Scales";
import { MagnifyingGlass } from "@phosphor-icons/react/MagnifyingGlass";
import { Repeat } from "@phosphor-icons/react/Repeat";
import { Tabs } from "radix-ui";
import { useEffect, useRef, useState } from "react";

import { useAnalystAnswer } from "@/components/analyst/use-analyst-answer";
import type { SourceExploration } from "@/components/knowledge/source-citation";
import { AnalystAnswerComposer } from "@/components/analyst/analyst-answer-composer";
import { CoordinatorBundleComposer } from "@/components/coordinator/coordinator-bundle-composer";
import { AuditorReportComposer } from "@/components/auditor/auditor-report-composer";
import { LibrarianEvidenceResults } from "@/components/librarian/librarian-evidence-results";
import { useLibrarianQuery } from "@/components/librarian/use-librarian-query";
import { StudentQuestionComposer } from "@/components/student/student-question-composer";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { RequestCancelButton } from "@/components/ui/request-cancel-button";
import { Card, CardContent } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import type { LibrarianEvidenceItem } from "@/librarian";

type SourceTask = "search" | "ask";

export function LibrarianPanel({
  analystAvailable = false,
  available,
  coordinatorAvailable = false,
  auditorAvailable = false,
  curatorAvailable = false,
  studentAvailable = false,
  onOpenSettings,
  recordingForMeeting,
  serverSnapshot,
}: {
  analystAvailable?: boolean;
  available: boolean;
  coordinatorAvailable?: boolean;
  auditorAvailable?: boolean;
  curatorAvailable?: boolean;
  studentAvailable?: boolean;
  onOpenSettings?: () => void;
  recordingForMeeting?: RecordingLookup;
  serverSnapshot: ServerConnectionSnapshot;
}) {
  const query = useLibrarianQuery({
    available,
    authorityRevision: serverSnapshot.authorityRevision,
  });
  const searchStatus = useRef<HTMLDivElement>(null);
  const [task, setTask] = useState("search");
  const { searchQuestion } = query;
  function searchSubmittedQuestion(question: string) {
    if (!searchQuestion) return;
    void searchQuestion(question);
    setTask("search");
    requestAnimationFrame(() => searchStatus.current?.focus());
  }

  // Show the passage when it arrives unless the user has already moved on.
  useEffect(() => {
    const status = searchStatus.current;
    if (query.evidence && status && document.activeElement === status) {
      status.scrollIntoView({ block: "start" });
    }
  }, [query.evidence]);
  const [proposalHandoff, setProposalHandoff] = useState<ProposalHandoff>();
  const connections = useKnowledgeConnections(task === "connections", serverSnapshot);
  const connectionsAvailable = connections.available;
  const analyst = useAnalystAnswer({
    available: analystAvailable,
    authorityRevision: serverSnapshot.authorityRevision,
  });
  const [source, setSource] = useState<{
    task: SourceTask;
    generation: string;
    citation: LibrarianEvidenceItem;
    citations: readonly LibrarianEvidenceItem[];
    trigger: HTMLButtonElement;
  }>();
  const canReturn = task === "connections" && connectionsAvailable &&
    Boolean(source?.task === "ask" ? analyst.answer : query.evidence);
  useEffect(() => {
    if (!canReturn) setSource(undefined);
  }, [canReturn]);

  function explorationFor(origin: SourceTask): SourceExploration | undefined {
    const generation = origin === "ask"
      ? analyst.answer?.generationSha256
      : query.evidence?.generationSha256;
    const citations = origin === "ask" ? analyst.answer?.citations : query.evidence?.items;
    const open = connections.openSource;
    if (!generation || !citations || !open) return;
    return {
      pending: connections.pending,
      open(citation, trigger) {
        setSource({ task: origin, trigger, generation, citation, citations });
        setTask("connections");
        void open(citation.conceptId, generation);
      },
    };
  }

  useEffect(
    () => setProposalHandoff(undefined),
    [serverSnapshot.authorityRevision],
  );
  const taskAvailable =
    task === "rebuild"
      ? serverSnapshot.state === "ready" &&
        serverSnapshot.capabilities.knowledgeRebuild
      : task === "connections"
        ? connectionsAvailable
        : task === "search"
          ? available
          : task === "ask"
            ? analystAvailable
            : task === "proposals"
              ? coordinatorAvailable || connectionsAvailable
              : auditorAvailable;
  const [studentSource, setStudentSource] = useState<LibrarianEvidenceItem>();

  useEffect(() => {
    if (!studentSource) return;
    const remainsCurrent = query.evidence?.items.some(
      (item) =>
        item.conceptId === studentSource.conceptId &&
        item.sourceRevision === studentSource.sourceRevision &&
        item.contentSha256 === studentSource.contentSha256 &&
        item.charStart === studentSource.charStart &&
        item.charEnd === studentSource.charEnd,
    );
    if (!remainsCurrent) setStudentSource(undefined);
  }, [query.evidence, studentSource]);

  return (
    <Card className="surface-workspace-inset min-w-0 bg-card gap-0 py-0">
      <CardContent className="@container p-4 sm:p-5">
        <Tabs.Root className="grid gap-5" onValueChange={setTask} value={task}>
          <Tabs.List
            aria-label="Knowledge tasks"
            className="grid min-w-0 grid-cols-2 gap-1 rounded-xl border border-border bg-muted p-1 @xs:grid-cols-3 @md:flex @md:flex-wrap"
          >
            {([
              ["search", "Search sources", "Search", MagnifyingGlass],
              ["ask", "Ask a question", "Ask", ChatCircleText],
              ["connections", "Connections", "Connections", Graph],
              ["proposals", "Review proposals", "Proposals", ClipboardText],
              ["conflicts", "Review conflicts", "Conflicts", Scales],
              ["rebuild", "Rebuild", "Rebuild", ArrowsClockwise],
            ] as const).map(([value, label, shortLabel, Icon]) => (
              <Tabs.Trigger
                aria-label={label}
                className="knowledge-task flex min-h-9 min-w-0 grow items-center justify-center gap-1.5 rounded-lg px-1 text-sm font-medium text-muted-foreground outline-none hover:bg-card/60 focus-visible:ring-2 focus-visible:ring-ring data-[state=active]:bg-card data-[state=active]:text-primary data-[state=active]:shadow-sm"
                key={value}
                value={value}
              >
                <Icon aria-hidden className="hidden size-4 shrink-0 @xl:block" />
                <span className="@4xl:hidden">{shortLabel}</span>
                <span className="hidden @4xl:inline">{label}</span>
              </Tabs.Trigger>
            ))}
          </Tabs.List>
          {!taskAvailable && onOpenSettings ? (
            <Button
              className="w-fit"
              onClick={onOpenSettings}
              type="button"
              variant="outline"
            >
              Check server settings
            </Button>
          ) : null}
          <Tabs.Content
            className="data-[state=inactive]:hidden"
            forceMount
            value="connections"
          >
            <ConnectionsPanel
              control={connections}
              recordingForMeeting={recordingForMeeting}
              sourceReturn={
                source && canReturn
                  ? {
                      citation: source.citation,
                      citations: source.citations,
                      generation: source.generation,
                      label: source.task === "ask" ? "Back to answer" : "Back to search results",
                      restore() {
                        setTask(source.task);
                        requestAnimationFrame(() => source.trigger.focus());
                      },
                    }
                  : undefined
              }
              onReviewProposals={
                coordinatorAvailable || connectionsAvailable
                  ? () => setTask("proposals")
                  : undefined
              }
            />
          </Tabs.Content>
          <Tabs.Content
            className="data-[state=inactive]:hidden"
            forceMount
            value="rebuild"
          >
            <RebuildPanel snapshot={serverSnapshot} />
          </Tabs.Content>
          {/* Keep pending work and drafts mounted when another task is selected. */}
          <Tabs.Content
            className="data-[state=inactive]:hidden"
            forceMount
            value="ask"
          >
            <AnalystAnswerComposer
              available={analystAvailable}
              analyst={analyst}
              exploration={explorationFor("ask")}
              onSearchQuestion={searchQuestion ? searchSubmittedQuestion : undefined}
            />
          </Tabs.Content>
          <Tabs.Content
            className="grid gap-5 data-[state=inactive]:hidden"
            forceMount
            value="proposals"
          >
            <ConnectionProposalPanel
              snapshot={serverSnapshot}
              handoff={proposalHandoff}
              onSearchSources={() => setTask("search")}
            />
            <CoordinatorBundleComposer
              available={coordinatorAvailable}
              authorityRevision={serverSnapshot.authorityRevision}
            />
          </Tabs.Content>
          <Tabs.Content
            className="data-[state=inactive]:hidden"
            forceMount
            value="conflicts"
          >
            <AuditorReportComposer
              available={auditorAvailable}
              authorityRevision={serverSnapshot.authorityRevision}
            />
          </Tabs.Content>
          <Tabs.Content
            className="grid gap-5 data-[state=inactive]:hidden"
            forceMount
            value="search"
          >
            {!available ? (
              <Alert>
                <AlertDescription>
                  Knowledge search is unavailable on the current server
                  connection. Local recording, playback, and saved transcripts
                  remain available.
                </AlertDescription>
              </Alert>
            ) : null}

            <form
              className="grid gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                void query.run();
              }}
            >
              <label
                className="text-base font-semibold"
                htmlFor="librarian-search-text"
              >
                What reviewed information are you looking for?
              </label>
              <textarea
                aria-describedby="librarian-search-help"
                autoComplete="off"
                className="min-h-20 w-full resize-y rounded-lg border border-input bg-[var(--surface-transcript)] px-4 py-3 text-base text-foreground outline-none placeholder:text-muted-foreground focus-visible:control-focus disabled:cursor-not-allowed disabled:opacity-60"
                disabled={query.active}
                id="librarian-search-text"
                maxLength={1_024}
                onChange={(event) => query.setSearchText(event.target.value)}
                placeholder="Who approved the launch?"
                value={query.searchText}
              />
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p
                  className="flex-1 basis-56 text-xs leading-5 text-muted-foreground"
                  id="librarian-search-help"
                >
                  Search returns up to three cited passages you have permission to read.
                </p>
                {query.active ? (
                  <RequestCancelButton
                    onCancel={query.cancel}
                    requestId={query.view?.requestId}
                  />
                ) : (
                  <Button disabled={!query.canRun} type="submit">
                    <MagnifyingGlass data-icon="inline-start" />
                    {query.retryCurrent ? "Retry search" : "Search knowledge"}
                  </Button>
                )}
              </div>
            </form>

            {query.previousSearch ? (
              <div className="grid min-w-0 gap-1 border-l-2 border-primary/35 pl-3">
                <details className="group min-w-0 text-sm">
                  <summary className="cursor-pointer rounded-sm text-xs font-medium text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring">
                    Previous search
                    <span aria-hidden="true" className="mt-1 line-clamp-2 whitespace-pre-wrap wrap-anywhere text-sm text-foreground group-open:hidden">
                      {query.previousSearch}
                    </span>
                  </summary>
                  <p className="mt-1 whitespace-pre-wrap wrap-anywhere">{query.previousSearch}</p>
                </details>
                <Button
                  aria-disabled={query.active || undefined}
                  className="h-auto min-h-8 w-fit max-w-full whitespace-normal py-1 aria-disabled:opacity-50"
                  onClick={() => { if (!query.active) void query.retry(); }}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  <Repeat data-icon="inline-start" />
                  Run previous search again
                </Button>
              </div>
            ) : null}

            <div
              className="grid scroll-mt-24 gap-2 rounded-md focus-visible:control-focus"
              onFocus={(event) => event.currentTarget.scrollIntoView({ block: "start" })}
              ref={searchStatus}
              tabIndex={-1}
            >
              {query.active || !query.error ? (
                <div aria-live="polite" className="flex items-center gap-2 text-sm leading-6 text-muted-foreground">
                  {query.active ? <Spinner aria-hidden="true" /> : null}
                  <p>{query.statusLine}</p>
                </div>
              ) : null}

              {query.error ? (
                <Alert variant="destructive">
                  <AlertDescription>{query.error}</AlertDescription>
                </Alert>
              ) : null}
            </div>

            {query.evidence ? (
              <LibrarianEvidenceResults
                onCreateLearningPrompt={setStudentSource}
                exploration={explorationFor("search")}
                pack={query.evidence}
                studentAvailable={studentAvailable}
              />
            ) : null}

            {query.evidence && query.view?.status === "complete" ? (
              <ConnectionProposalComposer
                onInspect={
                  connectionsAvailable
                    ? (reference) => {
                        setProposalHandoff({
                          reference,
                          authorityRevision: serverSnapshot.authorityRevision,
                          nonce: Date.now(),
                        });
                        setTask("proposals");
                      }
                    : undefined
                }
                available={curatorAvailable}
                authorityRevision={serverSnapshot.authorityRevision}
                pack={query.evidence}
                queryRequestId={query.view.requestId}
                key={`${serverSnapshot.authorityRevision}:${query.view.requestId}:${query.evidence.evidenceSha256}`}
              />
            ) : null}

            {query.evidence && studentSource ? (
              <StudentQuestionComposer
                available={studentAvailable}
                curatorAvailable={curatorAvailable}
                authorityRevision={serverSnapshot.authorityRevision}
                generationSha256={query.evidence.generationSha256}
                item={studentSource}
                key={`${query.evidence.evidenceSha256}:${studentSource.conceptId}`}
                onClose={() => setStudentSource(undefined)}
              />
            ) : null}
          </Tabs.Content>
        </Tabs.Root>
      </CardContent>
    </Card>
  );
}

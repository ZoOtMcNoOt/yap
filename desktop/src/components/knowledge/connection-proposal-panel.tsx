import { useEffect, useRef } from "react";
import { CaretRight } from "@phosphor-icons/react/CaretRight";
import { MagnifyingGlass } from "@phosphor-icons/react/MagnifyingGlass";
import {
  useConnectionProposal,
  type ProposalHandoff,
} from "./use-connection-proposal";
import { CopyProposalReference, CopyReviewValue } from "./copy-proposal-reference";
import { SourceCitation } from "./source-citation";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { RequestCancelButton } from "@/components/ui/request-cancel-button";
import { Spinner } from "@/components/ui/spinner";
import type { ServerConnectionSnapshot } from "@/server";

export function ConnectionProposalPanel({
  snapshot,
  handoff,
  onSearchSources,
}: {
  snapshot: ServerConnectionSnapshot;
  handoff?: ProposalHandoff;
  onSearchSources: () => void;
}) {
  const proposal = useConnectionProposal(snapshot, handoff);
  const view = proposal.view;
  const checksumField = useRef<HTMLInputElement>(null);
  const pathField = useRef<HTMLPreElement>(null);
  const detail = useRef<HTMLElement>(null);
  const inspectionOrigin = useRef<Element | null>(null);
  function inspect(open: () => void) {
    inspectionOrigin.current = document.activeElement;
    open();
  }
  useEffect(() => {
    if (!view) return;
    const active = document.activeElement;
    const focusStayed = active === document.body || active === inspectionOrigin.current;
    if (focusStayed && detail.current?.getClientRects().length) {
      detail.current.focus();
    }
    inspectionOrigin.current = null;
  }, [view]);
  const source = view?.sources.find(
    (item) => item.node.conceptId === view.candidate.sourceConceptId,
  );
  const target = view?.sources.find(
    (item) => item.node.conceptId === view.candidate.targetConceptId,
  );
  return (
    <AlertDialog open={proposal.confirming} onOpenChange={proposal.setConfirming}>
      <section
        className="grid min-w-0 grid-cols-1 gap-4 rounded-xl border border-border bg-[var(--surface-transcript)] p-4"
        aria-labelledby="connection-review-title"
      >
        <div>
          <h3 className="text-lg font-semibold" id="connection-review-title">
            Saved connection proposals
          </h3>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">
            Load your pending proposals, then open one to read its exact sources.
          </p>
        </div>
        {!proposal.available ? (
          <Alert>
            <AlertDescription>
              {snapshot.state === "sign_in_required"
                ? "Sign in again to review saved proposals."
                : snapshot.state === "access_denied"
                  ? "Your organization has not granted access to saved proposals."
                  : "Saved connections need your organization server with knowledge browsing enabled. Your draft stays available while offline."}
            </AlertDescription>
          </Alert>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {proposal.loading ? (
            <RequestCancelButton onCancel={proposal.cancel} requestId={proposal.requestId} />
          ) : (
            <Button type="button" variant="outline" disabled={!proposal.canLoad}
              className="max-w-full whitespace-normal" onClick={() => void proposal.load()}>
              {proposal.saved ? "Refresh saved proposals" : "Load saved proposals"}
            </Button>
          )}
        </div>
        {proposal.listError ? (
          <Alert variant="destructive"><AlertDescription>{proposal.listError}</AlertDescription></Alert>
        ) : null}
        {proposal.selectionRemoved && (
          <p className="text-sm text-muted-foreground" role="status">
            The selected proposal is no longer pending.
          </p>
        )}
        {proposal.saved ? (
          proposal.saved.proposals.length ? (
            <ul aria-label="Pending connection proposals"
              className="grid max-h-64 min-w-0 gap-1 overflow-y-auto rounded-lg border border-border p-1">
              {proposal.saved.proposals.map((item) => (
                <li className="min-w-0" key={item.proposalId}>
                  <Button type="button" variant="ghost" disabled={!proposal.canSelect}
                    aria-label={`Open saved proposal ${item.proposalId}`}
                    aria-pressed={proposal.reference === item.proposalId}
                    title={item.proposalId}
                    className="h-auto w-full min-w-0 flex-wrap justify-between gap-2 px-3 py-2 text-left aria-pressed:bg-accent"
                    onClick={() => inspect(() => proposal.select(item.proposalId))}>
                    <span className="font-mono text-xs">{item.proposalId.slice(0, 8)}…{item.proposalId.slice(-6)}</span>
                    <time className="text-xs font-normal text-muted-foreground" dateTime={item.createdAtUtc}>
                      {new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(item.createdAtUtc))}
                    </time>
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm leading-6 text-muted-foreground" role="status">
              No pending connection proposals. Search current sources to explore another connection.
            </p>
          )
        ) : null}
        <details className="min-w-0 rounded-lg border border-border px-3 py-2">
          <summary className="cursor-pointer text-sm font-medium focus-visible:rounded focus-visible:outline-2 focus-visible:outline-ring">
            Open a proposal reference
          </summary>
          <form className="mt-3 grid min-w-0 grid-cols-1 gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (proposal.canRead) inspect(proposal.run);
            }}>
            <label className="text-sm font-medium" htmlFor="connection-proposal-reference">
              Connection proposal reference
            </label>
            <Input id="connection-proposal-reference" autoComplete="off" spellCheck={false}
              maxLength={64} disabled={!proposal.canEdit} value={proposal.reference}
              onChange={(event) => proposal.setReference(event.target.value)}
              placeholder="Paste the reference copied after Curator review" />
            <p className="text-xs leading-5 text-muted-foreground">
              A 64-character reference belonging to your current account.
            </p>
            <div className="flex flex-wrap gap-2">
              {!proposal.pending ? (
                <Button type="submit" className="max-w-full whitespace-normal"
                  aria-label={proposal.error ? "Try again: Open connection proposal" : "Open connection proposal"}
                  disabled={!proposal.canRead}>
                  <MagnifyingGlass data-icon="inline-start" />
                  {proposal.error ? "Try again" : "Open connection proposal"}
                </Button>
              ) : null}
            </div>
          </form>
        </details>
        {view && source && target ? (
          <article
            ref={detail}
            tabIndex={-1}
            className="grid min-w-0 grid-cols-1 gap-4 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
            aria-label="Saved connection proposal"
          >
            <Badge
              className="w-fit max-w-full whitespace-normal"
              variant="secondary"
            >
              Proposed · Requires human review
            </Badge>
            <p className="text-sm leading-6 text-muted-foreground">
              Export this suggestion and its cited excerpts for your organization's Git review.
              Publication requires an authorized reviewer and a completed knowledge rebuild.
            </p>
            <div className="min-w-0">
              <h4 className="break-words text-lg font-semibold">
                {source.node.title} → {target.node.title}
              </h4>
              <p className="mt-1 break-words text-sm font-medium text-primary">
                {view.candidate.relationshipType}
              </p>
              <p className="mt-2 whitespace-pre-wrap break-words text-[15px] leading-7">
                {view.candidate.rationale}
              </p>
            </div>
            <div className="grid min-w-0 grid-cols-1 gap-5 lg:grid-cols-2">
              {[source, target].map((item, index) => (
                <div className="min-w-0" key={item.node.conceptId}>
                  <p className="mb-2 text-xs font-semibold text-muted-foreground">
                    {index ? "To source" : "From source"}
                  </p>
                  <SourceCitation
                    citation={{ ...item.citation, text: item.text }}
                    index={index}
                  >
                    <p className="break-all text-xs leading-5 text-muted-foreground">
                      {item.node.sourcePath}
                    </p>
                  </SourceCitation>
                </div>
              ))}
            </div>
          </article>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {proposal.pending && !proposal.discarding && !proposal.exporting && !proposal.loading ? (
            <RequestCancelButton onCancel={proposal.cancel} requestId={proposal.requestId} />
          ) : null}
          {view ? (
            <Button type="button" variant="outline" className="max-w-full whitespace-normal aria-disabled:opacity-50"
              disabled={!proposal.canExport && !proposal.exporting} aria-disabled={!proposal.canExport}
              onClick={() => void proposal.exportReview()}>
              Export review package…
            </Button>
          ) : null}
          {proposal.exportMessage ? (
            <Alert role="status">
              <AlertDescription className="grid min-w-0 gap-2 break-words">
                <p>{proposal.exportMessage.message}</p>
                {proposal.exportMessage.saved ? (
                  <Collapsible className="min-w-0">
                    <CollapsibleTrigger type="button"
                      className="group flex items-center gap-1 rounded-sm text-left hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
                      <CaretRight aria-hidden="true" className="size-3 group-data-[state=open]:rotate-90" />
                      Saved file and checksum
                    </CollapsibleTrigger>
                    <CollapsibleContent>
                      <label className="mt-2 block text-sm" htmlFor="exported-package-sha">
                        Review package SHA-256
                      </label>
                      <Input ref={checksumField} id="exported-package-sha" readOnly value={proposal.exportMessage.saved.packageSha256}
                        className="font-mono text-xs" onFocus={(event) => event.currentTarget.select()} />
                      <p className="mt-3 text-sm" id="exported-file-path-label">Saved file path</p>
                      <pre
                        ref={pathField} aria-labelledby="exported-file-path-label" role="region" tabIndex={0}
                        className="mt-1 max-h-32 overflow-y-auto whitespace-pre-wrap break-all rounded-sm font-mono text-xs leading-5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                        onFocus={(event) => window.getSelection()?.selectAllChildren(event.currentTarget)}
                        onBlur={(event) => {
                          const selection = window.getSelection();
                          if (selection && event.currentTarget.contains(selection.anchorNode) &&
                              event.currentTarget.contains(selection.focusNode)) selection.removeAllRanges();
                        }}
                      >{proposal.exportMessage.saved.path}</pre>
                      <div className="mt-2 flex flex-wrap gap-2">
                        <CopyReviewValue name="Checksum" value={proposal.exportMessage.saved.packageSha256} fallbackField={checksumField} />
                        <CopyReviewValue name="File path" value={proposal.exportMessage.saved.path} fallbackField={pathField} />
                      </div>
                    </CollapsibleContent>
                  </Collapsible>
                ) : null}
              </AlertDescription>
            </Alert>
          ) : null}
          {view && <CopyProposalReference key={view.proposalId} proposalId={view.proposalId} />}
          {!proposal.disposition ? (
            <AlertDialogTrigger asChild>
              <Button type="button" variant="outline" className="max-w-full whitespace-normal"
                disabled={!proposal.canDiscard}>
                {proposal.discardUnconfirmed ? "Try discard again…" : "Discard proposal…"}
              </Button>
            </AlertDialogTrigger>
          ) : null}
          <Button className="max-w-full whitespace-normal" type="button" variant="outline" onClick={onSearchSources}>
            Search current sources
          </Button>
        </div>
        {proposal.pending ? (
          <p
            className="flex items-center gap-2 text-sm text-muted-foreground"
            role="status"
          >
            <Spinner />
            {proposal.exporting
              ? "Exporting review package… Use the file picker to finish or cancel."
              : proposal.discarding
              ? "Discarding saved proposal…"
              : proposal.loading ? "Loading saved proposals…" : "Reading saved proposal…"}
          </p>
        ) : null}
        {proposal.recheckDiscard ? (
          <p role="status" className="text-sm text-muted-foreground">
            The discard may have completed. Reload saved proposals when access returns to check.
          </p>
        ) : null}
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard this connection proposal?</AlertDialogTitle>
            <AlertDialogDescription>
              Remove this suggestion from your pending proposals. Its history and
              sources stay saved. Published knowledge stays unchanged. You can also
              discard an old proposal whose sources are no longer available.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep proposal</AlertDialogCancel>
            <AlertDialogAction
              disabled={!proposal.canDiscard}
              onClick={() => void proposal.discard()}
            >
              Discard proposal
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
        {proposal.disposition ? (
          <Alert role="status">
            <AlertDescription>
              Proposal discarded. Its history and sources remain saved; published
              knowledge is unchanged. Open another saved proposal or search current sources.
            </AlertDescription>
          </Alert>
        ) : null}
        {proposal.error ? (
          <Alert variant="destructive">
            <AlertDescription>{proposal.error}</AlertDescription>
          </Alert>
        ) : null}
        {proposal.queuedHandoff ? (
          <Alert>
            <AlertDescription className="grid gap-2">
              <p>
                {proposal.exporting
                  ? "Another saved connection is ready. Finish or cancel the file picker before opening it."
                  : proposal.pending || proposal.discardUnconfirmed
                  ? "Another saved connection is ready. Confirm this discard before opening it."
                  : "Another saved connection is ready to inspect."}
              </p>
              <Button
                type="button"
                variant="outline"
                className="w-fit max-w-full whitespace-normal"
                disabled={!proposal.canOpenQueued}
                onClick={() => inspect(proposal.openQueued)}
              >
                Open new saved connection
              </Button>
            </AlertDescription>
          </Alert>
        ) : null}
      </section>
    </AlertDialog>
  );
}

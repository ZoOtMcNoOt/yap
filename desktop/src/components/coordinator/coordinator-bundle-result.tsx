import { FileText } from "@phosphor-icons/react/FileText";

import { CopyProposalReference } from "@/components/knowledge/copy-proposal-reference";
import { SourceCitation } from "@/components/knowledge/source-citation";

import { Badge } from "@/components/ui/badge";
import type { CoordinatorProposalBundle } from "@/coordinator";

export function CoordinatorBundleResult({ bundle }: { bundle: CoordinatorProposalBundle }) {
  return (
    <section className="grid min-w-0 grid-cols-1 gap-4 border-t border-border pt-4">
      <header className="grid gap-2">
        <Badge className="h-auto w-fit max-w-full whitespace-normal" variant="secondary">
          <FileText data-icon="inline-start" />
          Review required · noncanonical
        </Badge>
        <h3 className="text-lg font-semibold leading-7">Selected proposal bundle</h3>
      </header>
      {bundle.items.map((item, itemIndex) => (
        <article className="grid min-w-0 grid-cols-1 gap-3 rounded-lg border border-border/70 bg-card p-3" key={item.proposalId}>
          <h4 className="text-sm font-semibold">Proposal {itemIndex + 1}</h4>
          <p className="whitespace-pre-wrap break-words text-sm leading-6">
            {item.proposedContent}
          </p>
          <div className="grid gap-2">
            <h5 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Reviewed sources
            </h5>
            {item.citations.map((citation, citationIndex) => (
              <SourceCitation
                citation={citation}
                index={citationIndex}
                key={`${citation.conceptId}:${citation.sourceRevision}:${citation.charStart}:${citation.charEnd}`}
              />
            ))}
          </div>
          <CopyProposalReference
            proposalId={item.proposalId}
            label={`Copy proposal reference for proposal ${itemIndex + 1}`}
          />
        </article>
      ))}
      <p className="text-xs leading-5 text-muted-foreground">
        This bundle does not publish, activate, schedule, or modify organization knowledge.
      </p>
    </section>
  );
}

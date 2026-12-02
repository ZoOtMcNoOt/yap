import type { ReactNode } from "react";

import { CopyReviewValue } from "@/components/knowledge/copy-proposal-reference";
import type { LibrarianEvidenceItem } from "@/librarian";

export function SourceCitation({
  citation,
  index,
  children,
  copyable = false,
}: {
  citation: LibrarianEvidenceItem;
  index: number;
  children?: ReactNode;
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
    <div className="grid min-w-0 gap-2 border-l-2 border-primary/40 pl-3">
      <p className="break-words text-sm font-medium">
        Source {index + 1} · {name}
      </p>
      <blockquote className="whitespace-pre-wrap break-words text-[15px] leading-7">
        {citation.text}
      </blockquote>
      <details className="min-w-0 text-xs leading-5 text-muted-foreground">
        <summary className="w-fit cursor-pointer rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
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
      {copyable && (
        <CopyReviewValue
          label={`Copy source citation for Source ${index + 1}`}
          name="Source citation"
          value={citationLine}
        />
      )}
      {children}
    </div>
  );
}

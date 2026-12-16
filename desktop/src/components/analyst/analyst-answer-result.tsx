import { Quotes } from "@phosphor-icons/react/Quotes";

import type { AnalystAnswer } from "@/analyst";
import { CopyReviewValue } from "@/components/knowledge/copy-proposal-reference";
import { SourceCitation, usePassageOrder, type SourceExploration } from "@/components/knowledge/source-citation";
import { Card, CardContent } from "@/components/ui/card";

export function AnalystAnswerResult({
  answer,
  exploration,
}: {
  answer: AnalystAnswer;
  exploration?: SourceExploration;
}) {
  const order = usePassageOrder(answer.citations);
  return (
    <Card className="gap-3 border-primary/20 bg-card py-4 shadow-none">
      <div className="flex flex-wrap items-start justify-between gap-2 px-4">
        <h3 className="flex min-h-9 items-center gap-2 text-base font-semibold">
          <Quotes aria-hidden="true" className="size-4 text-muted-foreground" />
          Cited answer
        </h3>
        <CopyReviewValue name="Answer" value={answer.answer} />
      </div>
      <CardContent className="px-4">
        <ol aria-label="Cited passages" className="grid grid-cols-1 gap-4">
          {answer.citations.map((citation, index) => (
            <li key={JSON.stringify([
              citation.conceptId, citation.sourceRevision, citation.contentSha256,
              citation.charStart, citation.charEnd,
            ])}>
              <SourceCitation citation={citation} copyable index={index} order={order[index]} exploration={exploration} />
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}

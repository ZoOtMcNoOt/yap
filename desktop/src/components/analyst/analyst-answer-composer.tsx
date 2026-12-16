import { MagnifyingGlass } from "@phosphor-icons/react/MagnifyingGlass";
import { Repeat } from "@phosphor-icons/react/Repeat";

import { AnalystAnswerResult } from "@/components/analyst/analyst-answer-result";
import type { SourceExploration } from "@/components/knowledge/source-citation";
import type { useAnalystAnswer } from "@/components/analyst/use-analyst-answer";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { RequestCancelButton } from "@/components/ui/request-cancel-button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";

function SubmittedQuestion({ question }: { question: string }) {
  const longQuestion = question.length > 200 || question.split("\n").length > 3;
  const textClass = "whitespace-pre-wrap wrap-anywhere text-sm";
  if (longQuestion) {
    return (
      <details className="group w-full min-w-0 text-sm">
        <summary className="cursor-pointer rounded-sm text-xs font-medium text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring">
          Submitted question
          <span aria-hidden="true" className={`mt-1 line-clamp-2 text-foreground group-open:hidden ${textClass}`}>
            {question}
          </span>
        </summary>
        <p className={`mt-1 ${textClass}`}>{question}</p>
      </details>
    );
  }
  return (
    <>
      <p className="text-xs font-medium text-muted-foreground">Submitted question</p>
      <p className={`max-w-full ${textClass}`}>{question}</p>
    </>
  );
}

export function AnalystAnswerComposer({
  available,
  analyst,
  exploration,
  onSearchQuestion,
}: {
  available: boolean;
  analyst: ReturnType<typeof useAnalystAnswer>;
  exploration?: SourceExploration;
  onSearchQuestion?: (question: string) => void;
}) {
  const { incompleteQuestion } = analyst;
  return (
    <Card className="border-primary/25 bg-[var(--surface-transcript)] py-0 shadow-none">
      <CardHeader className="p-4 pb-2">
        <CardTitle className="text-lg">Ask for a cited answer</CardTitle>
        <CardDescription className="leading-5" id="analyst-question-help">
          Answers quote up to three passages from organization sources you can access.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3 p-4 pt-2">
        {!available ? (
          <Alert>
            <AlertDescription>
              Cited answers need your connected organization server with Analyst enabled.
              Knowledge search and local controls remain available.
            </AlertDescription>
          </Alert>
        ) : null}

        <form
          className="grid gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void analyst.run();
          }}
        >
          <label className="text-sm font-medium" htmlFor="analyst-question">
            What do you want to know?
          </label>
          <textarea
            aria-describedby="analyst-question-help"
            autoComplete="off"
            className="min-h-[112px] w-full resize-y rounded-lg border border-input bg-card px-4 py-3 text-base text-foreground outline-none placeholder:text-muted-foreground focus-visible:control-focus disabled:cursor-not-allowed disabled:opacity-60"
            disabled={analyst.active}
            id="analyst-question"
            maxLength={1_024}
            onChange={(event) => analyst.setQuestion(event.target.value)}
            placeholder="Example: Why was the reviewed launch approved?"
            value={analyst.question}
          />
          <div className="flex flex-wrap gap-2">
            {analyst.active ? (
              <RequestCancelButton onCancel={analyst.cancel} requestId={analyst.view?.requestId} />
            ) : (
              <Button disabled={!analyst.canRun} type="submit">
                {analyst.retryCurrent ? "Retry" : "Ask Analyst"}
              </Button>
            )}
          </div>
        </form>

        {analyst.previousQuestion ? (
          <div className="grid min-w-0 grid-cols-1 justify-items-start gap-1 border-l-2 border-primary/35 pl-3">
            <SubmittedQuestion question={analyst.previousQuestion} />
            <Button
              aria-disabled={analyst.active || undefined}
              className="h-auto min-h-8 max-w-full py-1 text-left whitespace-normal aria-disabled:opacity-50"
              onClick={() => { if (!analyst.active) void analyst.retry(); }}
              size="sm"
              type="button"
              variant="secondary"
            >
              <Repeat data-icon="inline-start" />
              Ask previous question again
            </Button>
          </div>
        ) : null}

        <div aria-live="polite" className="flex items-center gap-2 text-sm leading-6 text-muted-foreground empty:sr-only">
          {analyst.active ? <Spinner aria-hidden="true" /> : null}
          {analyst.statusLine}
        </div>

        {incompleteQuestion && onSearchQuestion ? (
          <Button
            className="h-auto min-h-9 w-fit max-w-full py-1 whitespace-normal"
            onClick={() => onSearchQuestion(incompleteQuestion)}
            type="button"
            variant="outline"
          >
            <MagnifyingGlass aria-hidden="true" /> Search submitted question
          </Button>
        ) : null}

        {analyst.error ? (
          <Alert variant="destructive">
            <AlertDescription>{analyst.error}</AlertDescription>
          </Alert>
        ) : null}

        {analyst.answer ? <AnalystAnswerResult answer={analyst.answer} exploration={exploration} /> : null}
      </CardContent>
    </Card>
  );
}

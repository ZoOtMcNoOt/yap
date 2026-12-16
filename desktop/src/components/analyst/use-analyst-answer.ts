import { useRequestLifecycle } from "@/hooks/use-request-lifecycle";

import { useCallback, useState } from "react";

import {
  analystAnswerIsActive,
  analystAnswerStatus,
  cancelAnalystAnswer,
  startAnalystAnswer,
  type AnalystAnswerJobView,
} from "@/analyst";

const maximumResults = 3;

export function analystStatusLine({
  starting,
  view,
}: {
  starting: boolean;
  view?: AnalystAnswerJobView;
}) {
  if (starting) return "Sending your question…";
  switch (view?.status) {
    case "queued":
      return "Your question is queued.";
    case "running":
      return "Looking for supporting passages…";
    case "cancellation-requested":
      return "Cancelling your question…";
    case "complete":
      return "Answer ready.";
    case "evidence-unavailable":
      return view.reason === "incomplete-evidence"
        ? "The available passages are incomplete."
        : "No sources available to answer this question.";
    case "cancelled":
      return "Question cancelled.";
    case "failed":
      return "Your question could not be completed.";
    default:
      return "";
  }
}

function validQuestion(value: string) {
  const question = value.trim();
  return (
    question.length > 0 &&
    [...question].length <= 1_024 &&
    [...question].some((character) => /[\p{L}\p{N}]/u.test(character))
  );
}

export function useAnalystAnswer({
  available,
  authorityRevision,
}: {
  available: boolean;
  authorityRevision: string;
}) {
  const [question, setQuestion] = useState("");
  const [submittedQuestion, setSubmittedQuestion] = useState("");
  const resetDraft = useCallback(() => {
    setQuestion("");
    setSubmittedQuestion("");
  }, []);
  const {
    active,
    cancel,
    cancelling,
    current,
    error,
    ownsDraft,
    starting,
    submit: submitRequest,
    view,
  } = useRequestLifecycle<AnalystAnswerJobView>({
    available,
    authorityRevision,
    resetDraft,
    status: analystAnswerStatus,
    cancelRequest: cancelAnalystAnswer,
    isActive: analystAnswerIsActive,
    failureMessage: "The server could not complete this source-cited answer.",
  });

  const submit = useCallback(
    async (requestedQuestion: string) => {
      const normalized = requestedQuestion.trim();
      if (!current || !validQuestion(normalized)) return;
      await submitRequest(() => {
        setSubmittedQuestion(normalized);
        return startAnalystAnswer(
          normalized,
          maximumResults,
          null,
          authorityRevision,
        );
      });
    },
    [authorityRevision, current, submitRequest],
  );

  const run = useCallback(() => submit(question), [question, submit]);
  const retry = useCallback(
    () => submit(submittedQuestion),
    [submittedQuestion, submit],
  );

  const hasRequest = current && Boolean(starting || view || error);
  const previousQuestion = hasRequest && submittedQuestion !== question.trim() ? submittedQuestion : "";
  const retryCurrent = hasRequest && !previousQuestion &&
    (Boolean(error) || (view !== undefined && view.status !== "complete"));

  const statusLine = cancelling
    ? "Cancelling your question…"
    : analystStatusLine({ starting, view });

  return {
    active,
    answer:
      view?.status === "complete" ? (view.citedAnswer ?? undefined) : undefined,
    canRun: current && validQuestion(question) && !active,
    cancel,
    error,
    incompleteQuestion: view?.status === "evidence-unavailable" && view.reason === "incomplete-evidence"
      ? submittedQuestion : undefined,
    previousQuestion,
    question: ownsDraft ? question : "",
    retryCurrent,
    retry,
    run,
    setQuestion,
    statusLine,
    view,
  };
}

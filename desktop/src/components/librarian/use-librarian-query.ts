import { useCallback, useState } from "react";

import { useRequestLifecycle } from "@/hooks/use-request-lifecycle";

import {
  cancelLibrarianQuery,
  librarianQueryIsActive,
  librarianQueryStatus,
  startLibrarianQuery,
  type LibrarianQueryJobView,
} from "@/librarian";

const maximumResults = 3;

export function librarianStatusLine({
  available,
  starting,
  view,
}: {
  available: boolean;
  starting: boolean;
  view?: LibrarianQueryJobView;
}) {
  if (starting) return "Submitting a permission-safe knowledge query…";
  if (!available && !view) {
    return "Connect to your organization server with Librarian enabled.";
  }
  switch (view?.status) {
    case "queued":
      return "Waiting for the shared knowledge route…";
    case "running":
      return "Searching the current authorized knowledge generation…";
    case "cancellation-requested":
      return "Waiting for cancellation acknowledgement…";
    case "complete":
      return view.evidencePack?.outputBudgetExhausted
        ? "Partial results. Check the original source for context."
        : "Permission-safe evidence is ready.";
    case "evidence-unavailable":
      return "No permission-safe evidence is available for that query.";
    case "cancelled":
      return "Knowledge query cancelled.";
    case "failed":
      return "The organization knowledge query could not complete.";
    default:
      return "";
  }
}

function validSearchText(value: string) {
  const text = value.trim();
  return text.length > 0 && [...text].length <= 1_024 && [...text].some((character) => /[\p{L}\p{N}]/u.test(character));
}

export function useLibrarianQuery({ available, authorityRevision }: { available: boolean; authorityRevision: string }) {
  const [searchText, setSearchText] = useState("");
  const [submittedSearch, setSubmittedSearch] = useState("");
  const resetDraft = useCallback(() => {
    setSearchText("");
    setSubmittedSearch("");
  }, []);
  const { active, cancel, cancelling, current, error, ownsDraft, starting, submit, view } =
    useRequestLifecycle<LibrarianQueryJobView>({
      available,
      authorityRevision,
      resetDraft,
      status: librarianQueryStatus,
      cancelRequest: cancelLibrarianQuery,
      isActive: librarianQueryIsActive,
      failureMessage: "The server could not complete this permission-safe query.",
    });

  const search = (text: string) => {
    const normalized = text.trim();
    if (!current || !validSearchText(normalized)) return;
    return submit(() => {
      setSubmittedSearch(normalized);
      return startLibrarianQuery(normalized, maximumResults, null, authorityRevision);
    });
  };
  const hasRequest = current && Boolean(starting || view || error);
  const previousSearch = hasRequest && submittedSearch !== searchText.trim() ? submittedSearch : "";
  const retryCurrent = hasRequest && !previousSearch && (Boolean(error) || (view !== undefined && view.status !== "complete"));

  return {
    active,
    canRun: current && validSearchText(searchText) && !active,
    cancel,
    error,
    evidence: view?.status === "complete" ? view.evidencePack ?? undefined : undefined,
    previousSearch,
    retry: () => search(submittedSearch),
    retryCurrent,
    run: () => search(searchText),
    searchQuestion: current && !active ? (question: string) => {
      if (!searchText) setSearchText(question);
      return search(question);
    } : undefined,
    searchText: ownsDraft ? searchText : "",
    setSearchText,
    statusLine: cancelling
      ? "Waiting for cancellation acknowledgement…"
      : librarianStatusLine({ available, starting, view }),
    view,
  };
}

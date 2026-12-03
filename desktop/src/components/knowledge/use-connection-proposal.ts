import { useCallback, useEffect, useRef, useState } from "react";
import { useConnectionAuthority } from "@/hooks/use-connection-authority";
import {
  cancelKnowledgeConnections,
  exportConnectionReviewPackage,
  knowledgeConnections,
  type ConnectionProposal,
  type ConnectionProposalDisposition,
  type ConnectionReviewExport,
  type PendingConnectionProposals,
} from "@/knowledge-connections";
import type { ServerConnectionSnapshot } from "@/server";

export type ProposalHandoff = {
  reference: string;
  authorityRevision: string;
  nonce: number;
};

type ProposalSelection = {
  reference: string;
  state: "draft" | "pending" | "removed";
};

const emptySelection: ProposalSelection = { reference: "", state: "draft" };

export function useConnectionProposal(
  snapshot: ServerConnectionSnapshot,
  handoff?: ProposalHandoff,
) {
  const available =
    snapshot.state === "ready" && snapshot.capabilities.knowledgeConnections;
  const withdrawn = snapshot.state === "sign_in_required" || snapshot.state === "access_denied";
  const [selection, setSelection] = useState<ProposalSelection>(emptySelection);
  const { reference } = selection;
  const [view, setView] = useState<ConnectionProposal>();
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<PendingConnectionProposals>();
  const [listError, setListError] = useState("");
  const [exportMessage, setExportMessage] = useState<{
    message: string;
    unconfirmed?: boolean;
    saved?: Extract<ConnectionReviewExport, { status: "saved" }>;
  }>();
  const [pendingAction, setPendingAction] = useState<
    "pending" | "proposal" | "discard" | "export" | null
  >(null);
  const pending = pendingAction !== null;
  const [disposition, setDisposition] = useState<ConnectionProposalDisposition>();
  const [discardRecovery, setDiscardRecovery] = useState<"retry" | "reload">();
  const discardUnconfirmed = discardRecovery === "retry";
  const [confirming, setConfirming] = useState(false);
  const [queuedHandoff, setQueuedHandoff] = useState<ProposalHandoff>();
  function setReference(value: string, state: "draft" | "pending" = "draft") {
    if (withdrawn || pending || discardUnconfirmed) return;
    setSelection({ reference: value, state });
    setView(undefined);
    setDisposition(undefined);
    setDiscardRecovery(undefined);
    setConfirming(false);
    setQueuedHandoff(undefined);
    setError("");
    setExportMessage(undefined);
  }
  const epoch = useRef(0);
  const running = useRef<{
    id: string;
    action: "pending" | "proposal" | "discard" | "export";
    authorityRevision: string;
    cancelSent: boolean;
  } | null>(null);
  const consumed = useRef<ProposalHandoff | undefined>(undefined);
  const deferred = useRef<ProposalHandoff | undefined>(undefined);
  const stop = useCallback(() => {
    const request = running.current;
    if (!request || request.cancelSent || request.action === "export") return;
    request.cancelSent = true;
    return cancelKnowledgeConnections(request.id);
  }, []);
  const invalidate = useCallback(
    (changed: boolean) => {
      const active = running.current?.authorityRevision === snapshot.authorityRevision
        ? running.current.action : undefined;
      epoch.current += 1;
      void stop()?.catch(() => undefined);
      setView(undefined);
      setDisposition(undefined);
      setDiscardRecovery((previous) => {
        if (changed || (!previous && active !== "discard")) return undefined;
        return withdrawn || previous === "reload" ? "reload" : "retry";
      });
      setConfirming(false);
      if (changed || withdrawn) {
        setQueuedHandoff(undefined);
        setSelection(emptySelection);
      }
      setSaved(undefined);
      setListError("");
      setError("");
      if (changed) setExportMessage(undefined);
      else if (active === "export") setExportMessage({
        unconfirmed: true,
        message: "The connection changed during export. It may have saved a file. Check the chosen destination before trying again.",
      });
      else if (withdrawn) setExportMessage((previous) => previous?.unconfirmed ? previous : undefined);
    },
    [snapshot.authorityRevision, stop, withdrawn],
  );
  const owned = useConnectionAuthority(
    available,
    snapshot.authorityRevision,
    invalidate,
  );
  useEffect(
    () => () => {
      epoch.current += 1;
      void stop()?.catch(() => undefined);
    },
    [stop],
  );
  const lastSavedExport = exportMessage?.saved;
  const run = useCallback(
    async (value = reference, action: "pending" | "proposal" | "discard" | "export" = "proposal") => {
      const proposalId = value.trim();
      if (
        !available ||
        !owned ||
        running.current ||
        (action !== "discard" && discardUnconfirmed) ||
        (action === "export" && (!view || view.proposalId !== proposalId)) ||
        (action !== "pending" && !/^[0-9a-f]{64}$/.test(proposalId))
      )
        return;
      function reportNoNewFile(message: string) {
        setExportMessage({
          message: lastSavedExport
            ? message + " The file path and checksum below are from your previous export."
            : message,
          saved: lastSavedExport,
        });
      }
      const id = crypto.randomUUID();
      const started = ++epoch.current;
      running.current = { id, action, authorityRevision: snapshot.authorityRevision, cancelSent: false };
      setPendingAction(action);
      setConfirming(false);
      if (action === "proposal") {
        setView(undefined);
        setDisposition(undefined);
        setDiscardRecovery(undefined);
      }
      if (action === "pending") {
        setSaved(undefined);
        setListError("");
      } else {
        setError("");
        setExportMessage(undefined);
      }
      try {
        if (action === "export") {
          const result = await exportConnectionReviewPackage(
            proposalId, view!.generationSha256, snapshot.authorityRevision,
          );
          if (started !== epoch.current) return;
          if (result.status === "saved") {
            setExportMessage({ message: "Review package saved. Take it into your organization's Git review workflow.", saved: result });
          } else {
            reportNoNewFile("Review export cancelled.");
          }
          return;
        }
        const receipt = await knowledgeConnections(
          id,
          action === "pending" ? { action } : { action, proposalId },
          snapshot.authorityRevision,
        );
        if (started !== epoch.current) return;
        if (action === "pending") {
          if (receipt.response.kind !== "pending") throw { code: "invalidResponse" };
          const page = receipt.response.value;
          setSaved(page);
          if (discardRecovery === "reload") setError("");
          setDiscardRecovery(undefined);
          if (selection.state === "pending" && !page.proposals.some((item) => item.proposalId === reference.trim())) {
            setSelection({ reference: "", state: "removed" });
            setView(undefined);
            setError("");
            setExportMessage(undefined);
          }
        } else if (action === "discard") {
          if (receipt.response.kind !== "discarded")
            throw { code: "invalidResponse" };
          setDisposition(receipt.response.value);
          setSelection({ reference: proposalId, state: "draft" });
          setView(undefined);
          setDiscardRecovery(undefined);
          setSaved((page) => page ? {
            ...page, proposals: page.proposals.filter((item) => item.proposalId !== proposalId),
          } : undefined);
        } else {
          if (receipt.response.kind !== "proposal")
            throw { code: "invalidResponse" };
          setView(receipt.response.value);
          setSelection({ reference: proposalId, state: "pending" });
        }
      } catch (failure) {
        if (started !== epoch.current) return;
        const code =
          typeof failure === "object" && failure && "code" in failure
            ? failure.code
            : "unavailable";
        if (code === "identityChanged" || (action === "pending" && code === "denied")) {
          setSelection(emptySelection);
          setSaved(undefined);
          setView(undefined);
          setQueuedHandoff(undefined);
          setDisposition(undefined);
          setExportMessage(undefined);
          setError("");
          setListError("");
        }
        if (action === "pending") {
          setListError(
            code === "identityChanged"
              ? "Your server or sign-in changed. Check your connection before loading saved proposals."
              : code === "denied"
                ? "Your organization has not granted access to saved proposals."
                : code === "invalidResponse"
                  ? "The server returned an inconsistent proposal list. Check your server and try again."
                  : "Saved proposals could not be loaded. Check your connection and try again.",
          );
          return;
        }
        if (action === "discard") {
          const recovery = code === "identityChanged" ? "reload"
            : code === "denied" || code === "notFound" ? undefined : "retry";
          setDiscardRecovery(recovery);
          if (recovery !== "retry") setView(undefined);
          setError(
            code === "notFound"
              ? "This proposal is unavailable for your account. Check its reference."
              : code === "denied"
                ? "Your organization has not granted permission to discard this proposal."
                : code === "identityChanged"
                  ? "Your server or sign-in changed. Discard could not be confirmed. Check your connection."
                  : "Discard could not be confirmed. It may already have completed. Retry the same reference to confirm its status.",
          );
          return;
        }
        if (action === "export") {
          if (code === "destinationExists" || code === "destination") {
            reportNoNewFile(code === "destinationExists"
              ? "That file already exists. Choose a new filename."
              : "Choose a new .json file outside Yap's internal data folder.");
            return;
          }
          if (["denied", "notFound", "identityChanged", "knowledgeChanged", "invalidResponse"].includes(String(code)))
            setView(undefined);
          setError(
            code === "knowledgeChanged"
              ? "The proposal evidence changed. Reopen it before exporting for review."
              : code === "identityChanged" || code === "denied" || code === "notFound"
                ? "The proposal is no longer available for export. Check your connection and reopen it."
                : code === "busy"
                  ? "Finish the current read or export, then try again."
                  : "Export could not be confirmed. It may have saved a file. Check the chosen destination before trying again.",
          );
          return;
        }
        setError(
          code === "knowledgeChanged"
            ? "Knowledge changed since this proposal was created. Search current sources and propose the connection again."
            : code === "notFound"
              ? "This connection proposal is unavailable in your current knowledge view. Check its reference or search current sources."
              : code === "identityChanged"
                ? "Your server or sign-in changed. Check the connection before opening this proposal."
                : code === "denied"
                  ? "Your organization has not granted access to this proposal."
                  : code === "invalidResponse"
                    ? "The server returned inconsistent proposal evidence. Check your server and try again."
                    : "The saved proposal could not be read. Check your connection and try again.",
        );
      } finally {
        if (running.current?.id === id) {
          running.current = null;
          setPendingAction(null);
        }
      }
    },
    [available, owned, reference, selection.state, view, lastSavedExport, discardUnconfirmed, discardRecovery, snapshot.authorityRevision],
  );
  useEffect(() => {
    if (withdrawn) {
      consumed.current = handoff;
      deferred.current = undefined;
      return;
    }
    if (
      !handoff ||
      consumed.current === handoff ||
      handoff.authorityRevision !== snapshot.authorityRevision ||
      !available ||
      !owned
    )
      return;
    if (running.current?.action === "discard" || running.current?.action === "export" || discardUnconfirmed) {
      consumed.current = handoff;
      setQueuedHandoff(handoff);
      return;
    }
    if (running.current) {
      if (deferred.current !== handoff) {
        deferred.current = handoff;
        epoch.current += 1;
        void stop()?.catch(() => undefined);
        setView(undefined);
        setError("");
        setSelection({ reference: handoff.reference, state: "pending" });
        setDisposition(undefined);
        setDiscardRecovery(undefined);
        setConfirming(false);
      }
      return;
    }
    deferred.current = undefined;
    consumed.current = handoff;
    setQueuedHandoff(undefined);
    setSelection({ reference: handoff.reference, state: "pending" });
    setDisposition(undefined);
    setDiscardRecovery(undefined);
    setConfirming(false);
    void run(handoff.reference);
  }, [
    available,
    discardUnconfirmed,
    handoff,
    withdrawn,
    owned,
    pending,
    run,
    snapshot.authorityRevision,
    stop,
  ]);
  async function cancel() {
    if (pendingAction === "discard" || pendingAction === "export") return;
    const cancelled = ++epoch.current;
    const listing = pendingAction === "pending";
    const report = listing ? setListError : setError;
    report(listing
      ? "Saved proposal loading cancelled. You can try again."
      : "Proposal inspection cancelled. You can try again.");
    try {
      await stop();
    } catch {
      if (cancelled !== epoch.current) return;
      report(
        "Cancellation could not be confirmed. Waiting for this read to finish.",
      );
    }
  }
  return {
    available,
    reference: owned && !withdrawn ? reference : "",
    canEdit: owned && !withdrawn && !pending && !discardUnconfirmed,
    setReference,
    view:
      available && owned && view?.proposalId === reference.trim()
        ? view
        : undefined,
    error: owned ? error : "",
    saved: available && owned ? saved : undefined,
    listError: owned ? listError : "",
    selectionRemoved: available && owned && !!saved && selection.state === "removed",
    loading: pendingAction === "pending",
    canLoad: available && owned && !pending && !discardUnconfirmed,
    load: () => run("", "pending"),
    canSelect: available && owned && !pending && !discardUnconfirmed,
    select: (value: string) => {
      if (!available || !owned || pending || discardUnconfirmed ||
        !saved?.proposals.some((item) => item.proposalId === value)) return;
      setReference(value, "pending");
      void run(value);
    },
    pending,
    discarding: pendingAction === "discard",
    exporting: pendingAction === "export",
    exportMessage: owned && (!withdrawn || exportMessage?.unconfirmed) ? exportMessage : undefined,
    canExport: available && owned && !pending && !discardUnconfirmed &&
      view?.proposalId === reference.trim() && !disposition,
    exportReview: () => run(reference, "export"),
    disposition:
      available && owned && disposition?.proposalId === reference.trim()
        ? disposition
        : undefined,
    discardUnconfirmed: owned && !withdrawn && discardUnconfirmed,
    recheckDiscard: owned && discardRecovery === "reload" && !error,
    confirming: available && owned && confirming,
    setConfirming,
    queuedHandoff: owned && !withdrawn ? queuedHandoff : undefined,
    canOpenQueued:
      available && owned && !pending && !discardUnconfirmed &&
      queuedHandoff?.authorityRevision === snapshot.authorityRevision,
    openQueued: () => {
      if (
        !available || !owned || !queuedHandoff || pending || discardUnconfirmed ||
        queuedHandoff.authorityRevision !== snapshot.authorityRevision
      ) return;
      setReference(queuedHandoff.reference, "pending");
      void run(queuedHandoff.reference);
    },
    discard: () => run(reference, "discard"),
    canDiscard:
      available && owned && !pending && !disposition &&
      /^[0-9a-f]{64}$/.test(reference.trim()),
    requestId: running.current?.id,
    run,
    cancel,
    canRead:
      available && owned && !pending && !disposition && !discardUnconfirmed &&
      /^[0-9a-f]{64}$/.test(reference.trim()),
  };
}

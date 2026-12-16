import { useConnectionAuthority } from "@/hooks/use-connection-authority";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ServerConnectionSnapshot } from "@/server";
import {
  cancelKnowledgeConnections,
  connectionsError,
  knowledgeConnections,
  type ConceptPage,
  type ConnectionNode,
  type ConnectionsRequest,
  type KnowledgeNeighborhood,
} from "@/knowledge-connections";

export function useKnowledgeConnections(
  active: boolean,
  snapshot: ServerConnectionSnapshot,
) {
  const available =
    snapshot.state === "ready" && snapshot.capabilities.knowledgeConnections;
  const [search, setSearch] = useState("");
  const [topics, setTopics] = useState<ConceptPage | null>(null);
  const [graph, setGraph] = useState<KnowledgeNeighborhood | null>(null);
  const [trail, setTrail] = useState<ConnectionNode[]>([]);
  const [selectedEdge, setSelectedEdge] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const epoch = useRef(0);
  const running = useRef<{ id: string; epoch: number } | null>(null);
  const lastRequest = useRef<{
    request: ConnectionsRequest;
    trail: ConnectionNode[];
  } | null>(null);

  const clear = useCallback(() => {
    lastRequest.current = null;
    setTopics(null);
    setGraph(null);
    setTrail([]);
    setSelectedEdge(null);
    setSearch("");
  }, []);
  const invalidate = useCallback(() => {
    epoch.current += 1;
    if (running.current)
      void cancelKnowledgeConnections(running.current.id).catch(
        () => undefined,
      );
  }, []);
  const invalidateView = useCallback(
    (changed: boolean) => {
      invalidate();
      clear();
      setError(
        changed && active
          ? "Your server or sign-in changed. Refresh topics to continue."
          : "",
      );
    },
    [active, clear, invalidate],
  );
  const owned = useConnectionAuthority(
    active && available,
    snapshot.authorityRevision,
    invalidateView,
  );
  const current = active && available && owned;
  const awaitingAuthority = active && available && !current;
  useEffect(() => () => invalidate(), [invalidate]);

  async function run(
    request: ConnectionsRequest,
    nextTrail: ConnectionNode[] = [],
    origin: "navigation" | "citation" | "recording" = "navigation",
  ) {
    // A source action starts the read in the same click that opens the tab.
    // Keep every response behind the active tab and current native owner.
    if (!owned || !available || (!active && origin !== "citation") || running.current) return;
    const id = crypto.randomUUID();
    const started = epoch.current;
    running.current = { id, epoch: started };
    setPending(true);
    setError("");
    // Keep the opener mounted during a recheck of this same meeting.
    if (origin !== "recording") setGraph(null);
    setSelectedEdge(null);
    lastRequest.current = { request, trail: nextTrail };
    try {
      const receipt = await knowledgeConnections(
        id,
        request,
        snapshot.authorityRevision,
      );
      if (started !== epoch.current) return;
      if (receipt.response.kind === "topics") {
        setTopics(receipt.response.value);
        setTrail([]);
      } else if (receipt.response.kind === "neighborhood") {
        const neighborhood = receipt.response.value;
        if (origin === "recording") {
          const before = graph?.nodes.find(node => node.conceptId === graph.conceptId);
          const after = neighborhood.nodes.find(node => node.conceptId === neighborhood.conceptId);
          if (!before || !after || before.conceptId !== after.conceptId ||
            before.sourceRevision !== after.sourceRevision || before.contentSha256 !== after.contentSha256 ||
            (receipt.recording && (receipt.recording.transcriptCharStart !== graph?.recording?.transcriptCharStart ||
              receipt.recording.transcriptSha256 !== graph?.recording?.transcriptSha256)))
            throw { code: "knowledgeChanged" };
        }
        setGraph({ ...neighborhood, recording: receipt.recording });
        // A citation gives us an ID and generation. Only the
        // authorized neighborhood supplies its title and node metadata.
        setTrail(
          nextTrail.length
            ? nextTrail.slice(-8)
            : neighborhood.nodes.filter(
                (node) => node.conceptId === neighborhood.conceptId,
              ),
        );
        return receipt.recording;
      }
    } catch (failure) {
      if (started !== epoch.current) return;
      const view = connectionsError(failure);
      if (origin === "recording" || view.clear) clear();
      setError(view.message);
    } finally {
      if (running.current?.id === id) {
        running.current = null;
        setPending(false);
      }
    }
  }
  async function confirmRecording() {
    const expected = graph?.recording;
    if (!graph || !expected) return false;
    const verified = await run(
      { action: "read", conceptId: graph.conceptId, generationSha256: graph.generationSha256 },
      trail,
      "recording",
    );
    return verified?.recordingId === expected.recordingId && verified.sessionId === expected.sessionId;
  }
  function openSource(conceptId: string, generationSha256: string) {
    return run({ action: "read", conceptId, generationSha256 }, [], "citation");
  }
  function browse(reset = false) {
    if (reset) {
      clear();
      return run({ action: "browse", search: "" });
    }
    return run({ action: "browse", search: search.trim() });
  }
  function explore(node: ConnectionNode, previous = trail) {
    const generation = graph?.generationSha256 ?? topics?.generationSha256;
    if (!generation) return;
    const next = [...previous, node];
    return run(
      {
        action: "read",
        conceptId: node.conceptId,
        generationSha256: generation,
      },
      next,
    );
  }
  function back(index: number) {
    const node = trail[index];
    if (node) return explore(node, trail.slice(0, index));
  }
  function retry() {
    const last = lastRequest.current;
    return last ? run(last.request, last.trail) : browse(true);
  }
  async function cancel() {
    const request = running.current;
    if (!request) return;
    epoch.current += 1;
    setError("Exploration cancelled. You can try again.");
    // Keep the control busy until the native request releases its permit.
    // Server SQL is read-only and may finish within its own time limits.
    try {
      await cancelKnowledgeConnections(request.id);
    } catch {
      setError(
        "Cancellation could not be confirmed. Waiting for this read to finish.",
      );
    }
  }
  const selected =
    (current ? graph : null)?.relationships.find(
      (edge) => edge.relationshipId === selectedEdge,
    ) ?? null;
  return {
    available,
    search: current ? search : "",
    setSearch,
    topics: current ? topics : null,
    graph: current ? graph : null,
    trail: current ? trail : [],
    selected,
    setSelectedEdge,
    error,
    pending,
    checkingAuthority: awaitingAuthority,
    confirmRecording,
    openSource: available && owned ? openSource : undefined,
    browse,
    explore,
    back,
    retry,
    cancel,
  };
}

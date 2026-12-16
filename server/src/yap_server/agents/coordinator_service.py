from __future__ import annotations

from dataclasses import dataclass
import threading
from typing import Protocol

from yap_server.auth import AuthenticatedPrincipal
from yap_server.knowledge.knowledge_proposals import CoordinatorEvidenceChanged

from .admission_protocol import (
    AgentPurpose,
    AgentRole,
    AgentWorkSpec,
    ExecutionRoute,
    SchedulingClass,
)
from .coordinator import (
    CoordinatorEvidencePack,
    CoordinatorProposalBundle,
    CoordinatorRequest,
    build_coordinator_proposal_bundle,
    coordinator_request_sha256,
    validate_coordinator_evidence,
)
from .coordinator_model import CoordinatorDecision
from .evidence_review import EvidenceReader, EvidenceReview, ReviewRecord
from .review_lease import ReviewAdmission, ReviewFailure


COORDINATOR_OPERATION_DEADLINE_SECONDS = 60.0
COORDINATOR_TERMINAL_AUDIT_DEADLINE_SECONDS = 64.0
COORDINATOR_WORKFLOW_DEADLINE_SECONDS = 66.0

_COORDINATOR_WORK = AgentWorkSpec(
    role=AgentRole.COORDINATOR,
    purpose=AgentPurpose.CONVERSATION_COORDINATE,
    route=ExecutionRoute.COMPLEX_ORCHESTRATION,
    scheduling_class=SchedulingClass.BACKGROUND_LLM,
)


class CoordinatorModel(Protocol):
    def select(
        self,
        request: CoordinatorRequest,
        evidence: CoordinatorEvidencePack,
        *,
        cancellation: threading.Event,
    ) -> CoordinatorDecision: ...


class CoordinatorResultAuditor(Protocol):
    def record(
        self,
        *,
        principal: AuthenticatedPrincipal,
        request_id: str,
        request: CoordinatorRequest,
        provider_generation: int | None,
        status: str,
        reason: str | None,
        evidence: CoordinatorEvidencePack | None,
        bundle: CoordinatorProposalBundle | None,
        duration_milliseconds: int,
        cancellation: threading.Event,
        deadline: float,
    ) -> None: ...


class CoordinatorContainmentError(RuntimeError):
    pass


@dataclass(frozen=True, slots=True)
class CoordinatorJobView:
    request_id: str
    status: str
    bundle: CoordinatorProposalBundle | None = None
    reason: str | None = None

    def to_wire(self) -> dict[str, object]:
        value: dict[str, object] = {
            "schemaVersion": 1,
            "requestId": self.request_id,
            "status": self.status,
        }
        if self.bundle is not None:
            value["proposalBundle"] = self.bundle.to_wire()
        if self.reason is not None:
            value["reason"] = self.reason
        return value


class CoordinatorService(
    EvidenceReview[
        CoordinatorRequest,
        CoordinatorEvidencePack,
        CoordinatorProposalBundle,
        CoordinatorJobView,
    ]
):
    """Select a source-cited proposal bundle under exactly one complex lease."""

    work = _COORDINATOR_WORK
    operation_seconds = COORDINATOR_OPERATION_DEADLINE_SECONDS
    audit_seconds = COORDINATOR_TERMINAL_AUDIT_DEADLINE_SECONDS
    workflow_seconds = COORDINATOR_WORKFLOW_DEADLINE_SECONDS
    containment_error = CoordinatorContainmentError
    evidence_changed = CoordinatorEvidenceChanged

    def __init__(
        self,
        *,
        admission: ReviewAdmission,
        evidence_reader: EvidenceReader[CoordinatorRequest, CoordinatorEvidencePack],
        model: CoordinatorModel,
        result_auditor: CoordinatorResultAuditor,
    ) -> None:
        super().__init__(admission, evidence_reader)
        self._model = model
        self._result_auditor = result_auditor

    def coordinate(
        self,
        request: CoordinatorRequest,
        *,
        principal: AuthenticatedPrincipal,
        cancellation: threading.Event,
    ) -> CoordinatorJobView:
        if not isinstance(request, CoordinatorRequest):
            raise TypeError("coordinator request type is invalid")
        if not isinstance(principal, AuthenticatedPrincipal):
            raise TypeError("coordinator principal type is invalid")
        if not isinstance(cancellation, threading.Event):
            raise TypeError("coordinator cancellation type is invalid")

        return self._run(
            request, principal, cancellation, coordinator_request_sha256(request)
        )

    def _validate(
        self, request: CoordinatorRequest, evidence: CoordinatorEvidencePack
    ) -> ReviewFailure | None:
        if not isinstance(evidence, CoordinatorEvidencePack):
            raise CoordinatorContainmentError("coordinator evidence result is invalid")
        validate_coordinator_evidence(request, evidence)
        if evidence.output_budget_exhausted:
            return ReviewFailure("evidence-unavailable", "incomplete-evidence")
        if not evidence.candidates:
            return ReviewFailure("evidence-unavailable", "empty-result")
        return None

    def _select(
        self,
        request: CoordinatorRequest,
        evidence: CoordinatorEvidencePack,
        cancellation: threading.Event,
    ) -> CoordinatorProposalBundle | None:
        decision = self._model.select(request, evidence, cancellation=cancellation)
        if not isinstance(decision, CoordinatorDecision):
            raise ValueError("coordinator model decision type is invalid")
        bundle = build_coordinator_proposal_bundle(request, evidence, decision)
        if decision.outcome == "bundle" and bundle is None:
            raise ValueError("coordinator bundle decision produced no bundle")
        return bundle

    def _record(
        self,
        record: ReviewRecord[CoordinatorRequest, CoordinatorEvidencePack],
        result: CoordinatorProposalBundle | ReviewFailure,
    ) -> CoordinatorJobView:
        if isinstance(result, ReviewFailure):
            status, reason, bundle = result.status, result.reason, None
        else:
            status, reason, bundle = "complete", None, result
        self._result_auditor.record(
            principal=record.principal,
            request_id=record.request_id,
            request=record.request,
            provider_generation=record.provider_generation,
            status=status,
            reason=reason,
            evidence=record.evidence,
            bundle=bundle,
            duration_milliseconds=record.duration_ms,
            cancellation=record.cancellation
            if bundle is not None
            else threading.Event(),
            deadline=record.deadline,
        )
        return CoordinatorJobView(record.request_id, status, bundle, reason)


__all__ = [
    "COORDINATOR_OPERATION_DEADLINE_SECONDS",
    "COORDINATOR_TERMINAL_AUDIT_DEADLINE_SECONDS",
    "COORDINATOR_WORKFLOW_DEADLINE_SECONDS",
    "CoordinatorContainmentError",
    "CoordinatorJobView",
    "CoordinatorService",
]

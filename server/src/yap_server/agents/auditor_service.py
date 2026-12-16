from __future__ import annotations

from dataclasses import dataclass
import threading
from typing import Protocol

from yap_server.auth import AuthenticatedPrincipal

from .admission_protocol import (
    AgentPurpose,
    AgentRole,
    AgentWorkSpec,
    ExecutionRoute,
    SchedulingClass,
)
from .auditor import (
    AuditorEvidenceChanged,
    AuditorEvidencePack,
    AuditorReport,
    AuditorRequest,
    build_auditor_report,
    auditor_request_sha256,
    validate_auditor_evidence,
)
from .auditor_model import AuditorDecision
from .evidence_review import EvidenceReader, EvidenceReview, ReviewRecord
from .review_lease import ReviewAdmission, ReviewFailure


AUDITOR_OPERATION_DEADLINE_SECONDS = 60.0
AUDITOR_TERMINAL_AUDIT_DEADLINE_SECONDS = 64.0
AUDITOR_WORKFLOW_DEADLINE_SECONDS = 66.0

_AUDITOR_WORK = AgentWorkSpec(
    role=AgentRole.AUDITOR,
    purpose=AgentPurpose.KNOWLEDGE_AUDIT,
    route=ExecutionRoute.COMPLEX_ORCHESTRATION,
    scheduling_class=SchedulingClass.IDLE_ONLY,
)


class AuditorModel(Protocol):
    def review(
        self,
        request: AuditorRequest,
        evidence: AuditorEvidencePack,
        *,
        cancellation: threading.Event,
    ) -> AuditorDecision: ...


class AuditorResultAuditor(Protocol):
    def record(
        self,
        *,
        principal: AuthenticatedPrincipal,
        request_id: str,
        request: AuditorRequest,
        provider_generation: int | None,
        status: str,
        reason: str | None,
        evidence: AuditorEvidencePack | None,
        report: AuditorReport | None,
        duration_milliseconds: int,
        cancellation: threading.Event,
        deadline: float,
    ) -> None: ...


class AuditorContainmentError(RuntimeError):
    pass


@dataclass(frozen=True, slots=True)
class AuditorJobView:
    request_id: str
    status: str
    report: AuditorReport | None = None
    reason: str | None = None

    def to_wire(self) -> dict[str, object]:
        value: dict[str, object] = {
            "schemaVersion": 1,
            "requestId": self.request_id,
            "status": self.status,
        }
        if self.report is not None:
            value["report"] = self.report.to_wire()
        if self.reason is not None:
            value["reason"] = self.reason
        return value


class AuditorService(
    EvidenceReview[AuditorRequest, AuditorEvidencePack, AuditorReport, AuditorJobView]
):
    """Select source-cited review findings under exactly one idle-only lease."""

    work = _AUDITOR_WORK
    operation_seconds = AUDITOR_OPERATION_DEADLINE_SECONDS
    audit_seconds = AUDITOR_TERMINAL_AUDIT_DEADLINE_SECONDS
    workflow_seconds = AUDITOR_WORKFLOW_DEADLINE_SECONDS
    containment_error = AuditorContainmentError
    evidence_changed = AuditorEvidenceChanged

    def __init__(
        self,
        *,
        admission: ReviewAdmission,
        evidence_reader: EvidenceReader[AuditorRequest, AuditorEvidencePack],
        model: AuditorModel,
        result_auditor: AuditorResultAuditor,
    ) -> None:
        super().__init__(admission, evidence_reader)
        self._model = model
        self._result_auditor = result_auditor

    def audit(
        self,
        request: AuditorRequest,
        *,
        principal: AuthenticatedPrincipal,
        cancellation: threading.Event,
    ) -> AuditorJobView:
        if not isinstance(request, AuditorRequest):
            raise TypeError("auditor request type is invalid")
        if not isinstance(principal, AuthenticatedPrincipal):
            raise TypeError("auditor principal type is invalid")
        if not isinstance(cancellation, threading.Event):
            raise TypeError("auditor cancellation type is invalid")

        return self._run(
            request, principal, cancellation, auditor_request_sha256(request)
        )

    def _validate(
        self, request: AuditorRequest, evidence: AuditorEvidencePack
    ) -> ReviewFailure | None:
        if not isinstance(evidence, AuditorEvidencePack):
            raise AuditorContainmentError("auditor evidence result is invalid")
        validate_auditor_evidence(request, evidence)
        if evidence.output_budget_exhausted:
            return ReviewFailure("evidence-unavailable", "incomplete-evidence")
        if len(evidence.items) < 2:
            return ReviewFailure("evidence-unavailable", "empty-result")
        return None

    def _select(
        self,
        request: AuditorRequest,
        evidence: AuditorEvidencePack,
        cancellation: threading.Event,
    ) -> AuditorReport | None:
        decision = self._model.review(request, evidence, cancellation=cancellation)
        if not isinstance(decision, AuditorDecision):
            raise ValueError("auditor model decision type is invalid")
        report = build_auditor_report(request, evidence, decision)
        if decision.outcome == "report" and report is None:
            raise ValueError("auditor report decision produced no report")
        return report

    def _record(
        self,
        record: ReviewRecord[AuditorRequest, AuditorEvidencePack],
        result: AuditorReport | ReviewFailure,
    ) -> AuditorJobView:
        if isinstance(result, ReviewFailure):
            status, reason, report = result.status, result.reason, None
        else:
            status, reason, report = "complete", None, result
        self._result_auditor.record(
            principal=record.principal,
            request_id=record.request_id,
            request=record.request,
            provider_generation=record.provider_generation,
            status=status,
            reason=reason,
            evidence=record.evidence,
            report=report,
            duration_milliseconds=record.duration_ms,
            cancellation=record.cancellation
            if report is not None
            else threading.Event(),
            deadline=record.deadline,
        )
        return AuditorJobView(record.request_id, status, report, reason)


__all__ = [
    "AUDITOR_OPERATION_DEADLINE_SECONDS",
    "AUDITOR_TERMINAL_AUDIT_DEADLINE_SECONDS",
    "AUDITOR_WORKFLOW_DEADLINE_SECONDS",
    "AuditorContainmentError",
    "AuditorJobView",
    "AuditorService",
]

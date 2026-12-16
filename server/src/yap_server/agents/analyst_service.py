from __future__ import annotations

from dataclasses import dataclass, field
import threading
import time
from typing import Protocol

from psycopg import Error as PostgresError
from psycopg.errors import LockNotAvailable, QueryCanceled

from yap_server.auth import AuthenticatedPrincipal
from yap_server.knowledge.agent_reasoning_routes import ReasoningRetryableError
from yap_server.knowledge.knowledge_tool_contract import (
    KnowledgeGenerationStale,
    KnowledgeToolCancellationFailed,
    KnowledgeToolCancelled,
    KnowledgeToolTimedOut,
)

from .admission_protocol import (
    AgentAdmission,
    AgentAdmissionTicket,
    AgentPurpose,
    AgentRole,
    AgentWorkSpec,
    ExecutionRoute,
    SchedulingClass,
)
from .analyst import (
    AnalystAnswer,
    AnalystEvidenceChanged,
    AnalystRequest,
    analyst_work_sha256,
    build_analyst_answer,
)
from .analyst_model import AnalystDecision
from .librarian import LibrarianEvidencePack, LibrarianRequest
from .librarian_service import LibrarianJobView


ANALYST_OPERATION_DEADLINE_SECONDS = 80.0
ANALYST_TERMINAL_AUDIT_DEADLINE_SECONDS = 84.0
ANALYST_WORKFLOW_DEADLINE_SECONDS = 86.0

_ANALYST_WORK = AgentWorkSpec(
    role=AgentRole.ANALYST,
    purpose=AgentPurpose.KNOWLEDGE_ANSWER,
    route=ExecutionRoute.COMPLEX_ORCHESTRATION,
    scheduling_class=SchedulingClass.INTERACTIVE,
)
_ADMISSION_POLL_SECONDS = 0.05


class AnalystAdmission(Protocol):
    def new_ticket(self) -> AgentAdmissionTicket: ...

    def submit(
        self,
        ticket: AgentAdmissionTicket,
        *,
        principal: AuthenticatedPrincipal,
        work: AgentWorkSpec,
        source_sha256: str,
        remaining_deadline_ms: int,
    ) -> AgentAdmission: ...

    def status(self, ticket: AgentAdmissionTicket) -> AgentAdmission: ...

    def cancel(self, ticket: AgentAdmissionTicket) -> AgentAdmission: ...

    def complete(self, ticket: AgentAdmissionTicket) -> AgentAdmission: ...

    def acknowledge_cancellation(
        self,
        ticket: AgentAdmissionTicket,
    ) -> AgentAdmission: ...


class AnalystLibrarian(Protocol):
    def query(
        self,
        request: LibrarianRequest,
        *,
        principal: AuthenticatedPrincipal,
        cancellation: threading.Event,
    ) -> LibrarianJobView: ...


class AnalystModel(Protocol):
    def answer(
        self,
        request: AnalystRequest,
        evidence: LibrarianEvidencePack,
        *,
        cancellation: threading.Event,
    ) -> AnalystDecision: ...


class AnalystEvidenceVerifier(Protocol):
    def verify(
        self,
        request: AnalystRequest,
        evidence: LibrarianEvidencePack,
        *,
        principal: AuthenticatedPrincipal,
        cancellation: threading.Event,
    ) -> None: ...


class AnalystResultAuditor(Protocol):
    def record(
        self,
        *,
        principal: AuthenticatedPrincipal,
        request_id: str,
        librarian_request_id: str | None,
        request: AnalystRequest,
        provider_generation: int | None,
        status: str,
        reason: str | None,
        evidence: LibrarianEvidencePack | None,
        answer: AnalystAnswer | None,
        duration_milliseconds: int,
        cancellation: threading.Event,
        deadline: float,
    ) -> None: ...


class AnalystContainmentError(RuntimeError):
    pass


@dataclass(frozen=True, slots=True)
class AnalystJobView:
    request_id: str
    status: str
    answer: AnalystAnswer | None = None
    reason: str | None = None

    def to_wire(self) -> dict[str, object]:
        value: dict[str, object] = {
            "schemaVersion": 1,
            "requestId": self.request_id,
            "status": self.status,
        }
        if self.answer is not None:
            value["citedAnswer"] = self.answer.to_wire()
        if self.reason is not None:
            value["reason"] = self.reason
        return value


@dataclass(slots=True)
class _AnswerRun:
    """Per-request ownership. The shared service never retains a caller or evidence."""

    request: AnalystRequest
    principal: AuthenticatedPrincipal
    cancellation: threading.Event
    ticket: AgentAdmissionTicket
    auditor: AnalystResultAuditor
    started: float
    worker_cancellation: threading.Event = field(default_factory=threading.Event)
    librarian_request_id: str | None = None
    evidence: LibrarianEvidencePack | None = None
    provider_generation: int | None = None
    ticket_open: bool = False

    @property
    def operation_deadline(self) -> float:
        return self.started + ANALYST_OPERATION_DEADLINE_SECONDS

    def cancelled(self) -> bool:
        return (
            self.worker_cancellation.is_set()
            or self.cancellation.is_set()
            or time.monotonic() >= self.operation_deadline
        )

    def cancellation_reason(self) -> str:
        return _cancellation_reason(self.cancellation, self.operation_deadline)

    def result(
        self,
        status: str,
        reason: str | None,
        *,
        answer: AnalystAnswer | None = None,
    ) -> AnalystJobView:
        # Only the successful answer is cancellable during publication.
        # A terminal failure still needs its own bounded audit after cancellation.
        self.auditor.record(
            principal=self.principal,
            request_id=self.ticket.request_id,
            librarian_request_id=self.librarian_request_id,
            request=self.request,
            provider_generation=self.provider_generation,
            status=status,
            reason=reason,
            evidence=self.evidence,
            answer=answer,
            duration_milliseconds=max(
                0, round((time.monotonic() - self.started) * 1_000)
            ),
            cancellation=self.worker_cancellation
            if answer is not None
            else threading.Event(),
            deadline=self.started + ANALYST_TERMINAL_AUDIT_DEADLINE_SECONDS,
        )
        return AnalystJobView(self.ticket.request_id, status, answer, reason)


class AnalystService:
    """Retrieve first, then run one extractive answer selection under Gemma."""

    def __init__(
        self,
        *,
        admission: AnalystAdmission,
        librarian: AnalystLibrarian,
        evidence_verifier: AnalystEvidenceVerifier,
        model: AnalystModel,
        result_auditor: AnalystResultAuditor,
    ) -> None:
        self._admission = admission
        self._librarian = librarian
        self._evidence_verifier = evidence_verifier
        self._model = model
        self._result_auditor = result_auditor

    def answer(
        self,
        request: AnalystRequest,
        *,
        principal: AuthenticatedPrincipal,
        cancellation: threading.Event,
    ) -> AnalystJobView:
        if not isinstance(request, AnalystRequest):
            raise TypeError("analyst request type is invalid")
        if not isinstance(principal, AuthenticatedPrincipal):
            raise TypeError("analyst principal type is invalid")
        if not isinstance(cancellation, threading.Event):
            raise TypeError("analyst cancellation type is invalid")

        started = time.monotonic()
        run = _AnswerRun(
            request=request,
            principal=principal,
            cancellation=cancellation,
            ticket=self._admission.new_ticket(),
            auditor=self._result_auditor,
            started=started,
        )
        if run.cancelled():
            return run.result("cancelled", run.cancellation_reason())

        stopped = threading.Event()
        forwarder = threading.Thread(
            target=_forward_cancellation,
            args=(cancellation, run.worker_cancellation, stopped),
            name=f"analyst-cancellation-{run.ticket.request_id}",
            daemon=False,
        )
        timer = threading.Timer(
            max(0.0, run.operation_deadline - time.monotonic()),
            run.worker_cancellation.set,
        )
        timer.name = f"analyst-deadline-{run.ticket.request_id}"
        timer.daemon = False
        forwarder.start()
        try:
            timer.start()
            return self._retrieve(run)
        except BaseException:
            if run.ticket_open:
                self._contain_ticket(run.ticket)
            raise
        finally:
            stopped.set()
            timer.cancel()
            forwarder.join()
            if timer.ident is not None:
                timer.join()
            if time.monotonic() > started + ANALYST_WORKFLOW_DEADLINE_SECONDS:
                run.worker_cancellation.set()

    def _retrieve(self, run: _AnswerRun) -> AnalystJobView:
        if run.cancelled():
            return run.result("cancelled", run.cancellation_reason())
        librarian = self._librarian.query(
            LibrarianRequest(
                search_text=run.request.question,
                maximum_results=run.request.maximum_results,
                expected_generation_sha256=run.request.expected_generation_sha256,
            ),
            principal=run.principal,
            cancellation=run.worker_cancellation,
        )
        if not isinstance(librarian, LibrarianJobView):
            raise AnalystContainmentError("analyst librarian result is invalid")
        run.librarian_request_id = librarian.request_id
        if librarian.status != "complete":
            return run.result(*_librarian_failure(librarian))
        evidence = librarian.evidence
        if evidence is None or not evidence.items:
            raise AnalystContainmentError("analyst librarian success omitted evidence")
        run.evidence = evidence
        if evidence.output_budget_exhausted:
            return run.result("evidence-unavailable", "incomplete-evidence")
        if run.cancelled():
            return run.result("cancelled", run.cancellation_reason())
        return self._admit(run, evidence)

    def _admit(
        self, run: _AnswerRun, evidence: LibrarianEvidencePack
    ) -> AnalystJobView:
        source_sha256 = analyst_work_sha256(run.request, evidence)
        remaining = _remaining_deadline_ms(run.operation_deadline)
        if remaining is None:
            return run.result("cancelled", "deadline-exceeded")

        # A lost submit response can still leave a live ticket at the broker.
        run.ticket_open = True
        admission = self._admission.submit(
            run.ticket,
            principal=run.principal,
            work=_ANALYST_WORK,
            source_sha256=source_sha256,
            remaining_deadline_ms=remaining,
        )
        if admission.outcome not in {"queued", "admitted"}:
            run.ticket_open = False
            return run.result("failed", _admission_reason(admission.outcome))
        while admission.outcome == "queued":
            if run.worker_cancellation.wait(_ADMISSION_POLL_SECONDS):
                return self._cancel(run)
            admission = self._admission.status(run.ticket)
        terminal = self._terminal(run, admission)
        if terminal is not None:
            return terminal
        if not _valid_lease(admission):
            raise AnalystContainmentError("analyst admission lease identity is invalid")
        run.provider_generation = admission.provider_generation
        if run.cancelled():
            return self._cancel(run)
        return self._answer_from_evidence(run, evidence)

    def _answer_from_evidence(
        self, run: _AnswerRun, evidence: LibrarianEvidencePack
    ) -> AnalystJobView:
        try:
            selection = self._verify(run, evidence)
        except KnowledgeToolCancelled:
            return self._cancel(run)
        if selection is None:
            if run.cancelled():
                return self._cancel(run)
            try:
                selection = self._select(run, evidence)
            except KnowledgeToolCancelled:
                return self._cancel(run)

        terminal = self._complete(run)
        if terminal is not None:
            return terminal
        if run.cancelled():
            return run.result("cancelled", run.cancellation_reason())
        if isinstance(selection, str):
            status = (
                "evidence-unavailable" if selection == "stale-generation" else "failed"
            )
            return run.result(status, selection)
        if selection.outcome == "evidence-unavailable":
            return run.result("evidence-unavailable", "model-evidence-unavailable")
        answer = build_analyst_answer(run.request, evidence, selection)
        if answer is None:
            raise AnalystContainmentError("analyst answer decision produced no answer")
        return self._publish(run, answer)

    def _verify(self, run: _AnswerRun, evidence: LibrarianEvidencePack) -> str | None:
        try:
            self._evidence_verifier.verify(
                run.request,
                evidence,
                principal=run.principal,
                cancellation=run.worker_cancellation,
            )
        except KnowledgeToolCancellationFailed as error:
            raise AnalystContainmentError(
                "analyst evidence reauthorization was not contained"
            ) from error
        except (KnowledgeGenerationStale, LookupError, AnalystEvidenceChanged):
            return "stale-generation"
        except (KnowledgeToolTimedOut, QueryCanceled, LockNotAvailable):
            return "storage-timeout"
        except (OSError, PostgresError):
            return "storage-unavailable"
        return None

    def _select(
        self, run: _AnswerRun, evidence: LibrarianEvidencePack
    ) -> AnalystDecision | str:
        try:
            decision = self._model.answer(
                run.request, evidence, cancellation=run.worker_cancellation
            )
            if not isinstance(decision, AnalystDecision):
                raise ValueError("analyst model decision type is invalid")
            return decision
        except KnowledgeToolCancelled:
            raise
        except ReasoningRetryableError:
            return "runtime-unavailable"
        except ValueError:
            return "invalid-output"
        except RuntimeError as error:
            raise AnalystContainmentError(
                "analyst model transport was not contained"
            ) from error

    def _complete(self, run: _AnswerRun) -> AnalystJobView | None:
        """Only the provider generation that accepted this work can complete it."""
        current = self._admission.status(run.ticket)
        terminal = self._terminal(run, current)
        if terminal is not None:
            return terminal
        if (
            not _valid_lease(current)
            or current.provider_generation != run.provider_generation
        ):
            raise AnalystContainmentError("analyst admission changed before completion")
        if run.cancelled():
            return self._cancel(run)
        completed = self._admission.complete(run.ticket)
        terminal = self._terminal(run, completed)
        if terminal is not None:
            return terminal
        if completed.outcome != "completed":
            raise AnalystContainmentError("analyst admission lease did not complete")
        run.ticket_open = False
        return None

    @staticmethod
    def _publish(run: _AnswerRun, answer: AnalystAnswer) -> AnalystJobView:
        try:
            return run.result("complete", None, answer=answer)
        except (KnowledgeToolCancelled, KnowledgeToolTimedOut):
            return run.result("cancelled", run.cancellation_reason())
        except (KnowledgeGenerationStale, LookupError, AnalystEvidenceChanged):
            return run.result("evidence-unavailable", "stale-generation")
        except (QueryCanceled, LockNotAvailable):
            return run.result("failed", "storage-timeout")
        except (OSError, PostgresError):
            return run.result("failed", "storage-unavailable")

    def _cancel(self, run: _AnswerRun) -> AnalystJobView:
        cancelled = self._admission.cancel(run.ticket)
        expected = _expected_cancellation_outcome(cancelled)
        if expected is None:
            raise AnalystContainmentError("analyst cancellation was not admitted")
        self._acknowledge(run, expected)
        run.ticket_open = False
        if expected == "provider-unavailable":
            return run.result("failed", expected)
        return run.result("cancelled", run.cancellation_reason())

    def _acknowledge(self, run: _AnswerRun, expected: str) -> None:
        terminal = self._admission.acknowledge_cancellation(run.ticket)
        if terminal.outcome != expected:
            raise AnalystContainmentError("analyst cancellation was not acknowledged")

    def _terminal(
        self, run: _AnswerRun, admission: AgentAdmission
    ) -> AnalystJobView | None:
        outcome = _expected_cancellation_outcome(admission)
        if admission.outcome == "cancellation-requested":
            if outcome is None:
                raise AnalystContainmentError(
                    "analyst cancellation response is invalid"
                )
            self._acknowledge(run, outcome)
        elif outcome is None:
            return None
        run.ticket_open = False
        status = "failed" if outcome == "provider-unavailable" else "cancelled"
        return run.result(status, _admission_reason(outcome))

    def _contain_ticket(self, ticket: AgentAdmissionTicket) -> None:
        try:
            cancelled = self._admission.cancel(ticket)
            if cancelled.outcome == "cancellation-requested":
                terminal = self._admission.acknowledge_cancellation(ticket)
                contained = terminal.outcome in {
                    "cancelled",
                    "deadline-exceeded",
                    "provider-unavailable",
                }
            else:
                contained = cancelled.outcome in {
                    "cancelled",
                    "completed",
                    "deadline-exceeded",
                    "provider-unavailable",
                }
        except BaseException:
            contained = False
        if not contained:
            raise AnalystContainmentError("analyst admission could not be contained")


def _valid_lease(admission: AgentAdmission) -> bool:
    return (
        admission.outcome == "admitted"
        and admission.route is ExecutionRoute.COMPLEX_ORCHESTRATION
        and isinstance(admission.provider_generation, int)
        and not isinstance(admission.provider_generation, bool)
        and admission.provider_generation > 0
    )


def _librarian_failure(view: LibrarianJobView) -> tuple[str, str]:
    if view.status == "evidence-unavailable":
        return "evidence-unavailable", view.reason or "evidence-unavailable"
    if view.status == "failed" and view.reason == "stale-generation":
        return "evidence-unavailable", "stale-generation"
    if view.status == "cancelled":
        return "cancelled", view.reason or "client-cancelled"
    if view.status == "failed":
        return "failed", view.reason or "storage-unavailable"
    raise AnalystContainmentError("analyst librarian entered an unknown state")


def _remaining_deadline_ms(deadline: float) -> int | None:
    remaining = int(max(0.0, deadline - time.monotonic()) * 1_000)
    if remaining <= 0:
        return None
    return remaining


def _expected_cancellation_outcome(admission: AgentAdmission) -> str | None:
    if admission.outcome in {
        "cancelled",
        "deadline-exceeded",
        "provider-unavailable",
    }:
        return admission.outcome
    if admission.outcome != "cancellation-requested":
        return None
    return {
        "client-requested": "cancelled",
        "deadline-exceeded": "deadline-exceeded",
        "provider-unavailable": "provider-unavailable",
    }.get(admission.cancellation_reason)


def _admission_reason(outcome: str) -> str:
    return {
        "cancelled": "client-cancelled",
        "deadline-exceeded": "deadline-exceeded",
        "provider-unavailable": "provider-unavailable",
        "owner-queue-full": "capacity-unavailable",
        "queue-full": "capacity-unavailable",
    }.get(outcome, "admission-failed")


def _cancellation_reason(cancellation: threading.Event, deadline: float) -> str:
    if cancellation.is_set():
        return "client-cancelled"
    if time.monotonic() >= deadline:
        return "deadline-exceeded"
    return "client-cancelled"


def _forward_cancellation(
    source: threading.Event,
    target: threading.Event,
    stopped: threading.Event,
) -> None:
    while not stopped.wait(0.01):
        if source.is_set():
            target.set()
            return


__all__ = [
    "ANALYST_OPERATION_DEADLINE_SECONDS",
    "ANALYST_TERMINAL_AUDIT_DEADLINE_SECONDS",
    "ANALYST_WORKFLOW_DEADLINE_SECONDS",
    "AnalystContainmentError",
    "AnalystJobView",
    "AnalystService",
]

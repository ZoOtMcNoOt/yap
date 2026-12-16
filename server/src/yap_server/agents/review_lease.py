"""One broker ticket, provider generation and cancellation lifetime per review."""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
import threading
import time
from typing import Literal, Protocol

from yap_server.auth import AuthenticatedPrincipal

from .admission_protocol import AgentAdmission, AgentAdmissionTicket, AgentWorkSpec


@dataclass(frozen=True, slots=True)
class ReviewFailure:
    status: Literal["cancelled", "failed", "evidence-unavailable"]
    reason: str


class ReviewAdmission(Protocol):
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


class ReviewLease:
    """Only an admitted generation may complete. Uncertain tickets require cleanup."""

    def __init__(
        self,
        admission: ReviewAdmission,
        work: AgentWorkSpec,
        caller: threading.Event,
        operation_seconds: float,
        error: type[RuntimeError],
    ) -> None:
        self.started = time.monotonic()
        self._deadline = self.started + operation_seconds
        self._admission = admission
        self._work = work
        self._caller = caller
        self._error = error
        self._ticket = admission.new_ticket()
        self._open = False
        self.generation: int | None = None
        self.cancellation = threading.Event()

    @property
    def request_id(self) -> str:
        return self._ticket.request_id

    def cancelled(self) -> bool:
        # The forwarding thread can be asleep when a blocking read returns.
        return (
            self.cancellation.is_set()
            or self._caller.is_set()
            or time.monotonic() >= self._deadline
        )

    def cancellation_failure(self) -> ReviewFailure:
        expired = not self._caller.is_set() and time.monotonic() >= self._deadline
        return ReviewFailure(
            "cancelled", "deadline-exceeded" if expired else "client-cancelled"
        )

    @contextmanager
    def watch(self, workflow_seconds: float) -> Iterator[None]:
        """Interrupt blocking readers and model calls. Always join the watcher."""
        stopped = threading.Event()
        watcher = threading.Thread(
            target=self._watch_cancellation,
            args=(stopped,),
            name=f"{self._work.role.value}-cancellation-{self.request_id}",
            daemon=False,
        )
        watcher.start()
        try:
            yield
        finally:
            stopped.set()
            watcher.join()
            if time.monotonic() > self.started + workflow_seconds:
                self.cancellation.set()
            if self._open:
                self._contain()

    def _watch_cancellation(self, stopped: threading.Event) -> None:
        while not stopped.is_set():
            remaining = self._deadline - time.monotonic()
            if self._caller.is_set() or remaining <= 0:
                self.cancellation.set()
                return
            stopped.wait(min(0.01, remaining))

    def acquire(
        self, principal: AuthenticatedPrincipal, source_sha256: str
    ) -> ReviewFailure | None:
        if self.cancelled():
            return self.cancellation_failure()
        remaining = _remaining_deadline_ms(self._deadline)
        if remaining is None:
            return ReviewFailure("cancelled", "deadline-exceeded")
        # A lost reply does not prove that the broker rejected the submission.
        self._open = True
        admission = self._admission.submit(
            self._ticket,
            principal=principal,
            work=self._work,
            source_sha256=source_sha256,
            remaining_deadline_ms=remaining,
        )
        terminal = self._terminal(admission)
        if terminal is not None:
            return terminal
        if admission.outcome not in {"queued", "admitted"}:
            self._open = False
            return ReviewFailure("failed", _admission_reason(admission.outcome))
        while admission.outcome == "queued":
            if self.cancelled() or self.cancellation.wait(0.05):
                return self.cancel()
            admission = self._admission.status(self._ticket)
            terminal = self._terminal(admission)
            if terminal is not None:
                return terminal
        if not self._valid_admission(admission):
            raise self._error("admission lease identity is invalid")
        self.generation = admission.provider_generation
        return self.cancel() if self.cancelled() else None

    def _valid_admission(self, admission: AgentAdmission) -> bool:
        generation = admission.provider_generation
        return (
            admission.outcome == "admitted"
            and admission.route is self._work.route
            and isinstance(generation, int)
            and not isinstance(generation, bool)
            and generation > 0
        )

    def complete(self) -> ReviewFailure | None:
        """Apply identical checks after model work and after rejected evidence."""
        current = self._admission.status(self._ticket)
        terminal = self._terminal(current)
        if terminal is not None:
            return terminal
        if (
            not self._valid_admission(current)
            or current.provider_generation != self.generation
        ):
            raise self._error("admission changed before completion")
        if self.cancelled():
            return self.cancel()
        completed = self._admission.complete(self._ticket)
        terminal = self._terminal(completed)
        if terminal is not None:
            return terminal
        if completed.outcome != "completed":
            raise self._error("admission lease did not complete")
        self._open = False
        return self.cancellation_failure() if self.cancelled() else None

    def cancel(self) -> ReviewFailure:
        failure = self._terminal(self._admission.cancel(self._ticket))
        if failure is None:
            raise self._error("cancellation was not admitted")
        if failure.reason == "client-cancelled":
            return self.cancellation_failure()
        return failure

    def _acknowledge(self, expected: str) -> None:
        terminal = self._admission.acknowledge_cancellation(self._ticket)
        if terminal.outcome != expected or terminal.ticket != self._ticket:
            raise self._error("cancellation was not acknowledged")
        self._open = False

    def _terminal(self, admission: AgentAdmission) -> ReviewFailure | None:
        if admission.ticket != self._ticket:
            raise self._error("admission ticket identity changed")
        outcome = _expected_cancellation_outcome(admission)
        if admission.outcome == "cancellation-requested":
            if outcome is None:
                raise self._error("cancellation response is invalid")
            self._acknowledge(outcome)
        elif outcome is None:
            return None
        else:
            self._open = False
        if outcome == "provider-unavailable":
            return ReviewFailure("failed", outcome)
        return ReviewFailure("cancelled", _admission_reason(outcome))

    def _contain(self) -> None:
        try:
            terminal = self._admission.cancel(self._ticket)
            if self._terminal(terminal) is None and terminal.outcome != "completed":
                raise self._error("admission remains unconfirmed")
        except Exception as error:
            raise self._error("admission could not be contained") from error
        self._open = False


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

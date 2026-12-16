"""Run a source-bound review. Only a successful terminal audit releases a product."""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass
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
from yap_server.knowledge.vllm_reasoning_client import (
    VllmRequestRejected,
    VllmTransportNotContained,
)

from .admission_protocol import AgentWorkSpec
from .review_lease import ReviewAdmission, ReviewFailure, ReviewLease


class EvidenceReader[Request, Evidence](Protocol):
    def read(
        self,
        request: Request,
        *,
        principal: AuthenticatedPrincipal,
        cancellation: threading.Event,
    ) -> Evidence: ...


@dataclass(frozen=True, slots=True)
class ReviewRecord[Request, Evidence]:
    request: Request
    principal: AuthenticatedPrincipal
    request_id: str
    provider_generation: int | None
    started: float
    cancellation: threading.Event
    evidence: Evidence | None
    deadline: float

    @property
    def duration_ms(self) -> int:
        return max(0, round((time.monotonic() - self.started) * 1000))


class EvidenceReview[Request, Evidence, Product, View](ABC):
    """Common ordering and failure policy. Each role defines its evidence and output."""

    work: AgentWorkSpec
    operation_seconds: float
    audit_seconds: float
    workflow_seconds: float
    containment_error: type[RuntimeError]
    evidence_changed: type[Exception]

    def __init__(
        self, admission: ReviewAdmission, reader: EvidenceReader[Request, Evidence]
    ) -> None:
        self._admission = admission
        self._reader = reader

    @abstractmethod
    def _validate(self, request: Request, evidence: Evidence) -> ReviewFailure | None:
        """Reject invalid, incomplete or insufficient evidence before dispatch."""

    @abstractmethod
    def _select(
        self, request: Request, evidence: Evidence, cancellation: threading.Event
    ) -> Product | None:
        """Build a grounded product or return None if the model abstains."""

    @abstractmethod
    def _record(
        self, record: ReviewRecord[Request, Evidence], result: Product | ReviewFailure
    ) -> View:
        """Write the role-specific audit before constructing the response."""

    def _run(
        self,
        request: Request,
        principal: AuthenticatedPrincipal,
        cancellation: threading.Event,
        source_sha256: str,
    ) -> View:
        lease = ReviewLease(
            self._admission,
            self.work,
            cancellation,
            self.operation_seconds,
            self.containment_error,
        )
        with lease.watch(self.workflow_seconds):
            evidence: Evidence | None = None
            result: Product | ReviewFailure | None
            result = lease.acquire(principal, source_sha256)
            if result is None:
                evidence, result = self._evaluate(request, principal, lease)
            record = ReviewRecord(
                request=request,
                principal=principal,
                request_id=lease.request_id,
                provider_generation=lease.generation,
                started=lease.started,
                cancellation=lease.cancellation,
                evidence=evidence,
                deadline=lease.started + self.audit_seconds,
            )
            if isinstance(result, ReviewFailure):
                return self._record(record, result)
            return self._publish(record, result, lease)

    def _evaluate(
        self, request: Request, principal: AuthenticatedPrincipal, lease: ReviewLease
    ) -> tuple[Evidence | None, Product | ReviewFailure]:
        evidence: Evidence | None = None
        result: Product | ReviewFailure | None
        try:
            evidence = self._reader.read(
                request, principal=principal, cancellation=lease.cancellation
            )
            result = self._validate(request, evidence)
        except KnowledgeToolCancelled:
            return evidence, lease.cancel()
        except KnowledgeToolCancellationFailed as error:
            raise self.containment_error("evidence read was not contained") from error
        except (KnowledgeGenerationStale, self.evidence_changed):
            result = ReviewFailure("evidence-unavailable", "stale-generation")
        except LookupError:
            result = ReviewFailure("evidence-unavailable", "empty-result")
        except PermissionError:
            result = ReviewFailure("failed", "unauthorized")
        except (KnowledgeToolTimedOut, QueryCanceled, LockNotAvailable):
            result = ReviewFailure("failed", "storage-timeout")
        except (OSError, PostgresError):
            result = ReviewFailure("failed", "storage-unavailable")

        if lease.cancelled():
            return evidence, lease.cancel()
        if result is None:
            if evidence is None:
                raise self.containment_error("evidence is missing after validation")
            try:
                result = self._select(request, evidence, lease.cancellation)
            except KnowledgeToolCancelled:
                return evidence, lease.cancel()
            except (ReasoningRetryableError, VllmRequestRejected):
                result = ReviewFailure("failed", "runtime-unavailable")
            except ValueError:
                result = ReviewFailure("failed", "invalid-output")
            except VllmTransportNotContained as error:
                raise self.containment_error(
                    "model transport was not contained"
                ) from error
            except RuntimeError as error:
                raise self.containment_error(
                    "model failed outside the bounded transport contract"
                ) from error
            if result is None:
                result = ReviewFailure(
                    "evidence-unavailable", "model-evidence-unavailable"
                )

        # Provider loss or cancellation takes precedence over the local outcome.
        terminal = lease.complete()
        return evidence, terminal if terminal is not None else result

    def _publish(
        self,
        record: ReviewRecord[Request, Evidence],
        product: Product,
        lease: ReviewLease,
    ) -> View:
        try:
            return self._record(record, product)
        except (KnowledgeToolCancelled, KnowledgeToolTimedOut):
            failure = lease.cancellation_failure()
        except (KnowledgeGenerationStale, LookupError, self.evidence_changed):
            failure = ReviewFailure("evidence-unavailable", "stale-generation")
        except (QueryCanceled, LockNotAvailable):
            failure = ReviewFailure("failed", "storage-timeout")
        except (OSError, PostgresError):
            failure = ReviewFailure("failed", "storage-unavailable")
        return self._record(record, failure)

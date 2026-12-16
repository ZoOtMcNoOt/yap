"""The same lease must cover both the evidence check and the model decision."""

from dataclasses import replace
import threading
import unittest
from unittest.mock import patch

from yap_server.agents.admission_protocol import AgentAdmission, ExecutionRoute
from yap_server.agents.auditor_service import AuditorContainmentError, AuditorService
from yap_server.agents.coordinator_service import (
    CoordinatorContainmentError,
    CoordinatorService,
)

from tests.agents import test_auditor_service as auditor
from tests.agents import test_coordinator_service as coordinator


class ReviewLifecycle:
    def setUp(self):
        self.new_review()

    def new_review(self):
        fixtures = self.fixtures
        self.events = []
        self.admission = fixtures._Admission(self.events)
        self.reader = fixtures._Reader(self.events)
        self.model = fixtures._Model(self.events)
        self.auditor = fixtures._Auditor(self.events)
        self.cancellation = threading.Event()
        self.service = self.service_type(
            admission=self.admission,
            evidence_reader=self.reader,
            model=self.model,
            result_auditor=self.auditor,
        )

    def review(self):
        return self.operation(
            self.service,
            self.fixtures._request(),
            principal=self.fixtures._principal(),
            cancellation=self.cancellation,
        )

    def assert_cancelled_before_model(self, view):
        self.assertEqual((view.status, view.reason), ("cancelled", "client-cancelled"))
        self.assertEqual(self.model.calls, 0)
        self.assertNotIn("complete", self.events)
        self.assertEqual(
            self.events[-3:], ["cancel", "acknowledge-cancellation", "audit"]
        )
        self.assertEqual(len(self.auditor.records), 1)
        self.assertIsNone(self.auditor.records[0][self.output_key])

    def test_caller_cancelled_during_read_immediately_stops_model_dispatch(self):
        def read(*args, **kwargs):
            self.cancellation.set()
            return self.reader.evidence

        with patch.object(self.reader, "read", side_effect=read):
            self.assert_cancelled_before_model(self.review())

    def test_cancellation_also_wins_on_truncated_evidence(self):
        def read(*args, cancellation, **kwargs):
            cancellation.set()
            return self.fixtures._evidence(exhausted=True)

        with patch.object(self.reader, "read", side_effect=read):
            self.assert_cancelled_before_model(self.review())

    def test_cancel_during_completion_supersedes_evidence_failure(self):
        self.reader.evidence = self.fixtures._evidence(exhausted=True)
        self.admission.complete_hook = self.cancellation.set
        view = self.review()
        self.assertEqual((view.status, view.reason), ("cancelled", "client-cancelled"))
        self.assertEqual(self.events[-2:], ["complete", "audit"])
        self.assertEqual(len(self.auditor.records), 1)
        self.assertEqual(self.model.calls, 0)

    def test_completion_requires_the_original_lease_for_every_evidence_outcome(self):
        expected = ExecutionRoute.COMPLEX_ORCHESTRATION
        for exhausted in (False, True):
            for route in (expected, ExecutionRoute.RAPID_AUTOMATION):
                for generation in (None, False, True, -1, 0, 1, 1.0, 2):
                    with self.subTest(
                        exhausted=exhausted, route=route, generation=generation
                    ):
                        self.new_review()
                        self.admission.provider_generation = 1
                        self.reader.evidence = self.fixtures._evidence(
                            exhausted=exhausted
                        )
                        valid = (
                            route is expected
                            and type(generation) is int
                            and generation == 1
                        )
                        self.check_completion(route, generation, valid, exhausted)

    def check_completion(self, route, generation, valid, exhausted):
        def status(ticket):
            return replace(
                self.admission._view(ticket),
                route=route,
                provider_generation=generation,
            )

        with patch.object(self.admission, "status", side_effect=status):
            if valid:
                view = self.review()
                self.assertEqual(self.events[-2:], ["complete", "audit"])
                self.assertEqual(len(self.auditor.records), 1)
                self.assertEqual(
                    view.status, "evidence-unavailable" if exhausted else "complete"
                )
                self.assertEqual(getattr(view, self.output_key) is None, exhausted)
            else:
                with self.assertRaisesRegex(
                    self.containment_error, "changed before completion"
                ):
                    self.review()
                self.assertNotIn("complete", self.events)
                self.assertEqual(
                    self.events[-2:], ["cancel", "acknowledge-cancellation"]
                )
                self.assertEqual(self.auditor.records, [])
        self.assertEqual(self.model.calls, int(not exhausted))

    def test_queue_reply_for_different_ticket_cannot_end_this_request(self):
        def submit(ticket, **kwargs):
            return AgentAdmission(
                replace(ticket, request_id="other-request"), "queue-full"
            )

        with patch.object(self.admission, "submit", side_effect=submit):
            with self.assertRaisesRegex(self.containment_error, "ticket identity"):
                self.review()
        self.assertEqual(self.events[-2:], ["cancel", "acknowledge-cancellation"])
        self.assertEqual(self.auditor.records, [])

    def test_deadline_interrupts_blocking_evidence_read_and_joins_watcher(self):
        def read(*args, cancellation, **kwargs):
            self.assertTrue(cancellation.wait(2))
            return self.reader.evidence

        with (
            patch.object(self.service, "operation_seconds", 0.05),
            patch.object(self.reader, "read", side_effect=read) as reader,
        ):
            view = self.review()
        reader.assert_called_once()
        self.assertEqual((view.status, view.reason), ("cancelled", "deadline-exceeded"))
        self.assertEqual(self.model.calls, 0)
        self.assertEqual(
            self.events[-3:], ["cancel", "acknowledge-cancellation", "audit"]
        )
        self.assertFalse(
            any(
                t.name.endswith(f"-cancellation-{view.request_id}")
                for t in threading.enumerate()
            )
        )

    def test_provider_loss_during_queueing_is_acknowledged_before_audit(self):
        self.admission.outcome = "queued"

        def status(ticket):
            return AgentAdmission(
                ticket,
                "cancellation-requested",
                cancellation_reason="provider-unavailable",
            )

        def acknowledge(ticket):
            self.events.append("acknowledge-cancellation")
            return AgentAdmission(ticket, "provider-unavailable")

        with (
            patch.object(self.admission, "status", side_effect=status),
            patch.object(
                self.admission, "acknowledge_cancellation", side_effect=acknowledge
            ),
        ):
            view = self.review()
        self.assertEqual((view.status, view.reason), ("failed", "provider-unavailable"))
        self.assertEqual(self.events[-2:], ["acknowledge-cancellation", "audit"])
        self.assertEqual((self.reader.calls, self.model.calls), (0, 0))
        self.assertIsNone(self.auditor.records[0]["provider_generation"])


class CoordinatorLifecycleTests(ReviewLifecycle, unittest.TestCase):
    fixtures = coordinator
    service_type = CoordinatorService
    operation = staticmethod(CoordinatorService.coordinate)
    containment_error = CoordinatorContainmentError
    output_key = "bundle"


class AuditorLifecycleTests(ReviewLifecycle, unittest.TestCase):
    fixtures = auditor
    service_type = AuditorService
    operation = staticmethod(AuditorService.audit)
    containment_error = AuditorContainmentError
    output_key = "report"

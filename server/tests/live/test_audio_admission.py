from __future__ import annotations

from itertools import permutations
import unittest

from yap_server.live import LiveProtocolError, LiveSessionRegistry
from yap_server.live.events import PendingAudioChunk
from yap_server.live.sessions import MAX_REPLAY_KEYS_PER_SESSION

from tests.live.fixtures import chunk_event, make_principal, ping_event, start_event


class LiveAudioAdmissionTests(unittest.TestCase):
    """Exercise declaration and commit separately, without relying on socket timing."""

    def setUp(self) -> None:
        self.principal = make_principal(expires_at_unix=2_000_000_000)
        self.registry = LiveSessionRegistry()
        self.registry.start(self.principal, "first", start_event())
        self.audio = bytes(640)

    def declare(self, sequence: int) -> PendingAudioChunk:
        start = (sequence - 1) * 320
        return self.registry.prepare_audio_chunk(
            self.principal,
            "first",
            chunk_event(
                self.audio,
                event_sequence=sequence,
                sequence_start=start,
                sequence_end=start + 319,
            ),
        )

    def test_declaration_captures_the_validated_sequence(self) -> None:
        event = chunk_event(self.audio)
        pending = self.registry.prepare_audio_chunk(self.principal, "first", event)
        event["eventSequence"] = 2
        self.registry.commit_audio_chunk(self.principal, "first", pending, self.audio)
        pong = self.registry.ping(self.principal, "first", ping_event(2))
        self.assertEqual(pong.outbound[0]["eventType"], "pong")

    def test_commit_rechecks_capacity_without_spending_a_rejected_sequence(
        self,
    ) -> None:
        for sequence in range(1, MAX_REPLAY_KEYS_PER_SESSION):
            self.registry.commit_audio_chunk(
                self.principal, "first", self.declare(sequence), self.audio
            )
        last = self.declare(MAX_REPLAY_KEYS_PER_SESSION)
        next_sequence = MAX_REPLAY_KEYS_PER_SESSION + 1
        waiting = self.declare(next_sequence)
        self.registry.commit_audio_chunk(self.principal, "first", last, self.audio)
        with self.assertRaises(LiveProtocolError) as raised:
            self.registry.commit_audio_chunk(
                self.principal, "first", waiting, self.audio
            )
        self.assertEqual(raised.exception.code, "SESSION_REPLAY_LIMIT")
        pong = self.registry.ping(self.principal, "first", ping_event(next_sequence))
        self.assertEqual(pong.outbound[0]["eventType"], "pong")

    def test_pending_audio_does_not_follow_a_reconnected_session(self) -> None:
        pending = self.declare(1)
        self.registry.disconnect("first")
        self.registry.start(self.principal, "second", start_event())
        with self.assertRaises(LiveProtocolError) as raised:
            self.registry.commit_audio_chunk(
                self.principal, "first", pending, self.audio
            )
        self.assertEqual(raised.exception.code, "LIVE_SESSION_NOT_FOUND")
        pong = self.registry.ping(self.principal, "second", ping_event(1))
        self.assertEqual(pong.outbound[0]["eventType"], "pong")

    def test_invalid_payloads_do_not_consume_the_sequence(self) -> None:
        pending = self.declare(1)
        for payload, code in [
            (self.audio[:-1], "CHUNK_LENGTH_MISMATCH"),
            (b"a" * len(self.audio), "CHUNK_HASH_MISMATCH"),
        ]:
            with self.assertRaises(LiveProtocolError) as raised:
                self.registry.commit_audio_chunk(
                    self.principal, "first", pending, payload
                )
            self.assertEqual(raised.exception.code, code)
        pong = self.registry.ping(self.principal, "first", ping_event(1))
        self.assertEqual(pong.outbound[0]["eventType"], "pong")

    def test_audio_timeline_matches_first_accepted_content_in_every_commit_order(
        self,
    ) -> None:
        # Every declaration has its own event sequence but reuses one of
        # two audio ranges. Only a new range at a new high water mark counts.
        for order in permutations(range(1, 6)):
            with self.subTest(order=order):
                registry = LiveSessionRegistry()
                registry.start(self.principal, "first", start_event())
                pending = {}
                for sequence in order:
                    start = (sequence % 2) * 320
                    pending[sequence] = registry.prepare_audio_chunk(
                        self.principal,
                        "first",
                        chunk_event(
                            self.audio,
                            event_sequence=sequence,
                            sequence_start=start,
                            sequence_end=start + 319,
                        ),
                    )
                for sequence in order:
                    registry.commit_audio_chunk(
                        self.principal, "first", pending[sequence], self.audio
                    )

                records = [n for i, n in enumerate(order) if n == max(order[: i + 1])]
                first_per_range = {}
                for n in records:
                    first_per_range.setdefault(n % 2, n)
                result = registry.finish(
                    self.principal,
                    "first",
                    {
                        "schemaVersion": 1,
                        "sessionId": "session-1",
                        "eventSequence": 6,
                        "eventType": "session.finish",
                        "lastAudioEventSequence": max(first_per_range.values()),
                    },
                    request_id="finish",
                )
                self.assertTrue(result.close)
                self.assertEqual(
                    result.outbound[0]["error"]["code"], "LIVE_ASR_UNAVAILABLE"
                )

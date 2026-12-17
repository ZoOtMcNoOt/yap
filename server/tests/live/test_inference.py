"""Exercise the private socket, resident HTTP adapter and real scheduler with fake GPU steps."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from types import SimpleNamespace
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

from websockets.sync.client import connect
from yap_server.live import (
    LIVE_SUBPROTOCOL,
    LiveSessionRegistry,
    PrivateLiveWebSocketServer,
)
from yap_server.pools.model_lock import load_model_pool_lock
from yap_server.pools.nemo_stream_scheduler import NemoStreamScheduler
from yap_server.pools.nemotron_nemo_pipeline import NemotronNemoPipeline
from yap_server.pools.nemotron_nemo_service import (
    NemotronNemoApplication,
    _NemotronNemoHttpServer,
)
from yap_server.pools.nemotron_nemo_streaming import NemotronNemoStreamingEngine

from .fixtures import make_principal, chunk_event, start_event, gap_event
from .test_websocket_server import _MutableAuthenticator, _send_json, _recv_json

FRAME = 17920
KEY = "fixture-private-key"
LOCK = load_model_pool_lock(
    Path(__file__).resolve().parents[2] / "nemotron-nemo-serving.lock.json"
)


@dataclass(frozen=True)
class Frame:
    samples: bytes
    stream_id: int
    options: str | None
    is_first: bool = True
    is_last: bool = True


class Pipeline(NemotronNemoPipeline):
    def __init__(self):
        self.frames = []
        self.released = []
        self.entered = threading.Event()
        self.queued = threading.Event()
        self.resume = threading.Event()
        self.resume.set()
        self._scheduler = NemoStreamScheduler(
            pipeline=self,
            stream_factory=self._stream_factory,
            release_stream=self.released.append,
            max_streams=8,
        )

    def _stream_factory(self, pcm_bytes, language, stream_id):
        if stream_id == 2:
            self.queued.set()
        yield [Frame(pcm_bytes, stream_id, language)]

    def transcribe_step(self, frames):
        self.frames.extend(frames)
        self.entered.set()
        if not self.resume.wait(3):
            raise TimeoutError()
        return [
            SimpleNamespace(
                stream_id=f.stream_id,
                final_transcript="hello world<en-US>" if f.is_last else "",
                partial_transcript="hello" if not f.is_last else "",
            )
            for f in frames
        ]

    def close(self):
        self.resume.set()
        self._scheduler.close()


class Engine(NemotronNemoStreamingEngine):
    def __init__(self):
        self._runtime = Pipeline()
        self._closed = False
        self._lock = LOCK
        self._fixed_locales = ("en-US",)
        self._prompt_locales = ("auto", "en-US")
        self._versions = dict(LOCK.runtime_overlay_packages)

    def serving_identity(self):
        from tests.model_pools.test_nemotron_nemo_service import _FakeEngine

        value = _FakeEngine(self._lock).serving_identity()
        value["runtime"]["servingEngineVersion"] = self._versions["nemo_toolkit"]
        return value


class LiveInferenceTests(unittest.TestCase):
    def setUp(self):
        self.engine = Engine()
        self.pipeline = self.engine._runtime
        self.addCleanup(self.pipeline.close)
        temp = self.enterContext(tempfile.TemporaryDirectory())
        self.app = NemotronNemoApplication(
            engine=self.engine, lock=LOCK, storage_root=Path(temp).resolve()
        )
        http = self.enterContext(
            _NemotronNemoHttpServer(("127.0.0.1", 0), application=self.app, api_key=KEY)
        )
        thread = threading.Thread(target=http.serve_forever, args=(0.02,))
        thread.start()
        self.addCleanup(thread.join, 2)
        self.addCleanup(http.shutdown)
        self.endpoint = f"http://127.0.0.1:{http.server_port}"

    def test_resident_live_frames_share_one_lease_and_only_first_has_prompt(self):
        from yap_server.live.nemo import NemoProvider

        provider = NemoProvider(self.endpoint, KEY, LOCK)
        with provider.open("en-US") as stream:
            self.assertEqual(self.app.readiness()[1]["capacity"]["activeRequests"], 1)
            self.assertEqual(stream.step(bytes(2 * FRAME), False), "hello")
            self.assertEqual(stream.step(bytes(4), True), "hello world")
        self.assertEqual(
            [(f.is_first, f.is_last, f.options) for f in self.pipeline.frames],
            [(True, False, "en-US"), (False, True, None)],
        )
        self.assertEqual(self.pipeline.released, [1])

    def listen(self, *, clock=time.monotonic):
        from yap_server.live.nemo import NemoProvider

        self.auth = _MutableAuthenticator()
        self.principal = make_principal(expires_at_unix=int(time.time()) + 3600)
        self.auth.tokens["valid"] = self.principal
        self.registry = LiveSessionRegistry(
            provider=NemoProvider(self.endpoint, KEY, LOCK), monotonic=clock
        )
        self.ws = self.enterContext(
            PrivateLiveWebSocketServer(
                self.auth,
                port=0,
                registry=self.registry,
                authorization_recheck_seconds=0.02,
            )
        )
        self.addCleanup(self.pipeline.resume.set)

    def connect(self, session="session-1"):
        connection = self.enterContext(
            connect(
                self.ws.url,
                additional_headers={"Authorization": "Bearer valid"},
                subprotocols=[LIVE_SUBPROTOCOL],
                proxy=None,
                open_timeout=2,
                close_timeout=1,
            )
        )
        _send_json(connection, dict(start_event(session), languageBcp47="en-US"))
        return connection

    def send_chunk(self, connection, payload, seq=1, start=0):
        _send_json(
            connection,
            chunk_event(
                payload,
                event_sequence=seq,
                sequence_start=start,
                sequence_end=start + len(payload) // 2 - 1,
            ),
        )
        connection.send(payload)

    def finish(self, connection, seq=2):
        _send_json(
            connection,
            dict(
                schemaVersion=1,
                sessionId="session-1",
                eventType="session.finish",
                eventSequence=seq,
                lastAudioEventSequence=seq - 1,
                captureManifestSha256="a" * 64,
            ),
        )

    def test_live_partial_reconnect_replay_then_final_has_exact_audio(self):
        self.listen()
        connection = self.connect()
        self.assertEqual(_recv_json(connection)["eventType"], "session.accepted")
        pcm = b"\x20\x00" * (FRAME + 1)
        self.send_chunk(connection, pcm)
        partial = _recv_json(connection)
        self.assertEqual(
            (partial["eventType"], partial["revision"], partial["text"]),
            ("transcript.partial", 1, "hello"),
        )
        connection.close()
        connection = self.connect()
        self.assertEqual(_recv_json(connection)["eventType"], "session.accepted")
        self.send_chunk(connection, pcm)
        tail = b"\x42\x00" * 10
        self.send_chunk(connection, tail, 2, FRAME + 1)
        self.finish(connection, 3)
        final = _recv_json(connection)
        ended = _recv_json(connection)
        self.assertEqual(final["eventType"], "transcript.final")
        from tests.contract import contract_schema_support as schemas
        from tests.contract import contract_http_values as http

        live = schemas.load_json(http.LIVE_EVENTS_PATH)
        docs = {
            "live-events.schema.json": live,
            "openapi.json": schemas.load_json(http.OPENAPI_PATH),
        }
        for kind, value in (
            ("TranscriptPartialEvent", partial),
            ("TranscriptFinalEvent", final),
            ("SessionFinishedEvent", ended),
        ):
            schemas.assert_schema_subset(
                value,
                live["$defs"][kind],
                document_name="live-events.schema.json",
                documents=docs,
            )
        self.assertEqual(final["result"]["transcript"], "hello world")
        self.assertEqual(final["result"]["sessionId"], "session-1")
        self.assertEqual(final["result"]["captureManifestSha256"], "a" * 64)
        self.assertEqual(
            final["result"]["modelProvenance"][0]["revision"], LOCK.model_revision
        )
        self.assertEqual(ended["status"], "complete")
        self.assertEqual(b"".join(f.samples for f in self.pipeline.frames), pcm + tail)
        replay = self.connect()
        self.assertEqual(_recv_json(replay), final)
        self.assertEqual(_recv_json(replay), ended)
        self.assertEqual(self.pipeline.released, [1])

    def test_exact_frame_is_flushed_once_without_synthetic_audio(self):
        self.listen()
        ws = self.connect()
        _recv_json(ws)
        self.send_chunk(ws, bytes(FRAME * 2))
        self.finish(ws)
        self.assertEqual(_recv_json(ws)["eventType"], "transcript.final")
        self.assertEqual(_recv_json(ws)["status"], "complete")
        self.assertEqual(
            [(len(f.samples), f.is_last) for f in self.pipeline.frames],
            [(2 * FRAME, True)],
        )

    def test_cancel_while_inference_blocked_does_not_wait_or_publish(self):
        self.listen()
        ws = self.connect()
        _recv_json(ws)
        self.pipeline.resume.clear()
        self.send_chunk(ws, bytes(FRAME * 2 + 2))
        self.assertTrue(self.pipeline.entered.wait(1))
        _send_json(
            ws,
            dict(
                schemaVersion=1,
                sessionId="session-1",
                eventSequence=2,
                eventType="session.cancel",
                reason="stop",
            ),
        )
        self.assertEqual(_recv_json(ws, timeout=1)["status"], "cancelled")
        self.pipeline.resume.set()
        self.assertEqual(_recv_json(self.connect())["status"], "cancelled")
        self.wait_released()

    def wait_released(self):
        deadline = time.monotonic() + 2
        while (
            self.app.readiness()[1]["capacity"]["activeRequests"]
            and time.monotonic() < deadline
        ):
            time.sleep(0.01)
        self.assertEqual(self.app.readiness()[1]["capacity"]["activeRequests"], 0)
        self.assertEqual(self.pipeline.released, [1])

    def test_disconnected_stream_expires_without_another_request(self):
        now = [0.0]
        self.listen(clock=lambda: now[0])
        ws = self.connect()
        _recv_json(ws)
        self.send_chunk(ws, bytes(FRAME * 2 + 2))
        _recv_json(ws)
        ws.close()
        deadline = time.monotonic() + 1
        while self.ws.active_connection_count and time.monotonic() < deadline:
            time.sleep(0.01)
        now[0] = 31
        self.wait_released()

    def test_gap_never_publishes_complete_or_joins_discontinuous_audio(self):
        self.listen()
        ws = self.connect()
        _recv_json(ws)
        self.send_chunk(ws, bytes(20))
        _send_json(ws, gap_event(2))
        self.assertEqual(_recv_json(ws)["error"]["code"], "LIVE_AUDIO_INTERRUPTED")
        self.assertEqual(self.pipeline.frames, [])

    def test_malformed_pcm_does_not_reach_decoder(self):
        self.listen()
        ws = self.connect()
        _recv_json(ws)
        _send_json(ws, chunk_event(bytes(3)))
        self.assertEqual(_recv_json(ws)["error"]["code"], "INVALID_LIVE_PCM")
        self.assertEqual(self.pipeline.frames, [])

    def test_explicit_configuration_and_provider_identity_are_required(self):
        from yap_server.live.nemo import build_live_provider

        config = {
            "YAP_NEMOTRON_NEMO_ENDPOINT": self.endpoint,
            "YAP_NEMOTRON_NEMO_API_KEY": KEY,
        }
        self.assertIsNone(build_live_provider(config, authenticated=False))
        self.assertIsNone(build_live_provider(config, authenticated=True))
        config["YAP_SERVER_LIVE_ASR"] = "nemotron-nemo"
        for invalid in [
            dict(config, YAP_NEMOTRON_NEMO_API_KEY="wrong"),
            dict(config, YAP_NEMOTRON_NEMO_ENDPOINT="http://example.org:18001"),
            dict(config, YAP_SERVER_LIVE_ASR="auto"),
        ]:
            with self.assertRaises(ValueError):
                build_live_provider(invalid, authenticated=True)
        with self.assertRaises(ValueError):
            build_live_provider(config, authenticated=False)
        provider = build_live_provider(config, authenticated=True)
        self.assertEqual(provider.lock.model_revision, LOCK.model_revision)
        self.assertEqual(self.pipeline.frames, [])

    def test_provider_capacity_has_no_fallback_or_transcript(self):
        from yap_server.live.nemo import NemoProvider

        provider = NemoProvider(self.endpoint, KEY, LOCK)
        for _ in range(8):
            self.enterContext(provider.open("en-US"))
        self.listen()
        ws = self.connect()
        _recv_json(ws)
        self.send_chunk(ws, bytes(10))
        self.finish(ws)
        error = _recv_json(ws)
        self.assertEqual(error["error"]["code"], "LIVE_CAPACITY_EXCEEDED")
        self.assertTrue(error["error"]["retryable"])
        self.assertEqual(_recv_json(ws)["status"], "failed")
        self.assertEqual(self.pipeline.frames, [])

    def test_provider_identity_change_never_sends_pcm(self):
        from dataclasses import replace

        self.listen()
        self.engine._lock = replace(LOCK, model_revision="different")
        ws = self.connect()
        _recv_json(ws)
        self.send_chunk(ws, bytes(10))
        self.finish(ws)
        self.assertEqual(_recv_json(ws)["error"]["code"], "LIVE_ASR_UNAVAILABLE")
        self.assertEqual(_recv_json(ws)["status"], "failed")
        self.assertEqual(self.pipeline.frames, [])

    def test_revocation_during_inference_aborts_without_publication(self):
        from websockets.exceptions import ConnectionClosed

        self.listen()
        ws = self.connect()
        _recv_json(ws)
        self.pipeline.resume.clear()
        self.send_chunk(ws, bytes(10))
        self.finish(ws)
        self.assertTrue(self.pipeline.entered.wait(1))
        self.auth.revoked.add(self.principal.key)
        with self.assertRaises(ConnectionClosed) as closed:
            ws.recv(timeout=1)
        self.assertEqual(closed.exception.rcvd.code, 4003)
        self.pipeline.resume.set()
        self.wait_released()
        self.assertEqual(self.registry.terminal_tombstone_count, 0)

    def test_finish_requires_capture_identity(self):
        self.listen()
        ws = self.connect()
        _recv_json(ws)
        self.send_chunk(ws, bytes(10))
        _send_json(
            ws,
            dict(
                schemaVersion=1,
                sessionId="session-1",
                eventType="session.finish",
                eventSequence=2,
                lastAudioEventSequence=1,
            ),
        )
        self.assertEqual(_recv_json(ws)["error"]["code"], "INVALID_SESSION_FINISH")
        self.assertEqual(self.pipeline.frames, [])

    def test_early_finish_cannot_consume_more_pcm_or_cross_a_connection(self):
        self.listen()
        ws = self.connect()
        _recv_json(ws)
        self.pipeline.resume.clear()
        self.send_chunk(ws, bytes(10))
        self.finish(ws)
        self.assertTrue(self.pipeline.entered.wait(1))
        _send_json(
            ws,
            chunk_event(bytes(4), event_sequence=3, sequence_start=5, sequence_end=6),
        )
        self.assertEqual(_recv_json(ws)["error"]["code"], "INVALID_LIVE_PCM")
        self.pipeline.resume.set()
        self.wait_released()

    def test_sample_conservation_at_frame_and_packet_boundaries(self):
        self.listen()
        # One-sample tails, misaligned packet splits, and exact frame multiples.
        for samples in (
            1,
            FRAME - 1,
            FRAME,
            FRAME + 1,
            2 * FRAME - 1,
            2 * FRAME,
            2 * FRAME + 1,
        ):
            with self.subTest(samples=samples):
                session = f"partition-{samples}"
                ws = self.connect(session)
                _recv_json(ws)
                pcm = bytes(i % 251 for i in range(2 * samples))
                cuts = sorted(
                    {0, samples, samples // 2, min(1, samples), min(FRAME - 1, samples)}
                )
                offset = len(self.pipeline.frames)
                for seq, (start, end) in enumerate(zip(cuts, cuts[1:]), 1):
                    piece = pcm[2 * start : 2 * end]
                    _send_json(
                        ws,
                        chunk_event(
                            piece,
                            session_id=session,
                            event_sequence=seq,
                            sequence_start=start,
                            sequence_end=end - 1,
                        ),
                    )
                    ws.send(piece)
                _send_json(
                    ws,
                    dict(
                        schemaVersion=1,
                        sessionId=session,
                        eventType="session.finish",
                        eventSequence=len(cuts),
                        lastAudioEventSequence=len(cuts) - 1,
                        captureManifestSha256="b" * 64,
                    ),
                )
                result = _recv_json(ws)
                if result["eventType"] == "transcript.partial":
                    result = _recv_json(ws)
                self.assertEqual(result["eventType"], "transcript.final")
                self.assertEqual(_recv_json(ws)["status"], "complete")
                frames = self.pipeline.frames[offset:]
                self.assertEqual(len(frames), (samples + FRAME - 1) // FRAME)
                self.assertEqual(b"".join(frame.samples for frame in frames), pcm)
                self.assertEqual(sum(frame.is_first for frame in frames), 1)
                self.assertEqual(sum(frame.is_last for frame in frames), 1)
                self.assertTrue(frames[0].is_first and frames[-1].is_last)

    def test_slow_provider_cannot_accumulate_unbounded_pending_audio(self):
        self.listen()
        ws = self.connect()
        _recv_json(ws)
        self.pipeline.resume.clear()
        self.send_chunk(ws, bytes(2 * FRAME + 2))
        self.assertTrue(self.pipeline.entered.wait(1))
        block = bytes(256 * 1024)
        self.send_chunk(ws, block, 2, FRAME + 1)
        self.send_chunk(ws, block, 3, FRAME + 1 + len(block) // 2)
        self.assertEqual(_recv_json(ws)["error"]["code"], "LIVE_CAPACITY_EXCEEDED")
        self.pipeline.resume.set()
        self.wait_released()
        self.assertEqual(len(self.pipeline.frames), 1)

    def test_provider_disconnect_never_restarts_a_partial_decoder(self):
        self.listen()
        ws = self.connect()
        _recv_json(ws)
        self.send_chunk(ws, bytes(2 * FRAME + 2))
        self.assertEqual(_recv_json(ws)["eventType"], "transcript.partial")
        # A socket shutdown from another thread need not wake a Windows reader.
        with patch("socket.socket.shutdown"):
            self.app.request_shutdown()
        self.wait_released()
        self.finish(ws)
        self.assertEqual(_recv_json(ws)["error"]["code"], "LIVE_ASR_UNAVAILABLE")
        self.assertEqual(_recv_json(ws)["status"], "failed")
        self.assertEqual(len(self.pipeline.frames), 1)

    def test_pcm_encoding_is_strictly_integral(self):
        self.listen()
        ws = self.connect()
        _recv_json(ws)
        _send_json(ws, dict(chunk_event(bytes(640)), channels=True))
        self.assertEqual(
            _recv_json(ws, timeout=0.5)["error"]["code"], "INVALID_AUDIO_CHUNK"
        )
        self.assertEqual(self.pipeline.frames, [])

    def test_idle_timeout_releases_private_lease_on_shutdown(self):
        self.listen()
        ws = self.connect()
        _recv_json(ws)
        self.send_chunk(ws, bytes(2 * FRAME + 2))
        _recv_json(ws)
        self.ws.close()
        self.wait_released()
        self.assertFalse(
            any(t.name == "yap-live-recognition" for t in threading.enumerate())
        )

    def test_peer_loss_while_another_stream_owns_gpu_skips_queued_inference(self):
        from concurrent.futures import ThreadPoolExecutor
        from yap_server.live.nemo import NemoProvider

        provider = NemoProvider(self.endpoint, KEY, LOCK)
        first = self.enterContext(provider.open("en-US"))
        second = self.enterContext(provider.open("en-US"))
        pool = self.enterContext(ThreadPoolExecutor(max_workers=2))
        self.pipeline.resume.clear()
        self.addCleanup(self.pipeline.resume.set)
        running = pool.submit(first.step, b"\x10\x00", True)
        self.assertTrue(self.pipeline.entered.wait(1))
        waiting = pool.submit(second.step, b"\x20\x00", True)
        self.assertTrue(self.pipeline.queued.wait(1))
        second.interrupt()
        with self.assertRaises(OSError):
            waiting.result(1)
        self.pipeline.resume.set()
        self.assertEqual(running.result(1), "hello world")
        deadline = time.monotonic() + 1
        while len(self.pipeline.released) < 2 and time.monotonic() < deadline:
            time.sleep(0.01)
        self.assertCountEqual(self.pipeline.released, [1, 2])
        self.assertEqual([frame.stream_id for frame in self.pipeline.frames], [1])

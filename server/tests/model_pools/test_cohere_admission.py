from __future__ import annotations

import array
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, contextmanager
from dataclasses import replace
import json
from pathlib import Path
import socket
import tempfile
import threading
import unittest

from yap_server.auth import PrincipalKey
from yap_server.pools.batch_contract import (
    ProviderServiceUnavailable,
    WorkerContainmentError,
    WorkerExecutionError,
)
from yap_server.pools.cohere_admission import CohereLease, current_lease
from yap_server.pools.vllm_transcription_client import VllmTranscriptionClient

from .batch_asr_fixtures import test_lock as _lock


@contextmanager
def endpoint():
    with closing(socket.socket(socket.AF_INET, socket.SOCK_STREAM)) as listener:
        listener.bind(("127.0.0.1", 0))
        listener.listen()
        listener.settimeout(3)
        yield listener


@unittest.skipUnless(
    hasattr(socket.socket, "recvmsg"), "Unix supervisor transport required"
)
class SupervisedRecordingTransportTests(unittest.TestCase):
    def test_startup_uses_one_private_identity_and_idle_receipt(self):
        lock = replace(
            _lock(),
            runtime_overlay_packages=(("vllm", "test"),),
            runtime_reported_serving_version="fixture-version",
        )
        endpoint = "http://127.0.0.1:8000"
        identity = dict(
            schemaVersion=1,
            outcome="inspected",
            providerGeneration=1,
            modelId=lock.model_id,
            servingVersion="fixture-version",
            endpoint=endpoint,
            idle=True,
        )
        observations = [
            ({}, None),
            ({"providerGeneration": 2}, None),
            ({"modelId": "other-model"}, WorkerExecutionError),
            ({"servingVersion": "other-version"}, WorkerExecutionError),
            ({"endpoint": "http://127.0.0.1:8001"}, ProviderServiceUnavailable),
            ({"idle": False}, WorkerContainmentError),
            ({"idle": 1}, ProviderServiceUnavailable),
        ]
        with (
            tempfile.TemporaryDirectory() as directory,
            closing(socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)) as supervisor,
            ThreadPoolExecutor(max_workers=1) as workers,
        ):
            path = Path(directory) / "admission.sock"
            supervisor.bind(str(path))
            path.chmod(0o600)
            supervisor.listen()
            supervisor.settimeout(3)

            def inspect():
                for changes, _ in observations:
                    channel, _ = supervisor.accept()
                    with channel, channel.makefile("rb") as requests:
                        channel.settimeout(3)
                        self.assertEqual(
                            json.loads(requests.readline()),
                            {"schemaVersion": 1, "command": "inspect"},
                        )
                        channel.sendall(
                            json.dumps({**identity, **changes}).encode() + b"\n"
                        )

            server = workers.submit(inspect)

            def no_direct_management_connection(*_args):
                self.fail(
                    "supervised readiness contacted the numeric endpoint directly"
                )

            client = VllmTranscriptionClient(
                endpoint=endpoint,
                api_key="fixture-only",
                timeout_seconds=1,
                admission_socket=path,
                connection_factory=no_direct_management_connection,
            )
            for changes, error in observations:
                with self.subTest(changes=changes):
                    if error is None:
                        client.verify_ready(lock, require_idle=True)
                    else:
                        with self.assertRaises(error):
                            client.verify_ready(lock, require_idle=True)
            server.result(3)

    def exercise_admission(
        self, *, wrong_peer=False, interrupted=False, wrong_generation=False
    ):
        with (
            tempfile.TemporaryDirectory() as directory,
            endpoint() as provider,
            closing(socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)) as supervisor,
            ThreadPoolExecutor(max_workers=2) as workers,
        ):
            path = Path(directory) / "admission.sock"
            supervisor.bind(str(path))
            path.chmod(0o600)
            supervisor.listen()
            supervisor.settimeout(3)
            owner = PrincipalKey("test-tenant", "test-subject")
            lease_key = "af" * 16

            def reply(stream, outcome, **fields):
                frame = dict(
                    schemaVersion=1, providerGeneration=5, outcome=outcome, **fields
                )
                stream.sendall(json.dumps(frame).encode() + b"\n")

            def serve_lease():
                channel, _ = supervisor.accept()
                channel.settimeout(3)
                with channel, channel.makefile("rb") as requests:
                    self.assertEqual(
                        json.loads(requests.readline()),
                        {
                            "schemaVersion": 1,
                            "command": "reserve",
                            "jobId": "job-one",
                            "tenantId": owner.tenant_id,
                            "subjectId": owner.subject_id,
                            "pcmBytes": 320,
                        },
                    )
                    reply(channel, "reserved")
                    self.assertEqual(
                        json.loads(requests.readline())["command"], "activate"
                    )
                    reply(channel, "queued")
                    self.assertEqual(
                        json.loads(requests.readline())["command"], "status"
                    )
                    reply(channel, "admitted", leaseKey=lease_key)
                    data_channel, _ = supervisor.accept()
                    with data_channel, data_channel.makefile("rb") as data_requests:
                        self.assertEqual(
                            json.loads(data_requests.readline()),
                            {
                                "schemaVersion": 1,
                                "command": "connect",
                                "leaseKey": lease_key,
                            },
                        )
                        # Exercise the real descriptor transfer with a split JSON reply.
                        with socket.create_connection(
                            provider.getsockname(), 3
                        ) as stream:
                            data_channel.sendmsg(
                                [b'{"schemaVersion":1,'],
                                [
                                    (
                                        socket.SOL_SOCKET,
                                        socket.SCM_RIGHTS,
                                        array.array("i", [stream.fileno()]),
                                    )
                                ],
                            )
                            generation = 6 if wrong_generation else 5
                            data_channel.sendall(
                                f'"providerGeneration":{generation},"outcome":"connected"}}\n'.encode()
                            )
                    if interrupted:
                        self.assertEqual(requests.readline(), b"")
                    else:
                        self.assertEqual(
                            json.loads(requests.readline())["command"], "release"
                        )
                        reply(channel, "released")

            def serve_recording():
                stream, _ = provider.accept()
                stream.settimeout(3)
                with stream, stream.makefile("rb") as request:
                    first = request.readline()
                    if wrong_peer or wrong_generation:
                        self.assertEqual(first, b"")  # No authorization or PCM.
                        return
                    self.assertEqual(
                        first, b"POST /v1/audio/transcriptions HTTP/1.1\r\n"
                    )
                    headers = {}
                    while (line := request.readline()) != b"\r\n":
                        self.assertTrue(line)
                        name, value = line.decode().split(":", 1)
                        headers[name.lower()] = value.strip()
                    self.assertEqual(headers["authorization"], "Bearer fixture-key")
                    body = request.read(int(headers["content-length"]))
                    self.assertIn(b"synthetic recording bytes", body)
                    self.assertNotIn(lease_key.encode(), body)
                    if interrupted:
                        return
                    response = b'{"text":"fixture answer","usage":{"type":"duration","seconds":1}}'
                    stream.sendall(
                        b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: "
                        + str(len(response)).encode()
                        + b"\r\n\r\n"
                        + response
                    )

            lease_server = workers.submit(serve_lease)
            http_server = workers.submit(serve_recording)
            lease = CohereLease.reserve(path, "job-one", owner, 320)
            try:
                self.assertFalse(lease.admitted(activate=True))
                self.assertTrue(lease.admitted())
                host, port = provider.getsockname()
                with endpoint() as different:
                    if wrong_peer:
                        host, port = different.getsockname()
                    client = VllmTranscriptionClient(
                        endpoint=f"http://{host}:{port}",
                        api_key="fixture-key",
                        timeout_seconds=3,
                        admission_socket=path,
                    )
                    token = current_lease.set(lease)
                    try:

                        def transcribe():
                            return client.transcribe(
                                job_id="job-one",
                                encoded_wav=b"synthetic recording bytes",
                                model="fixture",
                                language="en",
                                cancellation=threading.Event(),
                                shutdown=threading.Event(),
                            )

                        if wrong_peer or wrong_generation:
                            with self.assertRaises(ProviderServiceUnavailable):
                                transcribe()
                        elif interrupted:
                            with self.assertRaises(WorkerExecutionError):
                                transcribe()
                        else:
                            self.assertEqual(transcribe(), "fixture answer")
                    finally:
                        current_lease.reset(token)
                        client.close()
                self.assertEqual(lease.unconfirmed_dispatch.is_set(), interrupted)
                if not interrupted:
                    lease.release()
            finally:
                lease.close()
            lease_server.result(3)
            http_server.result(3)

    def test_verified_descriptor_carries_the_recording(self):
        self.exercise_admission()

    def test_other_endpoint_or_generation_receives_no_recording_or_bearer(self):
        self.exercise_admission(wrong_peer=True)
        self.exercise_admission(wrong_generation=True)

    def test_missing_terminal_response_keeps_the_active_dispatch_unconfirmed(self):
        self.exercise_admission(interrupted=True)

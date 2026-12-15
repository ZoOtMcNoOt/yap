from __future__ import annotations

from dataclasses import replace
import hashlib
import http.client
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import textwrap
import threading
import time
import unittest
from unittest.mock import patch
import wave

from yap_server.pools.batch_contract import (
    ProviderCapacityUnavailable,
    ProviderServiceUnavailable,
    WorkerCancellationAcknowledged,
    WorkerContainmentError,
    WorkerExecutionError,
)
from yap_server.pools.nemotron_engine import NemotronInferenceCancelled
from yap_server.pools.nemotron_nemo_client import NemotronNemoClient
from yap_server.pools.nemotron_nemo_protocol import (
    NEMOTRON_NEMO_MAX_ACTIVE_REQUESTS,
    NemotronNemoServiceRequest,
)
from yap_server.pools.nemotron_nemo_service import (
    NemotronNemoApplication,
    NemotronNemoServiceBusy,
    _MAX_HTTP_REQUEST_WORKERS,
    _NemotronNemoHttpServer,
)
from yap_server.pools.utterance_plan import (
    build_utterance_plan,
    publish_utterance_plan,
)

from .batch_asr_fixtures import test_lock as _test_lock


class _FakeEngine:
    def __init__(
        self,
        lock,
        *,
        block_until_cancelled: bool = False,
        block_until_released: bool = False,
        expected_starts: int = 1,
    ) -> None:
        self.lock = lock
        self.block_until_cancelled = block_until_cancelled
        self.block_until_released = block_until_released
        self.expected_starts = expected_starts
        self.started = threading.Event()
        self.release = threading.Event()
        self.closed = False
        self.requests: list[object] = []
        self.request_thread_ids: set[int] = set()
        self.request_thread_names: set[str] = set()
        self._requests_lock = threading.Lock()

    def serving_identity(self) -> dict[str, object]:
        return {
            "schemaVersion": 1,
            "model": {
                "poolId": self.lock.pool_id,
                "id": self.lock.model_id,
                "revision": self.lock.model_revision,
            },
            "runtime": {
                "device": "cuda",
                "deviceName": "Synthetic GB10",
                "computeCapability": [12, 1],
                "pythonVersion": "3.12.3",
                "torchVersion": self.lock.runtime_torch_version,
                "torchCudaVersion": self.lock.runtime_torch_cuda_version,
                "overlayPackages": dict(self.lock.runtime_overlay_packages),
                "dtype": "bfloat16",
                "servingEngine": "nemo-cache-aware",
                "servingEngineVersion": "3.1.0+test",
                "streamingChunkMs": 1_120,
                "attentionContext": [56, 13],
            },
            "capacity": {"maxActiveRequests": 8},
        }

    def transcribe_recording(self, request, plan, *, cancelled):
        with self._requests_lock:
            self.requests.append((request, plan))
            self.request_thread_ids.add(threading.get_ident())
            self.request_thread_names.add(threading.current_thread().name)
            if len(self.requests) >= self.expected_starts:
                self.started.set()
        if self.block_until_cancelled:
            deadline = time.monotonic() + 2
            while not cancelled() and time.monotonic() < deadline:
                time.sleep(0.005)
            if cancelled():
                raise NemotronInferenceCancelled("cancelled")
            raise AssertionError("test request was not cancelled")
        if self.block_until_released:
            deadline = time.monotonic() + 2
            while (
                not self.release.is_set()
                and not cancelled()
                and time.monotonic() < deadline
            ):
                time.sleep(0.005)
            if cancelled():
                raise NemotronInferenceCancelled("cancelled")
            if not self.release.is_set():
                raise AssertionError("test request was not released")
        return {"schemaVersion": 1, "jobId": request.job_id}

    def close(self) -> None:
        self.closed = True


class NemotronNemoServiceTests(unittest.TestCase):
    def test_partial_pipeline_constructor_failure_fail_stops_before_atexit_join(
        self,
    ) -> None:
        server_root = Path(__file__).resolve().parents[2]
        environment = os.environ.copy()
        environment["PYTHONPATH"] = str(server_root / "src")
        script = textwrap.dedent(
            """
            import os
            from concurrent.futures import ThreadPoolExecutor
            from pathlib import Path
            import threading
            from types import SimpleNamespace
            from unittest.mock import patch

            import yap_server.pools.nemotron_nemo_streaming as streaming
            from yap_server.pools.nemotron_nemo_pipeline import (
                NemotronNemoPartialInitializationError,
            )


            def fail_after_native_allocation(**_kwargs):
                started = threading.Event()
                release = threading.Event()
                executor = ThreadPoolExecutor(max_workers=1)
                executor.submit(lambda: (started.set(), release.wait()))
                if not started.wait(timeout=1):
                    raise RuntimeError("synthetic native owner did not start")
                executor.shutdown(wait=False, cancel_futures=True)
                raise NemotronNemoPartialInitializationError(
                    "private partial native identity"
                )


            root = Path.cwd().resolve()
            os.environ[streaming.NEMOTRON_STREAMING_CONFIG_ENV] = str(
                root / "synthetic-streaming-config.yaml"
            )
            lock = SimpleNamespace(
                pool_id="nemotron-batch",
                engine="nemo",
                supported_languages=("auto",),
                artifacts=(SimpleNamespace(path="synthetic.nemo"),),
                runtime_overlay_packages=(),
                runtime_torch_version="expected-torch",
                runtime_torch_cuda_version="expected-cuda",
            )
            with patch.object(
                streaming,
                "NemotronNemoPipeline",
                side_effect=fail_after_native_allocation,
            ):
                streaming.NemotronNemoStreamingEngine(model_dir=root, lock=lock)
            """
        )

        completed = subprocess.run(
            [sys.executable, "-c", script],
            cwd=server_root,
            env=environment,
            capture_output=True,
            text=True,
            timeout=2,
            check=False,
        )

        self.assertEqual(completed.returncode, 70)
        self.assertIn("fail-stopping the service process", completed.stderr)
        self.assertNotIn("private partial native identity", completed.stderr)

    def test_request_executor_wedge_fail_stops_before_atexit_join(self) -> None:
        server_root = Path(__file__).resolve().parents[2]
        environment = os.environ.copy()
        environment["PYTHONPATH"] = str(server_root / "src")
        script = textwrap.dedent(
            """
            import threading
            from unittest.mock import patch

            from yap_server.pools.batch_contract import WorkerContainmentError
            import yap_server.pools.nemotron_nemo_service as service


            class Application:
                def request_shutdown(self):
                    pass


            server = service._NemotronNemoHttpServer(
                ("127.0.0.1", 0),
                application=Application(),
                api_key="private-test-key",
            )
            started = threading.Event()
            release = threading.Event()
            server._request_executor.submit(lambda: (started.set(), release.wait()))
            if not started.wait(timeout=1):
                raise RuntimeError("synthetic request did not start")

            with patch.object(
                service,
                "_REQUEST_EXECUTOR_SHUTDOWN_TIMEOUT_SECONDS",
                0.05,
                create=True,
            ):
                try:
                    server.server_close()
                except WorkerContainmentError:
                    service._fail_stop_shutdown()
            """
        )

        completed = subprocess.run(
            [sys.executable, "-c", script],
            cwd=server_root,
            env=environment,
            capture_output=True,
            text=True,
            timeout=2,
            check=False,
        )

        self.assertEqual(completed.returncode, 70)
        self.assertIn("fail-stopping the service process", completed.stderr)

    def test_engine_identity_failure_bounds_native_cleanup_before_publication(
        self,
    ) -> None:
        server_root = Path(__file__).resolve().parents[2]
        environment = os.environ.copy()
        environment["PYTHONPATH"] = str(server_root / "src")
        script = textwrap.dedent(
            """
            import os
            from pathlib import Path
            import threading
            from types import SimpleNamespace
            from unittest.mock import patch

            import yap_server.pools.nemotron_nemo_streaming as streaming


            class Pipeline:
                torch_version = "private-native-identity"
                torch_cuda_version = "private-native-cuda"
                prompt_dictionary = {"en": "English"}

                def close(self):
                    threading.Event().wait()


            root = Path.cwd().resolve()
            os.environ[streaming.NEMOTRON_STREAMING_CONFIG_ENV] = str(
                root / "synthetic-streaming-config.yaml"
            )
            lock = SimpleNamespace(
                pool_id="nemotron-batch",
                engine="nemo",
                supported_languages=("auto",),
                artifacts=(SimpleNamespace(path="synthetic.nemo"),),
                runtime_overlay_packages=(),
                runtime_torch_version="expected-torch",
                runtime_torch_cuda_version="expected-cuda",
            )
            with (
                patch.object(
                    streaming,
                    "_NATIVE_RUNTIME_CLEANUP_TIMEOUT_SECONDS",
                    0.05,
                    create=True,
                ),
                patch.object(
                    streaming,
                    "NemotronNemoPipeline",
                    return_value=Pipeline(),
                ),
            ):
                streaming.NemotronNemoStreamingEngine(model_dir=root, lock=lock)
            """
        )

        completed = subprocess.run(
            [sys.executable, "-c", script],
            cwd=server_root,
            env=environment,
            capture_output=True,
            text=True,
            timeout=2,
            check=False,
        )

        self.assertEqual(completed.returncode, 70)
        self.assertIn("fail-stopping the service process", completed.stderr)
        self.assertNotIn("private-native-identity", completed.stderr)

    def test_main_fail_stops_when_native_cleanup_exceeds_its_deadline(self) -> None:
        server_root = Path(__file__).resolve().parents[2]
        environment = os.environ.copy()
        environment["PYTHONPATH"] = str(server_root / "src")
        script = textwrap.dedent(
            """
            import os
            from pathlib import Path
            import tempfile
            import threading
            from types import SimpleNamespace
            from unittest.mock import patch

            import yap_server.pools.nemotron_nemo_service as service


            class Engine:
                def close(self):
                    raise AssertionError("application owns engine cleanup")


            class Application:
                def __init__(self, **_kwargs):
                    self._release = threading.Event()

                def request_shutdown(self):
                    pass

                def close(self):
                    self._release.wait()


            class Server:
                def __init__(self, *_args, **_kwargs):
                    pass

                def serve_forever(self):
                    pass

                def shutdown(self):
                    pass

                def server_close(self):
                    pass


            service._SHUTDOWN_CLEANUP_TIMEOUT_SECONDS = 0.05
            os.environ["YAP_NEMOTRON_NEMO_API_KEY"] = "synthetic-test-key"
            with tempfile.TemporaryDirectory() as temporary:
                root = Path(temporary)
                arguments = SimpleNamespace(
                    lock=str(root / "model-pool.lock.json"),
                    model_dir=str(root),
                    storage_dir=str(root),
                    host="0.0.0.0",
                    port=8000,
                )
                parser = SimpleNamespace(parse_args=lambda _argv: arguments)
                with (
                    patch.object(service, "_parser", return_value=parser),
                    patch.object(service, "validate_private_api_key"),
                    patch.object(service, "load_model_pool_lock", return_value=object()),
                    patch.object(service, "verify_model_artifacts"),
                    patch.object(
                        service,
                        "NemotronNemoStreamingEngine",
                        return_value=Engine(),
                    ),
                    patch.object(service, "NemotronNemoApplication", Application),
                    patch.object(service, "_NemotronNemoHttpServer", Server),
                    patch.object(service.signal, "signal"),
                ):
                    service.main([])
            """
        )

        completed = subprocess.run(
            [sys.executable, "-c", script],
            cwd=server_root,
            env=environment,
            capture_output=True,
            text=True,
            timeout=2,
            check=False,
        )

        self.assertEqual(completed.returncode, 70)
        self.assertIn("fail-stopping the service process", completed.stderr)
        self.assertNotIn("Traceback", completed.stderr)

    def test_server_close_releases_listener_and_reports_wedged_request(
        self,
    ) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary).resolve()
            lock = _test_lock()
            engine = _FakeEngine(lock)
            application = NemotronNemoApplication(
                engine=engine,
                lock=lock,
                storage_root=root,
            )
            server = _NemotronNemoHttpServer(
                ("127.0.0.1", 0),
                application=application,
                api_key="private-test-key",
            )
            address = server.server_address
            started = threading.Event()
            release = threading.Event()

            def wedged_request() -> None:
                started.set()
                release.wait()

            server._request_executor.submit(wedged_request)
            self.assertTrue(started.wait(timeout=2))

            try:
                with (
                    patch(
                        "yap_server.pools.nemotron_nemo_service."
                        "_REQUEST_EXECUTOR_SHUTDOWN_TIMEOUT_SECONDS",
                        0.05,
                    ),
                    self.assertRaises(WorkerContainmentError),
                ):
                    server.server_close()
                with self.assertRaises(OSError):
                    socket.create_connection(address, timeout=0.1)
                self.assertEqual(application.readiness()[0], 503)
            finally:
                release.set()
                server._request_executor.shutdown(wait=True)
                application.close()

    def test_http_workers_are_bounded_but_leave_control_request_capacity(self) -> None:
        self.assertEqual(
            _MAX_HTTP_REQUEST_WORKERS,
            NEMOTRON_NEMO_MAX_ACTIVE_REQUESTS * 2 + 2,
        )
        self.assertGreater(
            _MAX_HTTP_REQUEST_WORKERS,
            NEMOTRON_NEMO_MAX_ACTIVE_REQUESTS,
        )

    def test_authenticated_client_verifies_identity_and_transcribes(self) -> None:
        lock = _native_lock()
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            request = _request(root)
            engine = _FakeEngine(lock)
            application = NemotronNemoApplication(
                engine=engine,  # type: ignore[arg-type]
                lock=lock,
                storage_root=root,
            )
            server, server_thread = _serve(application, api_key="private-test-key")
            client = NemotronNemoClient(
                endpoint=f"http://127.0.0.1:{server.server_port}",
                api_key="private-test-key",
                timeout_seconds=2,
            )
            try:
                self.assertEqual(
                    client.readiness_capacity(lock),
                    {"activeRequests": 0, "maxActiveRequests": 8},
                )
                result = client.transcribe(
                    request,
                    cancellation=threading.Event(),
                    shutdown=threading.Event(),
                )
                self.assertEqual(result, {"schemaVersion": 1, "jobId": "job-1"})
                application.request_shutdown()
                with self.assertRaises(ProviderServiceUnavailable):
                    client.transcribe(
                        request,
                        cancellation=threading.Event(),
                        shutdown=threading.Event(),
                    )
                self.assertEqual(len(engine.requests), 1)
            finally:
                client.close()
                _stop(server, server_thread, application)

    def test_readiness_preserves_a_transient_service_unavailable_status(self) -> None:
        lock = _native_lock()
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            application = NemotronNemoApplication(
                engine=_FakeEngine(lock),  # type: ignore[arg-type]
                lock=lock,
                storage_root=root,
            )
            server, server_thread = _serve(application, api_key="private-test-key")
            client = NemotronNemoClient(
                endpoint=f"http://127.0.0.1:{server.server_port}",
                api_key="private-test-key",
                timeout_seconds=2,
            )
            try:
                application.request_shutdown()
                with self.assertRaisesRegex(
                    ProviderServiceUnavailable,
                    "not ready",
                ):
                    client.verify_ready(lock)
            finally:
                client.close()
                _stop(server, server_thread, application)

    def test_startup_reconciliation_waits_for_the_prior_request_to_finish(self) -> None:
        lock = _native_lock()
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            request = _request(root)
            engine = _FakeEngine(lock, block_until_released=True)
            application = NemotronNemoApplication(
                engine=engine,  # type: ignore[arg-type]
                lock=lock,
                storage_root=root,
            )
            server, server_thread = _serve(application, api_key="private-test-key")
            client = NemotronNemoClient(
                endpoint=f"http://127.0.0.1:{server.server_port}",
                api_key="private-test-key",
                timeout_seconds=2,
            )
            prior_request = threading.Thread(
                target=application.transcribe,
                args=(request,),
                daemon=True,
            )
            try:
                prior_request.start()
                self.assertTrue(engine.started.wait(timeout=1))

                with self.assertRaisesRegex(
                    WorkerContainmentError,
                    "still owns active requests",
                ):
                    client.verify_startup_idle(lock)
                self.assertTrue(prior_request.is_alive())

                engine.release.set()
                prior_request.join(timeout=2)
                self.assertFalse(prior_request.is_alive())
                client.verify_startup_idle(lock)
            finally:
                engine.release.set()
                prior_request.join(timeout=2)
                client.close()
                _stop(server, server_thread, application)

    def test_readiness_retries_transport_failure_but_not_client_defects(self) -> None:
        lock = _native_lock()

        def unavailable(_host: str, _port: int, _timeout: float):
            raise ConnectionRefusedError("not listening")

        unavailable_client = NemotronNemoClient(
            endpoint="http://127.0.0.1:18001",
            api_key="private-test-key",
            timeout_seconds=2,
            connection_factory=unavailable,
        )
        with self.assertRaises(ProviderServiceUnavailable):
            unavailable_client.verify_ready(lock)

        def broken(_host: str, _port: int, _timeout: float):
            raise RuntimeError("broken factory")

        broken_client = NemotronNemoClient(
            endpoint="http://127.0.0.1:18001",
            api_key="private-test-key",
            timeout_seconds=2,
            connection_factory=broken,
        )
        with self.assertRaisesRegex(WorkerExecutionError, "request failed") as caught:
            broken_client.verify_ready(lock)

        self.assertNotIsInstance(caught.exception, ProviderServiceUnavailable)

    def test_http_requests_reuse_bounded_worker_threads(self) -> None:
        lock = _native_lock()
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            request = _request(root)
            engine = _FakeEngine(lock)
            application = NemotronNemoApplication(
                engine=engine,  # type: ignore[arg-type]
                lock=lock,
                storage_root=root,
            )
            server, server_thread = _serve(application, api_key="private-test-key")
            client = NemotronNemoClient(
                endpoint=f"http://127.0.0.1:{server.server_port}",
                api_key="private-test-key",
                timeout_seconds=2,
            )
            try:
                request_count = _MAX_HTTP_REQUEST_WORKERS * 3
                for _index in range(request_count):
                    self.assertEqual(
                        client.transcribe(
                            request,
                            cancellation=threading.Event(),
                            shutdown=threading.Event(),
                        ),
                        {"schemaVersion": 1, "jobId": "job-1"},
                    )
                self.assertEqual(len(engine.requests), request_count)
                # A response can reach the client before its worker finishes
                # socket cleanup. Reuse is bounded by the pool, not one thread.
                self.assertGreaterEqual(len(engine.request_thread_ids), 1)
                self.assertLessEqual(
                    len(engine.request_thread_ids), _MAX_HTTP_REQUEST_WORKERS
                )
                self.assertTrue(
                    all(
                        name.startswith("yap-nemotron-http-request")
                        for name in engine.request_thread_names
                    )
                )
            finally:
                client.close()
                _stop(server, server_thread, application)

    def test_separate_cancel_request_stops_only_the_target(self) -> None:
        lock = _native_lock()
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            request = _request(root)
            engine = _FakeEngine(lock, block_until_cancelled=True)
            application = NemotronNemoApplication(
                engine=engine,  # type: ignore[arg-type]
                lock=lock,
                storage_root=root,
            )
            server, server_thread = _serve(application, api_key="private-test-key")
            client = NemotronNemoClient(
                endpoint=f"http://127.0.0.1:{server.server_port}",
                api_key="private-test-key",
                timeout_seconds=2,
            )
            cancellation = threading.Event()
            outcome: list[BaseException] = []

            def run() -> None:
                try:
                    client.transcribe(
                        request,
                        cancellation=cancellation,
                        shutdown=threading.Event(),
                    )
                except BaseException as error:
                    outcome.append(error)

            request_thread = threading.Thread(target=run)
            try:
                request_thread.start()
                self.assertTrue(
                    client.wait_until_dispatched("job-1", timeout_seconds=1)
                )
                self.assertTrue(engine.started.wait(timeout=1))
                cancellation.set()
                request_thread.join(timeout=2)

                self.assertFalse(request_thread.is_alive())
                self.assertEqual(len(outcome), 1)
                self.assertIsInstance(
                    outcome[0],
                    WorkerCancellationAcknowledged,
                )
            finally:
                client.close()
                _stop(server, server_thread, application)

    def test_dispatch_wait_times_out_for_an_unknown_request(self) -> None:
        client = NemotronNemoClient(
            endpoint="http://127.0.0.1:8000",
            api_key="private-test-key",
            timeout_seconds=2,
        )

        self.assertFalse(client.wait_until_dispatched("missing", timeout_seconds=0.02))

    def test_cancel_before_connection_creation_does_not_dispatch(self) -> None:
        lock = _native_lock()
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            request = _request(root)
            engine = _FakeEngine(lock)
            application = NemotronNemoApplication(
                engine=engine,  # type: ignore[arg-type]
                lock=lock,
                storage_root=root,
            )
            server, server_thread = _serve(application, api_key="private-test-key")
            factory_entered = threading.Event()
            release_factory = threading.Event()

            def delayed_connection(host: str, port: int, timeout: float):
                factory_entered.set()
                if not release_factory.wait(timeout=1):
                    raise AssertionError("test connection factory was not released")
                return http.client.HTTPConnection(host, port, timeout=timeout)

            client = NemotronNemoClient(
                endpoint=f"http://127.0.0.1:{server.server_port}",
                api_key="private-test-key",
                timeout_seconds=2,
                connection_factory=delayed_connection,
            )
            cancellation = threading.Event()
            outcome: list[BaseException] = []

            def run() -> None:
                try:
                    client.transcribe(
                        request,
                        cancellation=cancellation,
                        shutdown=threading.Event(),
                    )
                except BaseException as error:
                    outcome.append(error)

            request_thread = threading.Thread(target=run)
            try:
                request_thread.start()
                self.assertTrue(factory_entered.wait(timeout=1))
                cancellation.set()
                release_factory.set()
                request_thread.join(timeout=2)

                self.assertFalse(request_thread.is_alive())
                self.assertEqual(len(outcome), 1)
                self.assertIsInstance(
                    outcome[0],
                    WorkerCancellationAcknowledged,
                )
                self.assertFalse(engine.started.is_set())
                self.assertEqual(engine.requests, [])
            finally:
                release_factory.set()
                client.close()
                _stop(server, server_thread, application)

    def test_shutdown_reports_containment_when_connection_creation_never_finishes(
        self,
    ) -> None:
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        request = _request(Path(temporary.name).resolve())
        factory_entered = threading.Event()
        release_factory = threading.Event()

        def blocked_connection(_host: str, _port: int, _timeout: float):
            factory_entered.set()
            release_factory.wait()
            raise OSError("synthetic connection creation stopped")

        client = NemotronNemoClient(
            endpoint="http://127.0.0.1:8000",
            api_key="private-test-key",
            timeout_seconds=2,
            connection_factory=blocked_connection,
        )
        outcome: list[BaseException] = []

        def run() -> None:
            try:
                client.transcribe(
                    request,
                    cancellation=threading.Event(),
                    shutdown=threading.Event(),
                )
            except BaseException as error:
                outcome.append(error)

        request_thread = threading.Thread(target=run)
        request_thread.start()
        try:
            self.assertTrue(factory_entered.wait(timeout=1))
            with (
                patch(
                    "yap_server.pools.nemotron_nemo_client._CANCELLATION_ACK_SECONDS",
                    0.05,
                ),
                self.assertRaisesRegex(
                    WorkerContainmentError,
                    "shutdown acknowledgement timed out",
                ),
            ):
                client.close()
        finally:
            release_factory.set()
            request_thread.join(timeout=2)

        self.assertFalse(request_thread.is_alive())
        self.assertEqual(len(outcome), 1)
        self.assertIsInstance(outcome[0], WorkerExecutionError)

    def test_wrong_api_key_cannot_probe_runtime_identity(self) -> None:
        lock = _native_lock()
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            application = NemotronNemoApplication(
                engine=_FakeEngine(lock),  # type: ignore[arg-type]
                lock=lock,
                storage_root=root,
            )
            server, server_thread = _serve(application, api_key="correct-key")
            client = NemotronNemoClient(
                endpoint=f"http://127.0.0.1:{server.server_port}",
                api_key="wrong-key",
                timeout_seconds=1,
            )
            try:
                with self.assertRaises(WorkerExecutionError) as caught:
                    client.verify_ready(lock)
                self.assertNotIsInstance(
                    caught.exception,
                    ProviderServiceUnavailable,
                )
            finally:
                client.close()
                _stop(server, server_thread, application)

    def test_eight_active_jobs_keep_identity_and_bound_admission(self) -> None:
        lock = _native_lock()
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            base_request = _request(root)
            engine = _FakeEngine(
                lock,
                block_until_released=True,
                expected_starts=8,
            )
            application = NemotronNemoApplication(
                engine=engine,  # type: ignore[arg-type]
                lock=lock,
                storage_root=root,
            )
            server, server_thread = _serve(application, api_key="private-test-key")
            client = NemotronNemoClient(
                endpoint=f"http://127.0.0.1:{server.server_port}",
                api_key="private-test-key",
                timeout_seconds=2,
            )
            outcomes: dict[str, object] = {}

            def run(job_id: str) -> None:
                try:
                    outcomes[job_id] = application.transcribe(
                        replace(base_request, job_id=job_id)
                    )
                except BaseException as error:
                    outcomes[job_id] = error

            job_ids = tuple(f"capacity-{index}" for index in range(8))
            threads = [
                threading.Thread(target=run, args=(job_id,)) for job_id in job_ids
            ]
            try:
                for thread in threads:
                    thread.start()
                self.assertTrue(engine.started.wait(timeout=1))
                self.assertEqual(
                    client.readiness_capacity(lock),
                    {"activeRequests": 8, "maxActiveRequests": 8},
                )
                with self.assertRaisesRegex(
                    NemotronNemoServiceBusy,
                    "admission is full",
                ):
                    application.transcribe(
                        replace(base_request, job_id="capacity-overflow")
                    )
                with self.assertRaisesRegex(
                    ProviderCapacityUnavailable,
                    "admission is full",
                ):
                    client.transcribe(
                        replace(base_request, job_id="capacity-overflow-http"),
                        cancellation=threading.Event(),
                        shutdown=threading.Event(),
                    )
                engine.release.set()
                for thread in threads:
                    thread.join(timeout=2)

                self.assertTrue(all(not thread.is_alive() for thread in threads))
                self.assertEqual(set(outcomes), set(job_ids))
                for job_id in job_ids:
                    self.assertEqual(
                        outcomes[job_id],
                        {"schemaVersion": 1, "jobId": job_id},
                    )
            finally:
                engine.release.set()
                client.close()
                _stop(server, server_thread, application)

    def test_request_path_must_remain_in_private_storage(self) -> None:
        lock = _native_lock()
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            request = _request(root)
            escaped = replace(request, input_path=str(Path(__file__).resolve()))
            application = NemotronNemoApplication(
                engine=_FakeEngine(lock),  # type: ignore[arg-type]
                lock=lock,
                storage_root=root,
            )

            with self.assertRaisesRegex(ValueError, "escapes private storage"):
                application.transcribe(escaped)
            application.close()


def _native_lock():
    return replace(
        _test_lock(),
        pool_id="nemotron-batch",
        engine="nemo",
        model_id="nvidia/nemotron-3.5-asr-streaming-0.6b",
        supported_languages=("auto", "en-US"),
        runtime_overlay_packages=(
            ("nemo_toolkit", "3.1.0+test"),
            ("transformers", "5.14.1"),
        ),
    )


def _request(root: Path) -> NemotronNemoServiceRequest:
    audio_path = root / "input.wav"
    with wave.open(str(audio_path), "wb") as output:
        output.setnchannels(1)
        output.setsampwidth(2)
        output.setframerate(16_000)
        output.writeframes(b"\0\0" * 1_600)
    audio_sha256 = hashlib.sha256(audio_path.read_bytes()).hexdigest()
    plan = build_utterance_plan(
        input_wav_sha256=audio_sha256,
        input_sample_count=1_600,
        source_sample_count=1_600,
        vad_status="error",
        vad_evidence_sha256="a" * 64,
        vad_intervals=(),
    )
    plan_path = root / "utterance-plan.json"
    plan_sha256 = publish_utterance_plan(plan_path, plan)
    return NemotronNemoServiceRequest(
        job_id="job-1",
        input_path=str(audio_path),
        input_sha256=audio_sha256,
        utterance_plan_path=str(plan_path),
        utterance_plan_sha256=plan_sha256,
        language="en-US",
        punctuation=True,
    )


def _serve(application, *, api_key: str):
    server = _NemotronNemoHttpServer(
        ("127.0.0.1", 0),
        application=application,
        api_key=api_key,
    )
    thread = threading.Thread(target=server.serve_forever)
    thread.start()
    return server, thread


def _stop(server, thread: threading.Thread, application) -> None:
    application.request_shutdown()
    server.shutdown()
    thread.join(timeout=2)
    server.server_close()
    application.close()


if __name__ == "__main__":
    unittest.main()

#!/usr/bin/env python3
"""Run the normal supervisor CLI against a disposable authenticated loopback provider."""

from contextlib import closing
import hashlib
import http.client
import runpy
from http.server import BaseHTTPRequestHandler, HTTPServer, ThreadingHTTPServer
import json
import os
from pathlib import Path
import socket
import signal
import subprocess
import sys
import tempfile
import time
from threading import Thread


def wait(predicate):
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        if predicate():
            return
        time.sleep(0.02)
    raise AssertionError("timed out waiting for the batch fixture")


def serve(lock_path, digest, expected_model, expected_version):
    raw = Path(lock_path).read_bytes()
    assert hashlib.sha256(raw).hexdigest() == digest
    lock = json.loads(raw)
    root = Path(os.environ["FIXTURE_DIR"])
    (root / "pid").write_text(str(os.getpid()), encoding="ascii")

    supervised = "YAP_COHERE_BATCH_ADMISSION_SOCKET" in os.environ

    class Peer(BaseHTTPRequestHandler):
        def do_POST(self):
            assert supervised and self.server is public
            assert self.path == "/v1/audio/transcriptions"
            assert (
                self.headers["Authorization"]
                == "Bearer " + os.environ["YAP_COHERE_VLLM_API_KEY"]
            )
            from cohere_recording_queue import transcribe

            transcribe(self, root, wait)

        def do_GET(self):
            private = self.server is internal
            expected_key = (
                "Bearer " + os.environ["YAP_COHERE_VLLM_API_KEY"]
                if private and self.path == "/v1/models"
                else None
            )
            assert self.headers.get("Authorization") == expected_key
            assert private or self.path == "/health"
            with (root / "requests").open("a", encoding="ascii") as log:
                print("container" if private else "host", self.path, file=log)
            if self.path == "/metrics":
                assert private and supervised
                active = sum(1 for _ in root.glob("active-*"))
                self.send_response(200)
                self.send_header("Content-Type", "text/plain")
                self.end_headers()
                self.wfile.write(
                    f"vllm:num_requests_running {active}\nvllm:num_requests_waiting 0\n".encode()
                )
                return
            settings = json.loads((root / "model.json").read_bytes())
            response = {
                "/health": {},
                "/version": {"version": settings["version"]},
                "/v1/models": {
                    "object": "list",
                    "data": [{"object": "model", "id": settings["model"]}],
                },
            }[self.path]
            self.send_response(200)
            self.end_headers()
            self.wfile.write(json.dumps(response).encode("ascii"))

        def log_message(self, *_args):
            pass

    assert lock["pool"]["id"] == "cohere-batch"
    with (
        (ThreadingHTTPServer if supervised else HTTPServer)(
            ("127.0.0.1", int(os.environ["YAP_COHERE_VLLM_PORT"])), Peer
        ) as public,
        HTTPServer(("127.0.0.1", 0), Peer) as internal,
    ):
        for endpoint in (public, internal):
            Thread(target=endpoint.serve_forever, daemon=True).start()
        wait(lambda: (root / "announce").is_file())
        if supervised:
            os.write(1, f"P{os.getpid()}\n".encode())
        # Simulate the container namespace on a distinct ephemeral socket; run the stock checker.
        connect = http.client.HTTPConnection

        def private_connection(host, port, timeout):
            assert (host, port) == ("127.0.0.1", 8000)
            return connect("127.0.0.1", internal.server_port, timeout=timeout)

        http.client.HTTPConnection = private_connection
        os.environ["VLLM_API_KEY"] = os.environ["YAP_COHERE_VLLM_API_KEY"]
        probe = (
            Path(__file__).resolve().parents[4]
            / "infra/yap-server-node/probe-cohere-vllm.py"
        )
        runpy.run_path(str(probe))["main"](expected_model, expected_version)


def qualify(binary, serving_lock, *, recordings=False):
    source = Path(serving_lock).read_bytes()
    locked = json.loads(source)
    with tempfile.TemporaryDirectory() as temp:
        root = Path(temp).resolve()
        lock_path = root / "lock.json"
        state_path = root / "state.json"

        def state():
            return json.loads(state_path.read_bytes())

        with closing(socket.socket()) as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        env = dict(os.environ, FIXTURE_DIR=str(root), YAP_COHERE_VLLM_PORT=str(port))
        env.pop("YAP_COHERE_VLLM_API_KEY", None)
        env.pop("YAP_COHERE_BATCH_ADMISSION_SOCKET", None)
        command = [
            binary,
            "--service",
            "cohere-batch",
            "--candidate-lock",
            str(lock_path),
            "--state-path",
            str(state_path),
            "--launcher",
            str(Path(__file__).resolve()),
            "--",
        ]
        for data, key in (
            (None, "fixture"),
            (source + b" ", "fixture"),
            (source, None),
            (source, "bad\r\nkey"),
        ):
            if data is not None:
                lock_path.write_bytes(data)
            result = subprocess.run(
                command,
                env=env if key is None else dict(env, YAP_COHERE_VLLM_API_KEY=key),
                capture_output=True,
                timeout=10,
            )
            assert (
                result.returncode != 0
                and not (root / "pid").exists()
                and not state_path.exists()
            )

        key = "private-fixture-readiness-key"
        env["YAP_COHERE_VLLM_API_KEY"] = key
        if recordings:
            env["YAP_COHERE_BATCH_ADMISSION_SOCKET"] = str(root / "recordings.sock")
        model_path = root / "model.json"

        def stage(model, version):
            interim = root / "staging.json"
            interim.write_text(json.dumps({"model": model, "version": version}))
            interim.replace(model_path)

        expected_model = locked["pool"]["model"]["id"]
        expected_version = locked["runtime"]["reportedServingVersion"]
        stage(expected_model, "incorrect-runtime")
        requests = root / "requests"
        with subprocess.Popen(
            command, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE
        ) as process:
            try:
                wait(lambda: (root / "pid").exists())
                time.sleep(0.3)
                assert state()["state"] == "starting" and not requests.exists()
                (root / "announce").touch()
                wait(lambda: requests.exists() and "/version" in requests.read_text())
                assert (
                    state()["state"] == "starting"
                    and "/v1/models" not in requests.read_text()
                )
                stage("incorrect-model", expected_version)
                wait(lambda: "/v1/models" in requests.read_text())
                assert state()["state"] == "starting"
                stage(expected_model, expected_version)
                wait(lambda: state()["state"] == "ready")
                first = state()
                assert first["service"] == "cohere-batch" and first["startCount"] == 1
                assert (
                    first["candidateLockSha256"]
                    == first["profileSha256"]
                    == hashlib.sha256(source).hexdigest()
                )
                if recordings:
                    from cohere_recording_queue import exercise

                    exercise(root, port, key, lock_path, wait)
                first_pid = int((root / "pid").read_text())
                stage("lost-model", expected_version)
                wait(lambda: state()["state"] == "restart-backoff")
                stage(expected_model, expected_version)
                wait(
                    lambda: (
                        state()["state"] == "ready"
                        and state()["processGeneration"] == 2
                    )
                )
                second_pid = int((root / "pid").read_text())
                assert (
                    second_pid != first_pid and not Path(f"/proc/{first_pid}").exists()
                )
                process.terminate()
                output, errors = process.communicate(timeout=12)
                assert process.returncode == 0, errors
                assert state()["state"] == "stopped" and state()["restartCount"] == 1
                assert key.encode() not in output + errors + state_path.read_bytes()
                assert not Path(f"/proc/{second_pid}").exists()
                expected_routes = {
                    "host /health",
                    "container /version",
                    "container /v1/models",
                }
                if recordings:
                    expected_routes.add("container /metrics")
                assert set(requests.read_text().splitlines()) == expected_routes
                with closing(socket.socket()) as sock:
                    assert sock.connect_ex(("127.0.0.1", port)) != 0
            finally:
                if process.poll() is None:
                    process.terminate()
                    process.wait(timeout=15)


if __name__ == "__main__":
    if (
        sys.argv[1] == "--verified-serving-lock"
        and "YAP_COHERE_BATCH_ADMISSION_SOCKET" in os.environ
    ):
        # Production starts a distinct forwarding session and announces its PID.
        # In this fixture that owned process serves the deterministic POST itself.
        with subprocess.Popen(
            [sys.executable, __file__, "--owned-peer", *sys.argv[2:]],
            start_new_session=True,
        ) as peer:
            signal.signal(signal.SIGTERM, lambda *_: peer.terminate())
            try:
                sys.exit(peer.wait())
            finally:
                if peer.poll() is None:
                    peer.kill()
    elif sys.argv[1] in ("--verified-serving-lock", "--owned-peer"):
        serve(*sys.argv[2:])
    elif sys.argv[1] == "--recording-owners":
        qualify(*sys.argv[2:], recordings=True)
    else:
        qualify(*sys.argv[1:])

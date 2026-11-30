#!/usr/bin/env python3
"""Drive the demo end to end: two identities, real audio, ownership enforced.

Requires the demo identity provider (`run-demo-identity-provider.py serve`) and
the demo server (`run-demo-server.py`) to be up. Exits nonzero if any assertion
fails, so this is a check, not a tour.

What it proves over plain HTTP against the shipping request path:

  1. alice authenticates through OIDC discovery + JWKS and submits a real
     recording — the LibriSpeech fixture WAV, byte-for-byte, chunk-hashed.
  2. bob authenticates the same way and CANNOT see, poll, or delete alice's
     job: the server answers as if it does not exist.
  3. An unauthenticated caller gets 401 for the same URL.
  4. alice still sees her own job afterwards — the refusals above were not
     the job quietly vanishing.
  5. The live WebSocket transport admits alice's token during the upgrade
     handshake and refuses the same handshake without one.

Transcription itself is reported as whatever the server says; against
run-demo-server.py that is ASR_WORKER_FAILED because the demo has no ASR runtime.
"""

from __future__ import annotations

import json
import subprocess
import sys
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path

from demo_recording import prepare_recording

DEMO_DIR = Path(__file__).resolve().parent
BASE_URL = "http://127.0.0.1:18765"

_FAILURES: list[str] = []


def _check(label: str, ok: bool, detail: str = "") -> None:
    mark = "PASS" if ok else "FAIL"
    print(f"  [{mark}] {label}" + (f" — {detail}" if detail else ""))
    if not ok:
        _FAILURES.append(label)


def _token(identity: str) -> str:
    output = subprocess.run(
        [sys.executable, str(DEMO_DIR / "run-demo-identity-provider.py"), "token", "--identity", identity],
        check=True,
        capture_output=True,
        text=True,
    ).stdout.strip().splitlines()
    return output[-1]


def _request(
    method: str,
    path: str,
    token: str | None,
    body: bytes | None = None,
    content_type: str = "application/json",
    idempotency_key: str | None = None,
    extra_headers: dict[str, str] | None = None,
) -> tuple[int, dict]:
    request = urllib.request.Request(BASE_URL + path, data=body, method=method)
    if token is not None:
        request.add_header("Authorization", f"Bearer {token}")
    if body is not None:
        request.add_header("Content-Type", content_type)
    if idempotency_key is not None:
        request.add_header("Idempotency-Key", idempotency_key)
    for name, value in (extra_headers or {}).items():
        request.add_header(name, value)
    try:
        with urllib.request.urlopen(request, timeout=15) as response:
            payload = response.read()
            return response.status, json.loads(payload) if payload else {}
    except urllib.error.HTTPError as error:
        payload = error.read()
        try:
            return error.code, json.loads(payload) if payload else {}
        except json.JSONDecodeError:
            return error.code, {}


def main() -> None:
    session = f"s-demo-{uuid.uuid4().hex[:12]}"
    request_body, pcm = prepare_recording(session)
    (chunk,) = request_body["chunks"]
    print(f"audio: {request_body['displayName']} — {len(pcm)} PCM bytes, {chunk['sampleRateHz']} Hz")

    alice = _token("alice")
    bob = _token("bob")

    print("\nalice submits the recording:")
    status, created = _request(
        "POST",
        "/v1/jobs",
        alice,
        json.dumps(request_body).encode(),
        idempotency_key=f"{session}-create",
    )
    job_id = created.get("jobId")
    if status != 202 or not job_id:
        raise SystemExit(f"Demo job creation failed (HTTP {status}): {created}")
    print(f"  job accepted: {job_id}")

    replay = chunk["replayKey"]
    track = replay["trackId"]
    start = replay["sequenceStart"]
    end = replay["sequenceEnd"]
    status, _ = _request(
        "PUT",
        f"/v1/jobs/{job_id}/chunks/{track}/{start}-{end}",
        alice,
        pcm,
        content_type="application/octet-stream",
        idempotency_key=f"{replay['schemaVersion']}/{session}/{track}/{start}/{end}",
        extra_headers={
            "X-Yap-Content-SHA256": chunk["contentIdentity"]["sha256"],
            "X-Yap-Audio-Codec": chunk["audioCodec"],
            "X-Yap-Sample-Rate-Hz": str(chunk["sampleRateHz"]),
            "X-Yap-Channels": str(chunk["channels"]),
        },
    )
    _check("audio uploaded byte-for-byte (hash-checked by the server)", status == 201, f"status {status}")

    status, committed = _request(
        "POST",
        f"/v1/jobs/{job_id}/commit",
        alice,
        json.dumps(
            {"captureManifest": request_body["captureManifest"], "chunkCount": len(request_body["chunks"])}
        ).encode(),
        idempotency_key=f"{session}-commit",
    )
    _check("commit accepted", status == 202, f"status {status} {committed}")

    deadline = time.monotonic() + 30
    outcome: dict = {}
    while time.monotonic() < deadline:
        status, outcome = _request("GET", f"/v1/jobs/{job_id}", alice)
        if status == 200 and outcome.get("status") in {"complete", "partial", "failed", "cancelled"}:
            break
        time.sleep(0.5)
    job_status = outcome.get("status")
    error_code = (outcome.get("error") or {}).get("code")
    print(f"  server outcome for the job: {job_status!r}")

    status, result = _request("GET", f"/v1/jobs/{job_id}/result", alice)
    transcript = result.get("transcript") if status == 200 else None
    if job_status == "failed":
        _check("demo worker reports its missing ASR runtime", error_code == "ASR_WORKER_FAILED", str(error_code))
        _check("failed job has no transcript", status == 409, f"status {status}")
    else:
        _check("transcription finished", job_status in {"complete", "partial"} and bool(transcript), f"status {status}")
        if transcript:
            print(f"  transcript: {json.dumps(transcript)[:200]}")

    print("\nbob must not see alice's job:")
    status, _ = _request("GET", f"/v1/jobs/{job_id}", bob)
    _check("GET refused", status == 404, f"status {status}")
    status, _ = _request("GET", f"/v1/jobs/{job_id}/result", bob)
    _check("result refused", status == 404, f"status {status}")
    status, _ = _request("DELETE", f"/v1/jobs/{job_id}", bob)
    _check("DELETE refused", status == 404, f"status {status}")

    print("\nno token, same URL:")
    status, _ = _request("GET", f"/v1/jobs/{job_id}", None)
    _check("anonymous refused", status == 401, f"status {status}")

    print("\nalice still owns her job:")
    status, mine = _request("GET", f"/v1/jobs/{job_id}", alice)
    _check(
        "alice sees it after bob's refusals",
        status == 200 and mine.get("jobId") == job_id,
        f"status {status}",
    )

    print("\nlive transport (ws://127.0.0.1:18766/v1/live):")
    _check_live_handshakes(alice)

    if _FAILURES:
        print(f"\n{len(_FAILURES)} FAILED: {', '.join(_FAILURES)}")
        raise SystemExit(1)
    print("\nAll ownership and authentication assertions held.")


def _live_handshake_status(token: str | None) -> int | str:
    """Speak just enough RFC 6455 to learn how the upgrade was answered.

    stdlib-only on purpose — the loop driver must not need the server venv.
    101 means admitted; anything else is the handshake refusal status.
    """
    import base64
    import os
    import socket

    key = base64.b64encode(os.urandom(16)).decode()
    lines = [
        "GET /v1/live HTTP/1.1",
        "Host: 127.0.0.1:18766",
        "Upgrade: websocket",
        "Connection: Upgrade",
        f"Sec-WebSocket-Key: {key}",
        "Sec-WebSocket-Version: 13",
        "Sec-WebSocket-Protocol: yap.live.v1",
    ]
    if token is not None:
        lines.append(f"Authorization: Bearer {token}")
    request = ("\r\n".join(lines) + "\r\n\r\n").encode()
    try:
        with socket.create_connection(("127.0.0.1", 18766), timeout=10) as connection:
            connection.sendall(request)
            connection.settimeout(10)
            response = connection.recv(4096)
    except OSError as error:
        return f"transport error: {error}"
    try:
        return int(response.split(b" ", 2)[1])
    except (IndexError, ValueError):
        return f"unparseable response: {response[:60]!r}"


def _check_live_handshakes(alice_token: str) -> None:
    admitted = _live_handshake_status(alice_token)
    _check("alice's token is admitted at the upgrade", admitted == 101, str(admitted))
    refused = _live_handshake_status(None)
    _check("the same handshake without a token is refused", refused == 401, str(refused))


if __name__ == "__main__":
    main()

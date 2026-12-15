"""Answer readiness requests inside the admitted vLLM container's network namespace."""

import http.client
import json
import math
import os
import re
import signal
import sys


def get(resource, headers):
    connection = http.client.HTTPConnection("127.0.0.1", 8000, timeout=0.5)
    try:
        connection.request("GET", resource, headers=headers)
        response = connection.getresponse()
        body = response.read(65537)
        if response.status != 200 or len(body) > 65536:
            return None
        return json.loads(body)
    finally:
        connection.close()


def ready(model, version, key):
    if get("/version", {}) != {"version": version}:
        return False
    models = get("/v1/models", {"Authorization": "Bearer " + key})
    entries = models.get("data") if isinstance(models, dict) else None
    return (
        isinstance(entries, list)
        and len(entries) == 1
        and isinstance(entries[0], dict)
        and models.get("object") == "list"
        and entries[0].get("object") == "model"
        and entries[0].get("id") == model
    )


def idle():
    connection = http.client.HTTPConnection("127.0.0.1", 8000, timeout=0.5)
    try:
        connection.request("GET", "/metrics", headers={"Accept": "text/plain"})
        response = connection.getresponse()
        limit = 2 * 1024 * 1024
        payload = response.read(limit + 1)
        if response.status != 200 or len(payload) > limit or not response.getheader("Content-Type", "").lower().startswith("text/plain"):
            raise ValueError("invalid request activity metrics")
    finally:
        connection.close()
    counts = {"vllm:num_requests_running": None, "vllm:num_requests_waiting": None}
    for line in payload.decode("utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        name = line.split("{", 1)[0].split(None, 1)[0]
        if name not in counts:
            continue
        fields = re.fullmatch(r"[^ {]+(?:\{[^{}]*\})?\s+([-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?)(?:\s+\d+)?", line)
        if fields is None:
            raise ValueError("malformed request activity metric")
        value = float(fields[1])
        if not math.isfinite(value) or value < 0 or not value.is_integer():
            raise ValueError("invalid request activity metric")
        counts[name] = (counts[name] or 0) + int(value)
    if None in counts.values():
        raise ValueError("missing request activity metric")
    return not any(counts.values())


def main(model, version):
    key = os.environ["VLLM_API_KEY"]
    os.write(1, b"R")
    while (command := os.read(0, 1)) in (b"?", b"I"):
        # A slow or malformed response is bounded independently of the Docker client.
        signal.alarm(2)
        try:
            result = b"0"
            if ready(model, version, key):
                result = b"1" if command == b"?" else (b"i" if idle() else b"b")
        except (OSError, ValueError, http.client.HTTPException):
            result = b"0"
        finally:
            signal.alarm(0)
        os.write(1, result)


if __name__ == "__main__":
    main(*sys.argv[1:])

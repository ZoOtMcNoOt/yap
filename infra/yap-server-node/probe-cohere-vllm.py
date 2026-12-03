"""Answer readiness requests inside the admitted vLLM container's network namespace."""

import http.client
import json
import os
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


def main(model, version):
    key = os.environ["VLLM_API_KEY"]
    os.write(1, b"R")
    while os.read(0, 1) == b"?":
        # A slow or malformed response is bounded independently of the Docker client.
        signal.alarm(2)
        try:
            healthy = ready(model, version, key)
        except (OSError, ValueError, http.client.HTTPException):
            healthy = False
        finally:
            signal.alarm(0)
        os.write(1, b"1" if healthy else b"0")


if __name__ == "__main__":
    main(*sys.argv[1:])

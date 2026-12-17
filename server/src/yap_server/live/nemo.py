"""One private HTTP connection per decoder. Never reconnect a partially sent stream."""

from __future__ import annotations

from collections.abc import Iterator, Mapping
from contextlib import contextmanager
import http.client
import json
import socket
from pathlib import Path

from yap_server.pools.authenticated_loopback_http import (
    decode_bounded_json_response,
    validate_private_api_key,
)
from yap_server.config.runtime_environment import (
    NEMOTRON_NEMO_ENDPOINT_ENV,
    NEMOTRON_NEMO_API_KEY_ENV,
)
from yap_server.pools.model_lock import ModelPoolLock, load_model_pool_lock
from yap_server.pools.numeric_loopback_endpoint import (
    parse_numeric_loopback_http_endpoint,
)
from yap_server.pools.nemotron_nemo_client import matches_nemo_readiness
from yap_server.pools.nemotron_nemo_protocol import (
    LIVE_PATH,
    LIVE_FRAME_PATH,
    LIVE_FINAL_PATH,
    LIVE_MAX_TEXT_BYTES,
)
from yap_server.transcript_text import canonical_transcript


class LiveBusy(RuntimeError):
    pass


class NemoProvider:
    def __init__(self, endpoint: str, key: str, lock: ModelPoolLock):
        self._address = parse_numeric_loopback_http_endpoint(
            endpoint, component="live NeMo"
        )
        validate_private_api_key(key, component="live NeMo")
        self._key = key
        self.lock = lock

    @contextmanager
    def open(self, language: str) -> Iterator[NemoConnection]:
        connection = http.client.HTTPConnection(*self._address, timeout=3)
        connection.auto_open = 0
        try:
            connection.connect()
            stream = NemoConnection(connection, self._key)
            identity = stream.request(
                LIVE_PATH,
                json.dumps({"language": language}).encode(),
                "application/json",
            )
            if connection.sock is None or not matches_nemo_readiness(
                identity, self.lock
            ):
                raise RuntimeError("live provider identity differs")
            yield stream
        finally:
            connection.close()


class NemoConnection:
    def __init__(self, connection: http.client.HTTPConnection, key: str):
        self._connection = connection
        self._key = key

    def interrupt(self) -> None:
        sock = self._connection.sock
        if sock is not None:
            try:
                sock.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass

    def request(self, path: str, data: bytes, content_type: str) -> object:
        self._connection.request(
            "POST",
            path,
            data,
            headers={
                "Authorization": f"Bearer {self._key}",
                "Content-Type": content_type,
            },
        )
        with self._connection.getresponse() as reply:
            if reply.status == 429:
                raise LiveBusy()
            _, payload = decode_bounded_json_response(
                reply, component="live NeMo", maximum_bytes=65536
            )
            return payload

    def step(self, pcm: bytes, final: bool) -> str:
        result = self.request(
            LIVE_FINAL_PATH if final else LIVE_FRAME_PATH,
            pcm,
            "application/octet-stream",
        )
        if (
            not isinstance(result, dict)
            or set(result) != {"text", "final"}
            or result["final"] is not final
        ):
            raise ValueError("invalid live result")
        text = canonical_transcript(result["text"], "live transcript")
        if len(text.encode()) > LIVE_MAX_TEXT_BYTES:
            raise ValueError("oversized live result")
        return text


def build_live_provider(
    source: Mapping[str, str], *, authenticated: bool
) -> NemoProvider | None:
    """Activate only an explicitly selected and verified private streaming endpoint."""
    selected = source.get("YAP_SERVER_LIVE_ASR")
    if selected is None:
        return None
    if not authenticated or selected != "nemotron-nemo":
        raise ValueError("live ASR requires authenticated team mode and nemotron-nemo")
    try:
        lock = load_model_pool_lock(
            Path(__file__).resolve().parents[3] / "nemotron-nemo-serving.lock.json"
        )
        provider = NemoProvider(
            source[NEMOTRON_NEMO_ENDPOINT_ENV], source[NEMOTRON_NEMO_API_KEY_ENV], lock
        )
        # Probe the incremental endpoint itself. A batch-only service can pass GET /ready.
        with provider.open("en-US"):
            return provider
    except Exception:
        raise ValueError(
            "The configured live NeMo service could not be verified."
        ) from None

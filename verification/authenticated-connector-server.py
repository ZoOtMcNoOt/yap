from __future__ import annotations

import asyncio
import os
import subprocess
import sys
import tempfile
import threading
from contextlib import closing, contextmanager
from datetime import UTC, datetime, timedelta
from pathlib import Path

import jwt
from connector_tls import loopback_edge
from cryptography.hazmat.primitives.asymmetric import rsa

REPOSITORY = Path(__file__).resolve().parents[1]
CRATE = REPOSITORY / "desktop" / "src-tauri"
sys.path[:0] = [str(REPOSITORY / "server" / subdir) for subdir in ("src", ".")]

from tests.live.nemo_fixture import KEY, LOCK, resident_service
from yap_server.api.app import create_server
from yap_server.auth import (
    EntraAccessTokenAuthenticator,
    RepositoryBackedRequestAuthenticator,
)
from yap_server.auth.identity_repository import SqliteIdentityRepository
from yap_server.config import ServerAuthenticationSettings, ServerSettings
from yap_server.live import LiveSessionRegistry, PrivateLiveWebSocketServer
from yap_server.live.nemo import NemoProvider

TENANT_ID = "11111111-1111-4111-8111-111111111111"
SUBJECT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
CLIENT_ID = "33333333-3333-4333-8333-333333333333"
AUDIENCE = "44444444-4444-4444-8444-444444444444"
KEY_ID = "authenticated-connector-key"


class _FixedSigningKeys:
    def __init__(self, public_key: object) -> None:
        self._public_key = public_key

    def key_for(self, key_id: str) -> object:
        if key_id != KEY_ID:
            raise KeyError(key_id)
        return self._public_key


def _signed_token(private_key: object) -> str:
    now = datetime.now(UTC)
    return jwt.encode(
        {
            "iss": f"https://login.microsoftonline.com/{TENANT_ID}/v2.0",
            "aud": AUDIENCE,
            "ver": "2.0",
            "exp": now + timedelta(minutes=5),
            "nbf": now - timedelta(minutes=1),
            "iat": now - timedelta(seconds=1),
            "tid": TENANT_ID,
            "oid": SUBJECT_ID,
            "azp": CLIENT_ID,
            "scp": "access_as_user",
        },
        private_key,
        algorithm="RS256",
        headers={"kid": KEY_ID},
    )


CARGO_TEST = [
    "cargo",
    "test",
    "--locked",
    "--lib",
    "python_authenticated_server_accepts_signed_bearer",
]
REQUIRED = (
    "server_connector::client::tests::python_authenticated_server_accepts_signed_bearer_over_http",
    "server_connector::authorization::live_websocket::tests::python_authenticated_server_accepts_signed_bearer_over_live_websocket",
    "server_connector::authorization::live_websocket::tests::tls::python_authenticated_server_accepts_signed_bearer_over_same_origin_tls",
)


def _run_tests(environment: dict[str, str]) -> None:
    result = subprocess.run(
        [
            *CARGO_TEST,
            "--",
            "--ignored",
            "--format",
            "pretty",
            "--color",
            "never",
            "--test-threads=1",
        ],
        cwd=CRATE,
        env={**os.environ, **environment},
        check=True,
        stdout=subprocess.PIPE,
        text=True,
        timeout=180,
    )
    # Cargo succeeds on an empty filter. Require each individual test by name.
    passed = set(result.stdout.splitlines())
    for case in REQUIRED:
        if f"test {case} ... ok" not in passed:
            raise RuntimeError(f"Missing successful connector test {case}")
        print(f"Passed {case}")


@contextmanager
def _serve_http(settings, authenticator):
    with create_server(
        settings, request_authenticator=authenticator, live_streaming=True
    ) as http:
        thread = threading.Thread(target=http.serve_forever, args=(0.01,))
        thread.start()
        try:
            yield http.server_port
        finally:
            http.shutdown()
            thread.join()


@contextmanager
def _listeners(state_root: Path, public_key):
    identity_root = state_root / "identity"
    identity_root.mkdir(mode=0o700)
    settings = ServerSettings(
        host="127.0.0.1",
        port=0,
        authentication=ServerAuthenticationSettings(
            mode="entra",
            tenant_id=TENANT_ID,
            audience=AUDIENCE,
            required_scope="access_as_user",
            allowed_client_ids=(CLIENT_ID,),
            identity_storage_dir=identity_root,
        ),
    )
    with (
        closing(
            SqliteIdentityRepository(identity_root / "identity.sqlite3")
        ) as repository,
        resident_service() as (_, _, endpoint),
    ):
        authenticator = RepositoryBackedRequestAuthenticator(
            EntraAccessTokenAuthenticator(
                settings.authentication, _FixedSigningKeys(public_key)
            ),
            repository,
        )
        provider = NemoProvider(endpoint, KEY, LOCK)
        with (
            PrivateLiveWebSocketServer(
                authenticator, port=0, registry=LiveSessionRegistry(provider=provider)
            ) as live,
            _serve_http(settings, authenticator) as http_port,
        ):
            yield http_port, live.address[1]


async def verify(state_root: Path) -> None:
    private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    with _listeners(state_root, private_key.public_key()) as (http_port, live_port):
        async with loopback_edge(http_port, live_port) as edge:
            await asyncio.to_thread(
                _run_tests,
                {
                    **edge,
                    "YAP_TEST_AUTH_SERVER_URL": f"http://127.0.0.1:{http_port}",
                    "YAP_TEST_AUTH_SERVER_LIVE_ORIGIN": f"http://127.0.0.1:{live_port}",
                    "YAP_TEST_AUTH_SERVER_TOKEN": _signed_token(private_key),
                },
            )


def main() -> None:
    # Compile before issuing the five-minute credential, including on a cold checkout.
    subprocess.run([*CARGO_TEST, "--no-run"], cwd=CRATE, check=True)
    with tempfile.TemporaryDirectory(prefix="yap-authenticated-connector-") as temp:
        # This loop handles sockets only. A reset during a rejected handshake
        # can interrupt Proactor shutdown before it detaches the client.
        asyncio.run(
            verify(Path(temp).resolve()), loop_factory=asyncio.SelectorEventLoop
        )


if __name__ == "__main__":
    main()

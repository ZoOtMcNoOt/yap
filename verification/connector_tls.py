"""Loopback-only TLS fixture for the native connector. Never deploy this relay."""

from __future__ import annotations

import asyncio
import ssl
import tempfile
from collections import Counter
from contextlib import asynccontextmanager, closing
from datetime import UTC, datetime, timedelta
from pathlib import Path

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID


def _test_identity() -> tuple[ssl.SSLContext, str]:
    now = datetime.now(UTC)
    issuer = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "Connector test CA")])
    ca_key = ec.generate_private_key(ec.SECP256R1())
    server_key = ec.generate_private_key(ec.SECP256R1())
    certificate = (
        x509.CertificateBuilder()
        .issuer_name(issuer)
        .not_valid_before(now - timedelta(minutes=1))
        .not_valid_after(now + timedelta(minutes=10))
    )
    root = (
        certificate.subject_name(issuer)
        .serial_number(x509.random_serial_number())
        .public_key(ca_key.public_key())
        .add_extension(x509.BasicConstraints(ca=True, path_length=0), critical=True)
        .sign(ca_key, hashes.SHA256())
    )
    leaf = (
        certificate.subject_name(x509.Name([]))
        .serial_number(x509.random_serial_number())
        .public_key(server_key.public_key())
        .add_extension(
            x509.SubjectAlternativeName([x509.DNSName("connector.test")]), critical=True
        )
        .add_extension(
            x509.ExtendedKeyUsage([ExtendedKeyUsageOID.SERVER_AUTH]), critical=False
        )
        .sign(ca_key, hashes.SHA256())
    )
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.minimum_version = ssl.TLSVersion.TLSv1_2
    context.set_alpn_protocols(["http/1.1"])
    # SSLContext requires a path. Remove the leaf key before opening any socket.
    pem = serialization.Encoding.PEM
    with tempfile.TemporaryDirectory() as temp:
        chain = Path(temp) / "server.pem"
        chain.write_bytes(
            leaf.public_bytes(pem)
            + server_key.private_bytes(
                pem, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()
            )
        )
        context.load_cert_chain(chain)
    return context, root.public_bytes(pem).decode("ascii")


async def _copy(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
    while data := await reader.read(64 * 1024):
        writer.write(data)
        await writer.drain()


async def _forward(reader, writer, request: bytes, port: int) -> None:
    upstream, destination = await asyncio.open_connection("127.0.0.1", port)
    with closing(destination):
        destination.write(request)
        # Either EOF retires the pair, including an idle upgraded socket.
        async with asyncio.TaskGroup() as group:
            outbound = group.create_task(_copy(reader, destination))
            inbound = group.create_task(_copy(upstream, writer))
            _, pending = await asyncio.wait(
                [outbound, inbound], return_when=asyncio.FIRST_COMPLETED
            )
            for task in pending:
                task.cancel()


@asynccontextmanager
async def loopback_edge(http_port: int, live_port: int):
    """Route the fixture's HTTP/1.1 requests, preserving WebSocket framing."""
    context, root = _test_identity()
    routes = {
        b"GET /v1/health HTTP/1.1\r\n": http_port,
        b"GET /v1/asr/capabilities HTTP/1.1\r\n": http_port,
        b"GET /v1/live HTTP/1.1\r\n": live_port,
    }
    requests = Counter()

    async def relay(reader: asyncio.StreamReader, writer: asyncio.StreamWriter):
        with closing(writer):
            try:
                async with asyncio.timeout(20):
                    request = await reader.readline()
                    port = routes.get(request)
                    if port is None:
                        return
                    requests[request] += 1
                    await _forward(reader, writer, request, port)
            except* (ConnectionError, TimeoutError, ssl.SSLError):
                pass

    edge = await asyncio.start_server(
        relay,
        "127.0.0.1",
        0,
        ssl=context,
        ssl_handshake_timeout=5,
        ssl_shutdown_timeout=2,
        limit=8192,
    )
    try:
        yield {
            "YAP_TEST_AUTH_TLS_PORT": str(edge.sockets[0].getsockname()[1]),
            "YAP_TEST_AUTH_TLS_ROOT": root,
        }
    finally:
        edge.close()
        # An abandoned connection must fail the gate before the job deadline.
        await asyncio.wait_for(edge.wait_closed(), timeout=5)
    # Invalid credentials reach both services. Failed certificate checks
    # must stop before any request reaches either upstream.
    if requests != Counter(
        {
            b"GET /v1/health HTTP/1.1\r\n": 1,
            b"GET /v1/asr/capabilities HTTP/1.1\r\n": 2,
            b"GET /v1/live HTTP/1.1\r\n": 2,
        }
    ):
        raise RuntimeError("Unexpected request counts at the TLS fixture")

from __future__ import annotations

from dataclasses import dataclass
from functools import partial
from http import HTTPStatus
import json
import logging
import os
import socket
import threading
import time
from typing import Any, Callable, Mapping, cast
from urllib.parse import urlsplit

from websockets.exceptions import ConnectionClosed
from websockets.http11 import Request, Response
from websockets.protocol import State
from websockets.server import ServerProtocol
from websockets.sync.server import Server, ServerConnection, serve

from yap_server.auth import (
    AuthenticatedPrincipal,
    AuthenticationFailure,
    RequestAuthenticator,
)
from yap_server.live.events import MAX_BINARY_MESSAGE_BYTES, LiveProtocolError
from yap_server.live.protocol import LiveConnectionProtocol
from yap_server.live.sessions import (
    LiveSessionRegistry,
    ProtocolResult,
    SessionAlreadyConnected,
)


PRIVATE_LIVE_HOST = "127.0.0.1"
DEFAULT_PRIVATE_LIVE_PORT = 18766
PRIVATE_LIVE_PORT_ENV = "YAP_SERVER_LIVE_PORT"
LIVE_SUBPROTOCOL = "yap.live.v1"
MAX_LIVE_CONNECTIONS = 8
MAX_LIVE_HANDLER_THREADS = MAX_LIVE_CONNECTIONS + 4
AUTHORIZATION_RECHECK_SECONDS = 0.25
MAX_QUEUED_FRAMES = (8, 2)
_ACCEPT_POLL_SECONDS = 0.1
_SHUTDOWN_TIMEOUT_SECONDS = 5.0
LIVE_CLOSE_TOKEN_EXPIRED = 4001
LIVE_CLOSE_PROTOCOL_ERROR = 4002
LIVE_CLOSE_ACCESS_REVOKED = 4003

_APPLICATION_LOGGER = logging.getLogger("yap_server.live")


def private_live_port_from_env(
    environ: Mapping[str, str] | None = None,
) -> int:
    source = os.environ if environ is None else environ
    value = source.get(PRIVATE_LIVE_PORT_ENV, str(DEFAULT_PRIVATE_LIVE_PORT)).strip()
    try:
        port = int(value, 10)
    except ValueError as error:
        raise ValueError(f"{PRIVATE_LIVE_PORT_ENV} must be an integer") from error
    if not 0 <= port <= 65_535:
        raise ValueError(f"{PRIVATE_LIVE_PORT_ENV} must be between 0 and 65535")
    return port


def _disabled_dependency_logger() -> logging.Logger:
    logger = logging.Logger("yap_server.live.websocket.internal", logging.CRITICAL + 1)
    logger.propagate = False
    return logger


@dataclass
class _SocketHandler:
    started: bool = False
    transport: ServerConnection | None = None


class _OwnedServerConnection(ServerConnection):
    def __init__(
        self,
        sock: socket.socket,
        protocol: ServerProtocol,
        server: Server,
        **options: Any,
    ) -> None:
        super().__init__(sock, protocol, server, **options)
        listener = cast(_BoundedLiveListener, server.socket)
        listener.owner._own_transport(self)


class _BoundedLiveListener(socket.socket):
    """Admit each socket before websockets can start its handler thread."""

    def __init__(self, owner: PrivateLiveWebSocketServer, port: int) -> None:
        with socket.create_server((PRIVATE_LIVE_HOST, port)) as listener:
            super().__init__(fileno=listener.detach())
        self.owner = owner
        self.last_admitted: socket.socket | None = None
        self.settimeout(_ACCEPT_POLL_SECONDS)

    def accept(self) -> tuple[socket.socket, Any]:
        self.last_admitted = None
        while not self.owner._closing.is_set():
            try:
                accepted, address = super().accept()
            except TimeoutError:
                continue
            if self.owner._admit_socket(accepted):
                self.last_admitted = accepted
                return accepted, address
            self.owner._close_handler_socket(accepted)
        raise OSError("private live listener is closing")


class PrivateLiveWebSocketServer:
    """Lifecycle owner for the loopback WebSocket application transport."""

    def __init__(
        self,
        request_authenticator: RequestAuthenticator,
        *,
        port: int = DEFAULT_PRIVATE_LIVE_PORT,
        logger: logging.Logger | None = None,
        clock: Callable[[], float] = time.time,
        authorization_recheck_seconds: float = AUTHORIZATION_RECHECK_SECONDS,
        registry: LiveSessionRegistry | None = None,
    ) -> None:
        if not request_authenticator.authentication_required:
            raise ValueError("live WebSocket transport requires token authentication")
        if not request_authenticator.principal_access_enforced:
            raise ValueError("live WebSocket transport requires principal admission")
        if not callable(getattr(request_authenticator, "principal_is_admitted", None)):
            raise ValueError(
                "live WebSocket transport requires revocation-aware admission"
            )
        if (
            isinstance(port, bool)
            or not isinstance(port, int)
            or not 0 <= port <= 65_535
        ):
            raise ValueError("private live WebSocket port is invalid")
        if authorization_recheck_seconds <= 0:
            raise ValueError("authorization recheck interval must be positive")
        self._request_authenticator = request_authenticator
        self._port = port
        self._logger = logger or _APPLICATION_LOGGER
        self._clock = clock
        self._authorization_recheck_seconds = authorization_recheck_seconds
        self._registry = registry or LiveSessionRegistry()
        self._connection_slots = threading.BoundedSemaphore(MAX_LIVE_CONNECTIONS)
        self._handler_context = threading.local()
        self._connections: set[ServerConnection] = set()
        self._handler_sockets: dict[socket.socket, _SocketHandler] = {}
        self._connections_lock = threading.Condition()
        self._closing = threading.Event()
        self._ready = threading.Event()
        self._thread: threading.Thread | None = None
        self._startup_error: BaseException | None = None
        self._address: tuple[str, int] | None = None

    @property
    def authenticator(self) -> RequestAuthenticator:
        return self._request_authenticator

    @property
    def registry(self) -> LiveSessionRegistry:
        return self._registry

    @property
    def address(self) -> tuple[str, int]:
        if self._address is None:
            raise RuntimeError("private live WebSocket server isn't running")
        return self._address

    @property
    def url(self) -> str:
        host, port = self.address
        return f"ws://{host}:{port}/v1/live"

    @property
    def active_connection_count(self) -> int:
        with self._connections_lock:
            return len(self._connections)

    @property
    def active_handler_count(self) -> int:
        with self._connections_lock:
            return len(self._handler_sockets)

    def start(self) -> PrivateLiveWebSocketServer:
        with self._connections_lock:
            if self._thread is not None:
                raise RuntimeError("private live WebSocket server already started")
            self._closing.clear()
            self._ready.clear()
            self._startup_error = None
            self._address = None
            self._thread = threading.Thread(
                target=self._serve,
                name="yap-private-live-websocket",
                daemon=True,
            )
            self._thread.start()
        if not self._ready.wait(timeout=5):
            self.close()
            raise RuntimeError("private live WebSocket server didn't become ready")
        if self._startup_error is not None:
            error = self._startup_error
            self.close()
            raise RuntimeError(
                "private live WebSocket server failed to start"
            ) from error
        return self

    def close(self) -> None:
        with self._connections_lock:
            thread = self._thread
            if thread is None:
                return
            self._closing.set()

        deadline = time.monotonic() + _SHUTDOWN_TIMEOUT_SECONDS
        if thread is not threading.current_thread():
            thread.join(timeout=_SHUTDOWN_TIMEOUT_SECONDS)
        with self._connections_lock:
            self._connections_lock.wait_for(
                lambda: self._thread is not thread or not self._handler_sockets,
                timeout=max(0.0, deadline - time.monotonic()),
            )
            if self._thread is not thread:
                return
            if (
                not thread.is_alive()
                and not self._handler_sockets
                and not self._connections
            ):
                self._registry.clear()
                self._thread = None
                self._address = None
                return
        raise RuntimeError("private live WebSocket connections did not stop")

    def __enter__(self) -> PrivateLiveWebSocketServer:
        return self.start()

    def __exit__(self, *_exc: object) -> None:
        self.close()

    def _serve(self) -> None:
        try:
            with _BoundedLiveListener(self, self._port) as listener:
                self._serve_listener(listener)
        except BaseException as error:
            self._startup_error = error
            self._safe_log("live_runtime_failure")
        finally:
            self._ready.set()

    def _serve_listener(self, listener: _BoundedLiveListener) -> None:
        server = serve(
            self._handle_connection,
            sock=listener,
            create_connection=_OwnedServerConnection,
            origins=[None],
            subprotocols=[LIVE_SUBPROTOCOL],
            compression=None,
            process_request=self._process_request,
            process_response=self._process_response,
            server_header=None,
            open_timeout=5,
            ping_interval=20,
            ping_timeout=20,
            close_timeout=2,
            max_size=MAX_BINARY_MESSAGE_BYTES,
            max_queue=MAX_QUEUED_FRAMES,
            logger=_disabled_dependency_logger(),
        )
        server.handler = partial(self._run_socket_handler, server.handler)
        accept_stopped = threading.Event()
        shutdown_errors: list[RuntimeError] = []
        stopper = threading.Thread(
            target=self._stop_listener,
            args=(server, accept_stopped, shutdown_errors),
            name="yap-private-live-shutdown",
        )
        host, port = listener.getsockname()
        stopper.start()
        self._address = (host, port)
        self._ready.set()
        try:
            try:
                server.serve_forever()
                if not self._closing.is_set():
                    raise RuntimeError(
                        "private live listener stopped accepting connections"
                    )
            finally:
                accept_stopped.set()
                self._closing.set()
                stopper.join()
        except BaseException:
            # If websockets couldn't start a handler, it couldn't take ownership
            # of the last admitted socket. All earlier handoffs succeeded.
            pending = listener.last_admitted
            with self._connections_lock:
                if (
                    pending is not None
                    and pending in self._handler_sockets
                    and not self._handler_sockets[pending].started
                ):
                    self._close_handler_socket(pending)
                    del self._handler_sockets[pending]
                    self._connections_lock.notify_all()
            raise
        if shutdown_errors:
            raise shutdown_errors[0]

    def _stop_listener(
        self,
        server: Server,
        accept_stopped: threading.Event,
        errors: list[RuntimeError],
    ) -> None:
        while not self._closing.wait(AUTHORIZATION_RECHECK_SECONDS):
            self._registry.prune()
        with self._connections_lock:
            waiting_for_request = [
                handler.transport
                for handler in self._handler_sockets.values()
                if handler.transport is not None and handler.transport.request is None
            ]
        for connection in waiting_for_request:
            # Wake the transport's reader on its own shutdown socket. Closing the
            # accepted TCP socket alone needn't wake its selector on Windows.
            connection.close_socket()
        if not accept_stopped.is_set():
            # Windows can leave select() asleep if another thread closes its socket.
            # Wake it on the still-owned loopback listener. Admission is already closed.
            try:
                with socket.create_connection(
                    server.socket.getsockname(), timeout=_ACCEPT_POLL_SECONDS
                ):
                    pass
            except OSError:
                pass
            else:
                accept_stopped.wait()
        try:
            server.shutdown(close_connections=False)
        except RuntimeError as error:
            # A failed thread start makes shutdown try to join that unstarted
            # worker. The serving thread handles the original failure in that case.
            errors.append(error)

    def _admit_socket(self, handler_socket: socket.socket) -> bool:
        with self._connections_lock:
            if self._closing.is_set():
                return False
            if len(self._handler_sockets) < MAX_LIVE_HANDLER_THREADS:
                self._handler_sockets[handler_socket] = _SocketHandler()
                return True
        self._safe_log("live_handler_capacity_rejected")
        return False

    def _own_transport(self, connection: ServerConnection) -> None:
        with self._connections_lock:
            self._handler_sockets[connection.socket].transport = connection
            closing = self._closing.is_set() and connection.request is None
        if closing:
            connection.close_socket()

    def _run_socket_handler(
        self,
        handler: Callable[[socket.socket, Any], None],
        handler_socket: socket.socket,
        address: Any,
    ) -> None:
        with self._connections_lock:
            if handler_socket not in self._handler_sockets:
                return
            self._handler_sockets[handler_socket].started = True
        try:
            handler(handler_socket, address)
        finally:
            admitted_connection = cast(
                ServerConnection | None,
                getattr(self._handler_context, "admitted_connection", None),
            )
            if admitted_connection is not None:
                self._release_slot(admitted_connection)
                del self._handler_context.admitted_connection
            with self._connections_lock:
                del self._handler_sockets[handler_socket]
                self._connections_lock.notify_all()

    @staticmethod
    def _close_handler_socket(handler_socket: socket.socket) -> None:
        try:
            handler_socket.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass
        try:
            handler_socket.close()
        except OSError:
            pass

    def _process_request(
        self,
        connection: ServerConnection,
        request: Request,
    ) -> Response | None:
        if self._closing.is_set():
            return self._handshake_error(
                connection,
                HTTPStatus.SERVICE_UNAVAILABLE,
                "LIVE_SERVER_CLOSING",
                retry_after=True,
            )
        try:
            target = urlsplit(request.path)
        except ValueError:
            return self._handshake_error(
                connection,
                HTTPStatus.BAD_REQUEST,
                "INVALID_REQUEST_TARGET",
            )
        if (
            target.scheme
            or target.netloc
            or target.path != "/v1/live"
            or target.query
            or target.fragment
        ):
            return self._handshake_error(
                connection,
                HTTPStatus.NOT_FOUND,
                "LIVE_ROUTE_NOT_FOUND",
            )
        subprotocol_values = request.headers.get_all("Sec-WebSocket-Protocol")
        if subprotocol_values != [LIVE_SUBPROTOCOL]:
            return self._handshake_error(
                connection,
                HTTPStatus.BAD_REQUEST,
                "LIVE_SUBPROTOCOL_REQUIRED",
            )
        authorization_values = request.headers.get_all("Authorization")
        try:
            if len(authorization_values) > 1:
                raise AuthenticationFailure.invalid()
            principal = self._request_authenticator.authenticate(
                authorization_values[0] if authorization_values else None
            )
            expires_at = getattr(principal, "expires_at_unix", None)
            if (
                isinstance(expires_at, bool)
                or not isinstance(expires_at, int)
                or expires_at <= int(self._clock())
            ):
                raise AuthenticationFailure.invalid()
        except AuthenticationFailure as error:
            response = self._handshake_error(
                connection,
                error.status,
                error.code,
            )
            if error.challenge is not None:
                response.headers["WWW-Authenticate"] = error.challenge
            return response
        finally:
            if authorization_values:
                try:
                    del request.headers["Authorization"]
                except KeyError:
                    pass
        if self._closing.is_set():
            return self._handshake_error(
                connection,
                HTTPStatus.SERVICE_UNAVAILABLE,
                "LIVE_SERVER_CLOSING",
                retry_after=True,
            )
        if not self._connection_slots.acquire(blocking=False):
            return self._handshake_error(
                connection,
                HTTPStatus.SERVICE_UNAVAILABLE,
                "LIVE_CONNECTION_LIMIT",
                retry_after=True,
            )
        setattr(connection, "_yap_slot_acquired", True)
        setattr(connection, "_yap_principal", principal)
        self._handler_context.admitted_connection = connection
        if self._closing.is_set():
            self._release_slot(connection)
            return self._handshake_error(
                connection,
                HTTPStatus.SERVICE_UNAVAILABLE,
                "LIVE_SERVER_CLOSING",
                retry_after=True,
            )
        self._safe_log("live_handshake_admitted")
        return None

    def _process_response(
        self,
        connection: ServerConnection,
        _request: Request,
        response: Response,
    ) -> Response | None:
        if response.status_code != HTTPStatus.SWITCHING_PROTOCOLS:
            self._release_slot(connection)
        return response

    def _handshake_error(
        self,
        connection: ServerConnection,
        status: HTTPStatus,
        code: str,
        *,
        retry_after: bool = False,
    ) -> Response:
        response = connection.respond(
            status,
            json.dumps(
                {"code": code, "message": "Live WebSocket admission failed."},
                ensure_ascii=True,
                separators=(",", ":"),
            )
            + "\n",
        )
        response.headers["Cache-Control"] = "no-store"
        response.headers["Content-Type"] = "application/json"
        if retry_after:
            response.headers["Retry-After"] = "1"
        self._safe_log("live_handshake_rejected", status=int(status), code=code)
        return response

    def _handle_connection(self, connection: ServerConnection) -> None:
        principal = cast(
            AuthenticatedPrincipal,
            getattr(connection, "_yap_principal"),
        )
        connection_id = str(connection.id)
        request_id = f"live-{connection.id.hex}"
        protocol = LiveConnectionProtocol(
            self._registry,
            principal,
            connection_id,
        )
        with self._connections_lock:
            self._connections.add(connection)
        try:
            while True:
                if self._closing.is_set():
                    connection.close(1001, "server shutting down")
                    break
                remaining = self._remaining_authorized_seconds(
                    connection, principal, protocol
                )
                if remaining is None:
                    break
                update = protocol.poll(request_id)
                for outbound in update.outbound:
                    self._send_json(connection, outbound)
                if update.close:
                    connection.close(1000, "live session complete")
                    break
                try:
                    message = connection.recv(
                        timeout=min(
                            self._authorization_recheck_seconds,
                            max(remaining, 0.001),
                        )
                    )
                except TimeoutError:
                    continue
                try:
                    result = self._receive_authorized(
                        connection, principal, protocol, message, request_id
                    )
                    if result is None:
                        break
                except LiveProtocolError as error:
                    outbound = protocol.error_event(error, request_id=request_id)
                    protocol.abort()
                    if outbound is not None:
                        self._send_json(connection, outbound)
                    connection.close(LIVE_CLOSE_PROTOCOL_ERROR, error.code)
                    self._safe_log("live_protocol_rejected", code=error.code)
                    break
                for outbound in result.outbound:
                    self._send_json(connection, outbound)
                if result.close:
                    connection.close(1000, "live session complete")
                    break
        except ConnectionClosed as closed:
            close_frame = closed.rcvd or closed.sent
            if close_frame is not None and close_frame.code in {
                1002,
                1003,
                1007,
                1008,
                1009,
            }:
                protocol.abort()
        finally:
            protocol.disconnect()
            with self._connections_lock:
                self._connections.discard(connection)
                self._connections_lock.notify_all()
            self._release_slot(connection)
            self._safe_log("live_connection_closed")

    def _receive_authorized(
        self,
        connection: ServerConnection,
        principal: AuthenticatedPrincipal,
        protocol: LiveConnectionProtocol,
        message: str | bytes,
        request_id: str,
    ) -> ProtocolResult | None:
        retried = False
        while (
            self._remaining_authorized_seconds(connection, principal, protocol)
            is not None
        ):
            try:
                return protocol.receive(message, request_id=request_id)
            except SessionAlreadyConnected as conflict:
                if retried or not self._wait_for_disconnect(conflict.connection_id):
                    raise
                retried = True
        return None

    def _wait_for_disconnect(self, connection_id: str) -> bool:
        # The reader acknowledges a peer close before the handler drains queued
        # frames. Let that handler finish, then retry admission exactly once.
        with self._connections_lock:
            for prior in self._connections:
                if str(prior.id) == connection_id:
                    if prior.state is State.OPEN:
                        return False
                    return self._connections_lock.wait_for(
                        lambda: prior not in self._connections, timeout=0.25
                    )
            return True

    def _remaining_authorized_seconds(
        self,
        connection: ServerConnection,
        principal: AuthenticatedPrincipal,
        protocol: LiveConnectionProtocol,
    ) -> float | None:
        # Release ownership before the close frame permits a fresh admission.
        expiry = cast(int, getattr(principal, "expires_at_unix"))
        remaining = expiry - self._clock()
        if remaining <= 0:
            protocol.abort()
            connection.close(
                LIVE_CLOSE_TOKEN_EXPIRED,
                "access token expired",
            )
            return None
        if not self._principal_is_admitted(principal):
            protocol.abort()
            connection.close(
                LIVE_CLOSE_ACCESS_REVOKED,
                "principal access revoked",
            )
            return None
        return remaining

    def _principal_is_admitted(self, principal: AuthenticatedPrincipal) -> bool:
        checker = getattr(self._request_authenticator, "principal_is_admitted")
        try:
            return bool(checker(principal))
        except BaseException:
            return False

    @staticmethod
    def _send_json(
        connection: ServerConnection,
        event: Mapping[str, object],
    ) -> None:
        connection.send(
            json.dumps(
                event,
                ensure_ascii=True,
                separators=(",", ":"),
                sort_keys=True,
            )
        )

    def _release_slot(self, connection: ServerConnection) -> None:
        if getattr(connection, "_yap_slot_acquired", False):
            setattr(connection, "_yap_slot_acquired", False)
            self._connection_slots.release()

    def _safe_log(self, event: str, **fields: object) -> None:
        payload = {"event": event, **fields}
        try:
            self._logger.info(
                json.dumps(
                    payload,
                    ensure_ascii=True,
                    separators=(",", ":"),
                    sort_keys=True,
                )
            )
        except Exception:
            pass


__all__ = [
    "DEFAULT_PRIVATE_LIVE_PORT",
    "LIVE_CLOSE_ACCESS_REVOKED",
    "LIVE_CLOSE_PROTOCOL_ERROR",
    "LIVE_CLOSE_TOKEN_EXPIRED",
    "LIVE_SUBPROTOCOL",
    "MAX_LIVE_HANDLER_THREADS",
    "PRIVATE_LIVE_HOST",
    "PrivateLiveWebSocketServer",
    "private_live_port_from_env",
]

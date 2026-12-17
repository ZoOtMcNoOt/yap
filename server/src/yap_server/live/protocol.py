"""Sequence messages on one live connection, including two-frame audio."""

from __future__ import annotations

from yap_server.auth import AuthenticatedPrincipal
from yap_server.live.events import (
    MAX_BINARY_MESSAGE_BYTES,
    LiveProtocolError,
    PendingAudioChunk,
    decode_event,
    event_session_id,
)
from yap_server.live.sessions import LiveSessionRegistry, ProtocolResult


class LiveConnectionProtocol:
    def __init__(
        self,
        registry: LiveSessionRegistry,
        principal: AuthenticatedPrincipal,
        connection_id: str,
    ) -> None:
        self._registry = registry
        self._principal = principal
        self._connection_id = connection_id
        self._session_id: str | None = None
        self._pending: PendingAudioChunk | None = None

    def receive(self, message: str | bytes, *, request_id: str) -> ProtocolResult:
        if isinstance(message, bytes):
            return self._receive_binary(message)
        if self._pending is not None:
            raise LiveProtocolError(
                "BINARY_AUDIO_REQUIRED",
                "Binary audio must immediately follow its chunk declaration.",
            )
        event = decode_event(message)
        event_type = event.get("eventType")
        if self._session_id is None:
            if event_type != "session.start":
                raise LiveProtocolError(
                    "SESSION_START_REQUIRED",
                    "The first live event must start a session.",
                )
            result = self._registry.start(
                self._principal,
                self._connection_id,
                event,
            )
            self._session_id = event_session_id(event)
            return result
        if event_session_id(event) != self._session_id:
            raise LiveProtocolError(
                "SESSION_ID_MISMATCH",
                "The event session doesn't match the connection session.",
            )
        if event_type == "audio.chunk":
            self._pending = self._registry.prepare_audio_chunk(
                self._principal,
                self._connection_id,
                event,
            )
            return ProtocolResult()
        if event_type == "audio.gap":
            self._registry.apply_gap(
                self._principal,
                self._connection_id,
                event,
            )
            return ProtocolResult()
        if event_type == "ping":
            return self._registry.ping(
                self._principal,
                self._connection_id,
                event,
            )
        if event_type == "session.cancel":
            return self._registry.cancel(
                self._principal,
                self._connection_id,
                event,
            )
        if event_type == "session.finish":
            return self._registry.finish(
                self._principal,
                self._connection_id,
                event,
                request_id=request_id,
            )
        raise LiveProtocolError(
            "CLIENT_EVENT_NOT_ALLOWED",
            "The client event type isn't allowed.",
        )

    def poll(self, request_id: str) -> ProtocolResult:
        if self._session_id is None:
            return ProtocolResult()
        return self._registry.poll(
            self._principal, self._connection_id, self._session_id, request_id
        )

    def error_event(
        self,
        error: LiveProtocolError,
        *,
        request_id: str,
    ) -> dict[str, object] | None:
        return self._registry.error_event(
            self._principal,
            self._connection_id,
            code=error.code,
            message=error.message,
            request_id=request_id,
        )

    def disconnect(self) -> None:
        self._pending = None
        self._registry.disconnect(self._connection_id)

    def abort(self) -> None:
        self._pending = None
        self._registry.abort(self._connection_id)

    def _receive_binary(self, payload: bytes) -> ProtocolResult:
        pending = self._pending
        self._pending = None
        if pending is None:
            raise LiveProtocolError(
                "UNEXPECTED_BINARY_MESSAGE",
                "Binary audio requires a preceding chunk declaration.",
            )
        if len(payload) > MAX_BINARY_MESSAGE_BYTES:
            raise LiveProtocolError(
                "BINARY_MESSAGE_TOO_LARGE",
                "The binary audio message exceeds the bounded limit.",
            )
        self._registry.commit_audio_chunk(
            self._principal,
            self._connection_id,
            pending,
            payload,
        )
        return ProtocolResult()

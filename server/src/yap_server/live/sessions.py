"""Own live sessions, event ordering and bounded reconnect history."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import UTC, datetime
import threading
import time
from typing import Callable, Literal
from uuid import uuid4

from yap_server.auth import AuthenticatedPrincipal, PrincipalKey
from yap_server.live import events
from yap_server.live.events import (
    ContentIdentity,
    EventIdentity,
    LiveProtocolError,
    PendingAudioChunk,
    ReplayKey,
)


MAX_EVENTS_PER_SESSION = 512
MAX_REPLAY_KEYS_PER_SESSION = 128
MAX_ACTIVE_SESSIONS = 32
MAX_ACTIVE_SESSIONS_PER_PRINCIPAL = 4
MAX_TERMINAL_TOMBSTONES = 64
RECONNECT_RETENTION_SECONDS = 30.0


@dataclass(frozen=True, slots=True)
class ProtocolResult:
    outbound: tuple[dict[str, object], ...] = ()
    close: bool = False


@dataclass(slots=True)
class _LiveSession:
    owner: PrincipalKey
    start_digest: str
    tracks: frozenset[str]
    active_connection_id: str | None
    last_client_sequence: int = 0
    next_server_sequence: int = 0
    last_audio_event_sequence: int | None = None
    disconnected_at: float | None = None
    event_digests: dict[int, str] = field(default_factory=dict)
    replay_contents: dict[ReplayKey, ContentIdentity] = field(default_factory=dict)

    def is_new(self, event: EventIdentity) -> bool:
        existing = self.event_digests.get(event.sequence)
        if existing is not None:
            if existing == event.digest:
                return False
            raise LiveProtocolError(
                "CONFLICTING_EVENT_REPLAY",
                "The event sequence was replayed with different content.",
            )
        if event.sequence < self.last_client_sequence:
            return False
        if len(self.event_digests) >= MAX_EVENTS_PER_SESSION:
            raise LiveProtocolError(
                "SESSION_EVENT_LIMIT",
                "The live session reached its bounded event limit.",
            )
        return True

    def record(self, event: EventIdentity) -> None:
        self.event_digests[event.sequence] = event.digest
        self.last_client_sequence = event.sequence

    def check_chunk(self, chunk: PendingAudioChunk) -> bool:
        """Check admission without reserving a slot. Return whether the event is new."""
        if chunk.key.track_id not in self.tracks:
            raise LiveProtocolError(
                "TRACK_NOT_IN_SESSION",
                "The audio chunk track isn't part of this session.",
            )
        new_event = self.is_new(chunk.event)
        existing = self.replay_contents.get(chunk.key)
        if existing is not None and existing != chunk.content:
            raise LiveProtocolError(
                "CONFLICTING_CHUNK_REPLAY",
                "The replay key was reused with different content.",
            )
        if (
            new_event
            and existing is None
            and len(self.replay_contents) >= MAX_REPLAY_KEYS_PER_SESSION
        ):
            raise LiveProtocolError(
                "SESSION_REPLAY_LIMIT",
                "The live session replay ledger reached its bounded limit.",
            )
        return new_event

    def commit_chunk(self, chunk: PendingAudioChunk) -> None:
        if not self.check_chunk(chunk):
            return
        self.record(chunk.event)
        # A fresh event may replay accepted content without advancing audio.
        if chunk.key not in self.replay_contents:
            self.replay_contents[chunk.key] = chunk.content
            self.last_audio_event_sequence = chunk.event.sequence


@dataclass(frozen=True, slots=True)
class _TerminalTombstone:
    owner: PrincipalKey
    start_digest: str
    final_event: dict[str, object]
    expires_at: float


class LiveSessionRegistry:
    """Bounded in-memory reconnect authority without retaining audio bytes."""

    def __init__(
        self,
        *,
        monotonic: Callable[[], float] = time.monotonic,
        utc_now: Callable[[], datetime] = lambda: datetime.now(UTC),
    ) -> None:
        self._monotonic = monotonic
        self._utc_now = utc_now
        self._lock = threading.RLock()
        self._sessions: dict[str, _LiveSession] = {}
        self._tombstones: dict[str, _TerminalTombstone] = {}

    @property
    def active_session_count(self) -> int:
        with self._lock:
            self._prune_locked()
            return len(self._sessions)

    @property
    def terminal_tombstone_count(self) -> int:
        with self._lock:
            self._prune_locked()
            return len(self._tombstones)

    def start(
        self,
        principal: AuthenticatedPrincipal,
        connection_id: str,
        event: dict[str, object],
    ) -> ProtocolResult:
        session_id, tracks = events.validate_session_start(event)
        event_digest = events.event_identity(event).digest
        with self._lock:
            self._prune_locked()
            tombstone = self._tombstones.get(session_id)
            if tombstone is not None:
                self._require_owner(tombstone.owner, principal.key)
                if tombstone.start_digest != event_digest:
                    raise LiveProtocolError(
                        "CONFLICTING_SESSION_REPLAY",
                        "The session start replay conflicts with prior state.",
                    )
                return ProtocolResult((dict(tombstone.final_event),), close=True)

            session = self._sessions.get(session_id)
            if session is not None:
                self._require_owner(session.owner, principal.key)
                if session.start_digest != event_digest:
                    raise LiveProtocolError(
                        "CONFLICTING_SESSION_REPLAY",
                        "The session start replay conflicts with prior state.",
                    )
                if (
                    session.active_connection_id is not None
                    and session.active_connection_id != connection_id
                ):
                    raise LiveProtocolError(
                        "SESSION_ALREADY_CONNECTED",
                        "The live session already has an active connection.",
                    )
                session.active_connection_id = connection_id
                session.disconnected_at = None
                return ProtocolResult((self._accepted_event(session_id, session),))

            if len(self._sessions) >= MAX_ACTIVE_SESSIONS:
                raise LiveProtocolError(
                    "LIVE_CAPACITY_EXCEEDED",
                    "Live session capacity is temporarily unavailable.",
                )
            owned = sum(
                existing.owner == principal.key for existing in self._sessions.values()
            )
            if owned >= MAX_ACTIVE_SESSIONS_PER_PRINCIPAL:
                raise LiveProtocolError(
                    "PRINCIPAL_LIVE_CAPACITY_EXCEEDED",
                    "Live session capacity is temporarily unavailable.",
                )
            session = _LiveSession(
                owner=principal.key,
                start_digest=event_digest,
                tracks=tracks,
                active_connection_id=connection_id,
                event_digests={0: event_digest},
            )
            self._sessions[session_id] = session
            return ProtocolResult((self._accepted_event(session_id, session),))

    def prepare_audio_chunk(
        self,
        principal: AuthenticatedPrincipal,
        connection_id: str,
        event: dict[str, object],
    ) -> PendingAudioChunk:
        pending = events.validate_audio_chunk(event)
        with self._lock:
            session = self._owned_active_session(
                pending.key.session_id, principal.key, connection_id
            )
            session.check_chunk(pending)
        return pending

    def commit_audio_chunk(
        self,
        principal: AuthenticatedPrincipal,
        connection_id: str,
        pending: PendingAudioChunk,
        payload: bytes,
    ) -> None:
        # Hash outside the lock. Ownership and available space can change
        # between frames, so check both inside the commit critical section.
        pending.verify(payload)
        with self._lock:
            session = self._owned_active_session(
                pending.key.session_id, principal.key, connection_id
            )
            session.commit_chunk(pending)

    def apply_gap(
        self,
        principal: AuthenticatedPrincipal,
        connection_id: str,
        event: dict[str, object],
    ) -> None:
        session_id, track_id = events.validate_audio_gap(event)
        identity = events.event_identity(event)
        with self._lock:
            session = self._owned_active_session(
                session_id,
                principal.key,
                connection_id,
            )
            if track_id not in session.tracks:
                raise LiveProtocolError(
                    "TRACK_NOT_IN_SESSION",
                    "The audio gap track isn't part of this session.",
                )
            if session.is_new(identity):
                session.record(identity)
                session.last_audio_event_sequence = identity.sequence

    def ping(
        self,
        principal: AuthenticatedPrincipal,
        connection_id: str,
        event: dict[str, object],
    ) -> ProtocolResult:
        session_id, nonce = events.validate_ping(event)
        identity = events.event_identity(event)
        with self._lock:
            session = self._owned_active_session(
                session_id,
                principal.key,
                connection_id,
            )
            if not session.is_new(identity):
                return ProtocolResult()
            session.record(identity)
            return ProtocolResult(
                (
                    {
                        "schemaVersion": 1,
                        "sessionId": session_id,
                        "eventSequence": self._server_sequence_locked(session),
                        "eventType": "pong",
                        "nonce": nonce,
                    },
                )
            )

    def cancel(
        self,
        principal: AuthenticatedPrincipal,
        connection_id: str,
        event: dict[str, object],
    ) -> ProtocolResult:
        session_id = events.validate_cancel(event)
        identity = events.event_identity(event)
        with self._lock:
            session = self._owned_active_session(
                session_id,
                principal.key,
                connection_id,
            )
            if not session.is_new(identity):
                return ProtocolResult()
            session.record(identity)
            final_event = self._terminalize_locked(session_id, session, "cancelled")
            return ProtocolResult((final_event,), close=True)

    def finish(
        self,
        principal: AuthenticatedPrincipal,
        connection_id: str,
        event: dict[str, object],
        *,
        request_id: str,
    ) -> ProtocolResult:
        session_id, last_audio_sequence = events.validate_finish(event)
        identity = events.event_identity(event)
        with self._lock:
            session = self._owned_active_session(
                session_id,
                principal.key,
                connection_id,
            )
            if not session.is_new(identity):
                return ProtocolResult()
            if last_audio_sequence != (session.last_audio_event_sequence or 0):
                raise LiveProtocolError(
                    "LAST_AUDIO_SEQUENCE_MISMATCH",
                    "The finish event doesn't match the accepted audio timeline.",
                )
            session.record(identity)
            error_event = {
                "schemaVersion": 1,
                "sessionId": session_id,
                "eventSequence": self._server_sequence_locked(session),
                "eventType": "session.error",
                "error": {
                    "code": "LIVE_ASR_UNAVAILABLE",
                    "message": (
                        "Authenticated live transport is available, but live ASR "
                        "inference isn't implemented."
                    ),
                    "retryable": False,
                    "requestId": request_id,
                },
                "final": True,
            }
            final_event = self._terminalize_locked(session_id, session, "failed")
            return ProtocolResult((error_event, final_event), close=True)

    def error_event(
        self,
        principal: AuthenticatedPrincipal,
        connection_id: str,
        *,
        code: str,
        message: str,
        request_id: str,
    ) -> dict[str, object] | None:
        with self._lock:
            for session_id, session in self._sessions.items():
                if (
                    session.owner == principal.key
                    and session.active_connection_id == connection_id
                ):
                    return {
                        "schemaVersion": 1,
                        "sessionId": session_id,
                        "eventSequence": self._server_sequence_locked(session),
                        "eventType": "session.error",
                        "error": {
                            "code": code,
                            "message": message,
                            "retryable": False,
                            "requestId": request_id,
                        },
                        "final": True,
                    }
        return None

    def disconnect(self, connection_id: str) -> None:
        with self._lock:
            now = self._monotonic()
            for session in self._sessions.values():
                if session.active_connection_id == connection_id:
                    session.active_connection_id = None
                    session.disconnected_at = now

    def abort(self, connection_id: str) -> None:
        """Discard a protocol-invalid session instead of making it resumable."""
        with self._lock:
            aborted = [
                session_id
                for session_id, session in self._sessions.items()
                if session.active_connection_id == connection_id
            ]
            for session_id in aborted:
                self._sessions.pop(session_id, None)

    def clear(self) -> None:
        with self._lock:
            self._sessions.clear()
            self._tombstones.clear()

    def _accepted_event(
        self,
        session_id: str,
        session: _LiveSession,
    ) -> dict[str, object]:
        return {
            "schemaVersion": 1,
            "sessionId": session_id,
            "eventSequence": self._server_sequence_locked(session),
            "eventType": "session.accepted",
            "acceptedAtUtc": self._utc_now()
            .astimezone(UTC)
            .isoformat(timespec="seconds")
            .replace("+00:00", "Z"),
        }

    @staticmethod
    def _require_owner(actual: PrincipalKey, expected: PrincipalKey) -> None:
        if actual != expected:
            raise LiveProtocolError(
                "LIVE_SESSION_NOT_FOUND",
                "The live session wasn't found.",
            )

    def _owned_active_session(
        self,
        session_id: str,
        owner: PrincipalKey,
        connection_id: str,
    ) -> _LiveSession:
        session = self._sessions.get(session_id)
        if (
            session is None
            or session.owner != owner
            or session.active_connection_id != connection_id
        ):
            raise LiveProtocolError(
                "LIVE_SESSION_NOT_FOUND",
                "The live session wasn't found.",
            )
        return session

    @staticmethod
    def _server_sequence_locked(session: _LiveSession) -> int:
        sequence = session.next_server_sequence
        session.next_server_sequence += 1
        return sequence

    def _terminalize_locked(
        self,
        session_id: str,
        session: _LiveSession,
        status: Literal["cancelled", "failed"],
    ) -> dict[str, object]:
        final_event = {
            "schemaVersion": 1,
            "sessionId": session_id,
            "eventSequence": self._server_sequence_locked(session),
            "eventType": "session.finished",
            "finalEventId": f"final-{uuid4().hex}",
            "status": status,
        }
        self._sessions.pop(session_id, None)
        if len(self._tombstones) >= MAX_TERMINAL_TOMBSTONES:
            oldest = min(
                self._tombstones,
                key=lambda key: self._tombstones[key].expires_at,
            )
            self._tombstones.pop(oldest, None)
        self._tombstones[session_id] = _TerminalTombstone(
            session.owner,
            session.start_digest,
            dict(final_event),
            self._monotonic() + RECONNECT_RETENTION_SECONDS,
        )
        return final_event

    def _prune_locked(self) -> None:
        now = self._monotonic()
        expired_sessions = [
            session_id
            for session_id, session in self._sessions.items()
            if session.active_connection_id is None
            and session.disconnected_at is not None
            and now - session.disconnected_at >= RECONNECT_RETENTION_SECONDS
        ]
        for session_id in expired_sessions:
            self._sessions.pop(session_id, None)
        expired_tombstones = [
            session_id
            for session_id, tombstone in self._tombstones.items()
            if tombstone.expires_at <= now
        ]
        for session_id in expired_tombstones:
            self._tombstones.pop(session_id, None)

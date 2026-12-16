"""Shared live protocol messages for registry and socket tests."""

from __future__ import annotations

import hashlib

from yap_server.auth import AuthenticatedPrincipal


TENANT_ID = "11111111-1111-4111-8111-111111111111"
SUBJECT_ID = "22222222-2222-4222-8222-222222222222"
OTHER_SUBJECT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
CLIENT_ID = "33333333-3333-4333-8333-333333333333"
AUDIENCE = "44444444-4444-4444-8444-444444444444"


def make_principal(
    *,
    subject_id: str = SUBJECT_ID,
    expires_at_unix: int,
) -> AuthenticatedPrincipal:
    return AuthenticatedPrincipal(
        tenant_id=TENANT_ID,
        subject_id=subject_id,
        client_id=CLIENT_ID,
        scopes=frozenset({"access_as_user"}),
        issued_at_unix=expires_at_unix - 3_600,
        expires_at_unix=expires_at_unix,
    )


def start_event(session_id: str = "session-1") -> dict[str, object]:
    return {
        "schemaVersion": 1,
        "sessionId": session_id,
        "eventSequence": 0,
        "eventType": "session.start",
        "metadata": {
            "sessionId": session_id,
            "mode": "dictation",
            "origin": "live_capture",
            "triggerMode": "toggle",
            "startedAtUtc": "2026-07-26T12:00:00Z",
            "utcOffsetMinutesAtStart": 0,
            "localeHintBcp47": "en-US",
            "countryCodeHint": "US",
            "preferredLanguagesBcp47": ["en-US"],
            "appVersion": "test",
            "platform": "test",
            "privacyPolicyVersion": "test-v1",
            "retentionExpiresAtUtc": "2026-07-27T12:00:00Z",
        },
        "tracks": [
            {
                "trackId": "track-1",
                "source": {"kind": "captured", "source": "microphone"},
                "deviceId": None,
                "originalSampleRateHz": 16_000,
                "originalChannels": 1,
            }
        ],
        "route": "server_live",
    }


def chunk_event(
    payload: bytes,
    *,
    event_sequence: int = 1,
    session_id: str = "session-1",
    sequence_start: int = 0,
    sequence_end: int = 319,
) -> dict[str, object]:
    return {
        "schemaVersion": 1,
        "sessionId": session_id,
        "eventSequence": event_sequence,
        "eventType": "audio.chunk",
        "replayKey": {
            "schemaVersion": 1,
            "sessionId": session_id,
            "trackId": "track-1",
            "sequenceStart": sequence_start,
            "sequenceEnd": sequence_end,
        },
        "contentIdentity": {
            "sha256": hashlib.sha256(payload).hexdigest(),
            "byteLength": len(payload),
        },
        "audioCodec": "pcm_s16le",
        "sampleRateHz": 16_000,
        "channels": 1,
        "binaryFollows": True,
    }


def ping_event(
    sequence: int,
    *,
    nonce: str = "ping-1",
    session_id: str = "session-1",
) -> dict[str, object]:
    return {
        "schemaVersion": 1,
        "sessionId": session_id,
        "eventSequence": sequence,
        "eventType": "ping",
        "nonce": nonce,
    }


def gap_event(
    sequence: int,
    *,
    track_id: str = "track-1",
    session_id: str = "session-1",
) -> dict[str, object]:
    return {
        "schemaVersion": 1,
        "sessionId": session_id,
        "eventSequence": sequence,
        "eventType": "audio.gap",
        "gap": {
            "sessionId": session_id,
            "trackId": track_id,
            "startMs": 10,
            "durationMs": 20,
            "sourcePositionFrames": 160,
            "droppedFrames": 320,
            "cause": "device_discontinuity",
            "generation": 0,
        },
    }

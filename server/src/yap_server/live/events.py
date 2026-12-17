"""Decode and validate the live wire format without consulting session state."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
import hashlib
import json
import re
from typing import Mapping, NamedTuple


MAX_JSON_MESSAGE_BYTES = 64 * 1024
MAX_BINARY_MESSAGE_BYTES = 256 * 1024
MAX_TRACKS_PER_SESSION = 8

_IDENTIFIER = re.compile(r"^[A-Za-z0-9_-]{1,128}$")
_TRACK_IDENTIFIER = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
_SHA256 = re.compile(r"^[0-9a-f]{64}$")
_BCP47_HINT = re.compile(r"^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$")
_COUNTRY_CODE = re.compile(r"^[A-Z]{2}$")
_GAP_CAUSES = frozenset(
    {
        "callback_pool_exhausted",
        "oversized_callback",
        "device_discontinuity",
        "sink_unavailable",
    }
)


class LiveProtocolError(ValueError):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


class EventIdentity(NamedTuple):
    sequence: int
    digest: str


class ReplayKey(NamedTuple):
    session_id: str
    track_id: str
    start: int
    end: int


class ContentIdentity(NamedTuple):
    sha256: str
    byte_length: int


@dataclass(frozen=True, slots=True)
class PendingAudioChunk:
    """Keep only validated scalar values across the JSON and binary frames."""

    event: EventIdentity
    key: ReplayKey
    content: ContentIdentity

    def verify(self, payload: bytes) -> None:
        if len(payload) != self.content.byte_length:
            raise LiveProtocolError(
                "CHUNK_LENGTH_MISMATCH",
                "The binary audio length doesn't match its declared identity.",
            )
        if hashlib.sha256(payload).hexdigest() != self.content.sha256:
            raise LiveProtocolError(
                "CHUNK_HASH_MISMATCH",
                "The binary audio hash doesn't match its declared identity.",
            )


def decode_event(message: str) -> dict[str, object]:
    encoded = message.encode("utf-8")
    if len(encoded) > MAX_JSON_MESSAGE_BYTES:
        raise LiveProtocolError(
            "JSON_MESSAGE_TOO_LARGE",
            "The live event exceeds the bounded JSON limit.",
        )

    def unique_object(pairs: list[tuple[str, object]]) -> dict[str, object]:
        result: dict[str, object] = {}
        for key, value in pairs:
            if key in result:
                raise LiveProtocolError(
                    "INVALID_LIVE_EVENT",
                    "The live event contains a duplicate property.",
                )
            result[key] = value
        return result

    try:
        value = json.loads(message, object_pairs_hook=unique_object)
    except LiveProtocolError:
        raise
    except (UnicodeError, json.JSONDecodeError) as error:
        raise LiveProtocolError(
            "INVALID_LIVE_EVENT",
            "The live event isn't valid JSON.",
        ) from error
    if not isinstance(value, dict):
        raise LiveProtocolError(
            "INVALID_LIVE_EVENT",
            "The live event must be a JSON object.",
        )
    _validate_envelope(value)
    return value


def _validate_envelope(event: Mapping[str, object]) -> None:
    if not _positive_int(event.get("schemaVersion")) or event["schemaVersion"] != 1:
        raise LiveProtocolError(
            "UNSUPPORTED_LIVE_SCHEMA",
            "The live event schema version isn't supported.",
        )
    event_session_id(event)
    _event_sequence(event)
    event_type = event.get("eventType")
    if not isinstance(event_type, str) or len(event_type) > 64:
        raise LiveProtocolError(
            "INVALID_LIVE_EVENT",
            "The live event type is invalid.",
        )


def validate_session_start(
    event: Mapping[str, object],
) -> tuple[str, frozenset[str]]:
    _require_exact_keys(
        event,
        {
            "schemaVersion",
            "sessionId",
            "eventSequence",
            "eventType",
            "metadata",
            "tracks",
            "route",
        },
        optional=("languageBcp47",),
    )
    if event.get("eventType") != "session.start" or _event_sequence(event) != 0:
        raise LiveProtocolError(
            "INVALID_SESSION_START",
            "A new live session must start at event sequence zero.",
        )
    if event.get("route") != "server_live":
        raise LiveProtocolError(
            "INVALID_SESSION_START",
            "The live session route is invalid.",
        )
    session_id = event_session_id(event)
    metadata = event.get("metadata")
    if not isinstance(metadata, dict):
        raise LiveProtocolError(
            "INVALID_SESSION_START",
            "The live session metadata is invalid.",
        )
    metadata_keys = {
        "sessionId",
        "mode",
        "origin",
        "triggerMode",
        "startedAtUtc",
        "utcOffsetMinutesAtStart",
        "localeHintBcp47",
        "countryCodeHint",
        "preferredLanguagesBcp47",
        "appVersion",
        "platform",
        "privacyPolicyVersion",
        "retentionExpiresAtUtc",
    }
    _require_exact_keys(metadata, metadata_keys)
    locale_hint = metadata.get("localeHintBcp47")
    country_hint = metadata.get("countryCodeHint")
    languages = metadata.get("preferredLanguagesBcp47")
    utc_offset = metadata.get("utcOffsetMinutesAtStart")
    if (
        metadata.get("sessionId") != session_id
        or metadata.get("mode") not in {"dictation", "meeting"}
        or metadata.get("origin") != "live_capture"
        or metadata.get("triggerMode") not in {"push_to_talk", "toggle"}
        or not _utc_datetime(metadata.get("startedAtUtc"))
        or (
            utc_offset is not None
            and (not _signed_int(utc_offset) or not -840 <= utc_offset <= 840)
        )
        or not _optional_pattern(locale_hint, _BCP47_HINT, maximum=35)
        or not _optional_pattern(country_hint, _COUNTRY_CODE, maximum=2)
        or not isinstance(languages, list)
        or len(languages) > 8
        or any(
            not _bounded_pattern(language, _BCP47_HINT, maximum=35)
            for language in languages
        )
        or not _bounded_text(metadata.get("appVersion"), maximum=64)
        or not _bounded_text(metadata.get("platform"), maximum=64)
        or not _bounded_text(metadata.get("privacyPolicyVersion"), maximum=128)
        or (
            metadata.get("retentionExpiresAtUtc") is not None
            and not _utc_datetime(metadata.get("retentionExpiresAtUtc"))
        )
    ):
        raise LiveProtocolError(
            "INVALID_SESSION_START",
            "The live session metadata is invalid.",
        )
    tracks = event.get("tracks")
    if (
        not isinstance(tracks, list)
        or not tracks
        or len(tracks) > MAX_TRACKS_PER_SESSION
    ):
        raise LiveProtocolError(
            "INVALID_SESSION_TRACKS",
            "The live session tracks are invalid.",
        )
    track_ids: list[str] = []
    for track in tracks:
        if not isinstance(track, dict):
            raise LiveProtocolError(
                "INVALID_SESSION_TRACKS",
                "The live session track is invalid.",
            )
        _require_exact_keys(
            track,
            {
                "trackId",
                "source",
                "deviceId",
                "originalSampleRateHz",
                "originalChannels",
            },
        )
        track_id = track.get("trackId")
        source = track.get("source")
        device_id = track.get("deviceId")
        original_channels = track.get("originalChannels")
        if (
            not isinstance(track_id, str)
            or _TRACK_IDENTIFIER.fullmatch(track_id) is None
            or not isinstance(source, dict)
            or set(source) != {"kind", "source"}
            or source.get("kind") != "captured"
            or source.get("source") not in {"microphone", "system_loopback"}
            or (device_id is not None and not _bounded_text(device_id, maximum=128))
            or not _positive_int(track.get("originalSampleRateHz"))
            or not _positive_int(original_channels)
            or original_channels > 64
        ):
            raise LiveProtocolError(
                "INVALID_SESSION_TRACKS",
                "The live session track identity or source is invalid.",
            )
        track_ids.append(track_id)
    if len(set(track_ids)) != len(track_ids):
        raise LiveProtocolError(
            "INVALID_SESSION_TRACKS",
            "The live session track identities must be unique.",
        )
    if "languageBcp47" in event and (
        not _bounded_pattern(event["languageBcp47"], _BCP47_HINT, maximum=35)
        or metadata["mode"] != "dictation"
        or len(tracks) != 1
        or tracks[0]["source"]["source"] != "microphone"
    ):
        raise LiveProtocolError(
            "INVALID_SESSION_START",
            "Live inference requires one microphone and a fixed language.",
        )
    return session_id, frozenset(track_ids)


def validate_audio_chunk(
    event: Mapping[str, object],
) -> PendingAudioChunk:
    _require_exact_keys(
        event,
        {
            "schemaVersion",
            "sessionId",
            "eventSequence",
            "eventType",
            "replayKey",
            "contentIdentity",
            "audioCodec",
            "sampleRateHz",
            "channels",
            "binaryFollows",
        },
    )
    if (
        event.get("eventType") != "audio.chunk"
        or event.get("audioCodec") != "pcm_s16le"
        or not _positive_int(event.get("sampleRateHz"))
        or event["sampleRateHz"] != 16_000
        or not _positive_int(event.get("channels"))
        or event["channels"] != 1
        or event.get("binaryFollows") is not True
    ):
        raise LiveProtocolError(
            "INVALID_AUDIO_CHUNK",
            "The audio chunk encoding contract is invalid.",
        )
    session_id = event_session_id(event)
    replay = event.get("replayKey")
    content = event.get("contentIdentity")
    if not isinstance(replay, dict) or not isinstance(content, dict):
        raise LiveProtocolError(
            "INVALID_AUDIO_CHUNK",
            "The audio chunk identity is invalid.",
        )
    _require_exact_keys(
        replay,
        {"schemaVersion", "sessionId", "trackId", "sequenceStart", "sequenceEnd"},
    )
    _require_exact_keys(content, {"sha256", "byteLength"})
    track_id = replay.get("trackId")
    sequence_start = replay.get("sequenceStart")
    sequence_end = replay.get("sequenceEnd")
    if (
        not _positive_int(replay.get("schemaVersion"))
        or replay["schemaVersion"] != 1
        or replay.get("sessionId") != session_id
        or not isinstance(track_id, str)
        or _TRACK_IDENTIFIER.fullmatch(track_id) is None
        or not _non_negative_int(sequence_start)
        or not _non_negative_int(sequence_end)
        or sequence_end < sequence_start
    ):
        raise LiveProtocolError(
            "INVALID_AUDIO_CHUNK",
            "The audio chunk replay identity is invalid.",
        )
    content_sha256 = content.get("sha256")
    byte_length = content.get("byteLength")
    if (
        not isinstance(content_sha256, str)
        or _SHA256.fullmatch(content_sha256) is None
        or not _positive_int(byte_length)
        or byte_length > MAX_BINARY_MESSAGE_BYTES
    ):
        raise LiveProtocolError(
            "INVALID_AUDIO_CHUNK",
            "The audio chunk content identity is invalid.",
        )
    return PendingAudioChunk(
        event_identity(event),
        ReplayKey(session_id, track_id, sequence_start, sequence_end),
        ContentIdentity(content_sha256, byte_length),
    )


def validate_audio_gap(event: Mapping[str, object]) -> tuple[str, str]:
    _require_exact_keys(
        event,
        {"schemaVersion", "sessionId", "eventSequence", "eventType", "gap"},
    )
    if event.get("eventType") != "audio.gap":
        raise LiveProtocolError("INVALID_AUDIO_GAP", "The audio gap event is invalid.")
    session_id = event_session_id(event)
    gap = event.get("gap")
    if not isinstance(gap, dict):
        raise LiveProtocolError("INVALID_AUDIO_GAP", "The audio gap is invalid.")
    _require_exact_keys(
        gap,
        {
            "sessionId",
            "trackId",
            "startMs",
            "durationMs",
            "sourcePositionFrames",
            "droppedFrames",
            "cause",
            "generation",
        },
    )
    track_id = gap.get("trackId")
    if (
        gap.get("sessionId") != session_id
        or not isinstance(track_id, str)
        or _TRACK_IDENTIFIER.fullmatch(track_id) is None
        or not _non_negative_int(gap.get("startMs"))
        or not _positive_int(gap.get("durationMs"))
        or not _non_negative_int(gap.get("sourcePositionFrames"))
        or not _positive_int(gap.get("droppedFrames"))
        or gap.get("cause") not in _GAP_CAUSES
        or not _non_negative_int(gap.get("generation"))
    ):
        raise LiveProtocolError("INVALID_AUDIO_GAP", "The audio gap is invalid.")
    return session_id, track_id


def validate_ping(event: Mapping[str, object]) -> tuple[str, str]:
    _require_exact_keys(
        event,
        {"schemaVersion", "sessionId", "eventSequence", "eventType", "nonce"},
    )
    nonce = event.get("nonce")
    if (
        event.get("eventType") != "ping"
        or not isinstance(nonce, str)
        or not 1 <= len(nonce) <= 128
        or not nonce.isprintable()
    ):
        raise LiveProtocolError("INVALID_PING", "The live ping event is invalid.")
    return event_session_id(event), nonce


def validate_cancel(event: Mapping[str, object]) -> str:
    _require_exact_keys(
        event,
        {"schemaVersion", "sessionId", "eventSequence", "eventType", "reason"},
    )
    reason = event.get("reason")
    if (
        event.get("eventType") != "session.cancel"
        or not isinstance(reason, str)
        or not 1 <= len(reason) <= 512
        or not reason.isprintable()
    ):
        raise LiveProtocolError(
            "INVALID_SESSION_CANCEL",
            "The live session cancellation is invalid.",
        )
    return event_session_id(event)


def validate_finish(event: Mapping[str, object]) -> tuple[str, int]:
    _require_exact_keys(
        event,
        {
            "schemaVersion",
            "sessionId",
            "eventSequence",
            "eventType",
            "lastAudioEventSequence",
        },
        optional=("captureManifestSha256",),
    )
    if "captureManifestSha256" in event and not _bounded_pattern(
        event["captureManifestSha256"], _SHA256, maximum=64
    ):
        raise LiveProtocolError(
            "INVALID_SESSION_FINISH", "The capture manifest hash is invalid."
        )
    last_audio_sequence = event.get("lastAudioEventSequence")
    if event.get("eventType") != "session.finish" or not _non_negative_int(
        last_audio_sequence
    ):
        raise LiveProtocolError(
            "INVALID_SESSION_FINISH",
            "The live session finish event is invalid.",
        )
    return event_session_id(event), last_audio_sequence


def event_session_id(event: Mapping[str, object]) -> str:
    session_id = event.get("sessionId")
    if not isinstance(session_id, str) or _IDENTIFIER.fullmatch(session_id) is None:
        raise LiveProtocolError(
            "INVALID_SESSION_ID",
            "The live session identity is invalid.",
        )
    return session_id


def _event_sequence(event: Mapping[str, object]) -> int:
    sequence = event.get("eventSequence")
    if not _non_negative_int(sequence):
        raise LiveProtocolError(
            "INVALID_EVENT_SEQUENCE",
            "The live event sequence is invalid.",
        )
    return sequence


def event_identity(event: Mapping[str, object]) -> EventIdentity:
    canonical = json.dumps(
        event,
        ensure_ascii=True,
        separators=(",", ":"),
        sort_keys=True,
    ).encode("ascii")
    return EventIdentity(_event_sequence(event), hashlib.sha256(canonical).hexdigest())


def _require_exact_keys(
    value: Mapping[str, object],
    expected: set[str],
    *,
    optional: tuple[str, ...] = (),
) -> None:
    if set(value).difference(optional) != expected:
        raise LiveProtocolError(
            "INVALID_LIVE_EVENT",
            "The live event properties don't match the protocol contract.",
        )


def _non_negative_int(value: object) -> bool:
    return not isinstance(value, bool) and isinstance(value, int) and value >= 0


def _positive_int(value: object) -> bool:
    return not isinstance(value, bool) and isinstance(value, int) and value > 0


def _signed_int(value: object) -> bool:
    return not isinstance(value, bool) and isinstance(value, int)


def _bounded_text(value: object, *, maximum: int) -> bool:
    return isinstance(value, str) and 1 <= len(value) <= maximum and value.isprintable()


def _bounded_pattern(
    value: object,
    pattern: re.Pattern[str],
    *,
    maximum: int,
) -> bool:
    return (
        _bounded_text(value, maximum=maximum) and pattern.fullmatch(value) is not None
    )


def _optional_pattern(
    value: object,
    pattern: re.Pattern[str],
    *,
    maximum: int,
) -> bool:
    return value is None or _bounded_pattern(value, pattern, maximum=maximum)


def _utc_datetime(value: object) -> bool:
    if not isinstance(value, str) or not value.endswith("Z"):
        return False
    try:
        parsed = datetime.fromisoformat(value.removesuffix("Z") + "+00:00")
    except ValueError:
        return False
    return parsed.tzinfo is not None and parsed.utcoffset() is not None

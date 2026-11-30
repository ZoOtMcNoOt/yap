"""Prepare the shipped recording and its captured desktop evidence for the demo."""

import hashlib
import io
import json
import platform
import time
import wave
from pathlib import Path

DEMO_DIR = Path(__file__).resolve().parent
CATALOG_REVISION = hashlib.sha256(b"yap-demo-server-no-asr-runtime").hexdigest()


def prepare_recording(session_id: str) -> tuple[dict, bytes]:
    manifest = json.loads((DEMO_DIR / "2086-149220-0033.capture.json").read_bytes())
    source = manifest["source"]
    path = DEMO_DIR.parent / "server/tests/fixtures/asr" / "2086-149220-0033.wav"
    wav = path.read_bytes()
    if hashlib.sha256(wav).hexdigest() != source["sha256"]:
        raise ValueError("The demo WAV differs from the desktop capture")
    with wave.open(io.BytesIO(wav)) as reader:
        sample_rate = reader.getframerate()
        channels = reader.getnchannels()
        pcm = reader.readframes(reader.getnframes())
    (chunk,) = manifest["chunks"]
    if hashlib.sha256(pcm).hexdigest() != chunk["contentIdentity"]["sha256"]:
        raise ValueError("The demo PCM differs from the desktop capture")

    manifest["sessionId"] = session_id
    chunk["replayKey"]["sessionId"] = session_id
    manifest_bytes = json.dumps(
        manifest, separators=(",", ":"), ensure_ascii=False
    ).encode()
    now = time.time()
    return {
        "displayName": f"Demo loop: LibriSpeech {path.stem}",
        "metadata": {
            "sessionId": session_id,
            "mode": "meeting",
            "origin": "imported_file",
            "triggerMode": "toggle",
            "startedAtUtc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(now)),
            "utcOffsetMinutesAtStart": 0,
            "localeHintBcp47": "en-US",
            "countryCodeHint": "US",
            "preferredLanguagesBcp47": ["en-US"],
            "appVersion": "0.1.0",
            "platform": "macos"
            if platform.system() == "Darwin"
            else platform.system().lower(),
            "privacyPolicyVersion": "development-only",
            "retentionExpiresAtUtc": time.strftime(
                "%Y-%m-%dT%H:%M:%SZ", time.gmtime(now + 7 * 86400)
            ),
        },
        "languageDecision": manifest["languageDecision"],
        "asrCatalogRevision": CATALOG_REVISION,
        "tracks": [
            {
                "trackId": chunk["replayKey"]["trackId"],
                "source": {"kind": "imported", "provenance": "unknown"},
                "deviceId": None,
                "originalSampleRateHz": sample_rate,
                "originalChannels": channels,
            }
        ],
        "route": "server_batch",
        "captureManifest": {
            "schemaVersion": manifest["schemaVersion"],
            "sessionId": session_id,
            "sha256": hashlib.sha256(manifest_bytes).hexdigest(),
            "byteLength": len(manifest_bytes),
        },
        "preprocessingEvidence": manifest["preprocessing"],
        "chunks": manifest["chunks"],
    }, pcm

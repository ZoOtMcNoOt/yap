"""Bounded, single-owner PCM framing for one authenticated dictation."""

from __future__ import annotations

from dataclasses import dataclass
import threading

from yap_server.alignment_contract import (
    AlignmentUnavailableReason,
    unavailable_alignment,
)
from yap_server.live.events import (
    LiveProtocolError,
    MAX_BINARY_MESSAGE_BYTES,
    PendingAudioChunk,
)
from yap_server.live.nemo import LiveBusy, NemoConnection, NemoProvider
from yap_server.pools.nemotron_nemo_protocol import LIVE_FRAME_BYTES, LIVE_MAX_FRAMES

_MAX_BUFFER = 2 * MAX_BINARY_MESSAGE_BYTES
_MAX_PCM = LIVE_FRAME_BYTES * LIVE_MAX_FRAMES
_INPUT_TIMEOUT = 35.0


@dataclass(frozen=True, slots=True)
class Update:
    revision: int = 0
    text: str = ""
    final: bool = False
    error: str | None = None


class Recognition:
    """One bounded byte buffer and a coalesced projection. No provider I/O on the reader."""

    def __init__(self, provider: NemoProvider, language: str):
        self.provider = provider
        self.language = language
        self.manifest: str | None = None
        self._accepted_bytes = 0
        self._buffer = bytearray()
        self._condition = threading.Condition()
        self._cancelled = False
        self._connection: NemoConnection | None = None
        self._update = Update()
        self.thread = threading.Thread(
            target=self._run, name="yap-live-recognition", daemon=False
        )

    def check(self, chunk: PendingAudioChunk) -> None:
        length = chunk.content.byte_length
        if (
            self.manifest is not None
            or chunk.key.start * 2 != self._accepted_bytes
            or length != 2 * (chunk.key.end - chunk.key.start + 1)
        ):
            raise LiveProtocolError(
                "INVALID_LIVE_PCM", "Expected contiguous mono PCM16 samples."
            )
        if self._accepted_bytes + length > _MAX_PCM:
            raise LiveProtocolError(
                "LIVE_AUDIO_LIMIT", "The live dictation reached its audio limit."
            )

    def append(self, payload: bytes) -> None:
        with self._condition:
            if len(self._buffer) + len(payload) > _MAX_BUFFER:
                raise LiveProtocolError(
                    "LIVE_CAPACITY_EXCEEDED", "Live inference is falling behind."
                )
            self._buffer.extend(payload)
            self._accepted_bytes += len(payload)
            self._condition.notify()

    def finish(self, manifest: str | None) -> None:
        with self._condition:
            if self.manifest is not None or not self._accepted_bytes or not manifest:
                raise LiveProtocolError(
                    "INVALID_SESSION_FINISH",
                    "Live dictation requires audio and a capture manifest.",
                )
            self.manifest = manifest
            self._condition.notify()

    def cancel(self) -> None:
        with self._condition:
            self._cancelled = True
            self._buffer.clear()
            connection = self._connection
            self._condition.notify()
        if connection is not None:
            connection.interrupt()

    def poll(self) -> Update:
        with self._condition:
            return self._update

    def _next(self) -> tuple[bytes, bool] | None:
        # Keep one complete frame until the next sample proves it is nonterminal.
        with self._condition:
            if not self._condition.wait_for(
                lambda: (
                    self._cancelled
                    or self.manifest is not None
                    or len(self._buffer) > LIVE_FRAME_BYTES
                ),
                timeout=_INPUT_TIMEOUT,
            ):
                raise TimeoutError("live input stalled")
            if self._cancelled:
                return None
            data = bytes(self._buffer[:LIVE_FRAME_BYTES])
            del self._buffer[:LIVE_FRAME_BYTES]
            return data, self.manifest is not None and not self._buffer

    def _run(self) -> None:
        try:
            frame = self._next()
            if frame is None:
                return
            with self.provider.open(self.language) as connection:
                while frame is not None:
                    with self._condition:
                        if self._cancelled:
                            return
                        self._connection = connection
                    final = frame[1]
                    text = connection.step(*frame)
                    del frame
                    with self._condition:
                        if self._cancelled:
                            return
                        if final or text != self._update.text:
                            self._update = Update(
                                self._update.revision + 1, text, final
                            )
                    if final:
                        return
                    frame = self._next()
        except LiveBusy:
            self._fail("LIVE_CAPACITY_EXCEEDED")
        except Exception:
            self._fail("LIVE_ASR_UNAVAILABLE")
        finally:
            with self._condition:
                self._connection = None
                self._buffer.clear()

    def _fail(self, code: str) -> None:
        with self._condition:
            if not self._cancelled:
                self._update = Update(error=code)

    def result(self, session_id: str, created: str, text: str) -> dict[str, object]:
        alignment = unavailable_alignment(
            AlignmentUnavailableReason.PROVIDER_UNSUPPORTED
        )
        words = alignment.pop("alignedWords")
        return {
            "sessionId": session_id,
            "revision": 1,
            "authority": "server_authoritative",
            "createdAtUtc": created,
            "captureManifestSha256": self.manifest,
            "previousResultSha256": None,
            "status": "complete",
            "language": {"languageBcp47": self.language, "confidence": None},
            "transcript": text,
            "alignedWords": words,
            "alignment": alignment,
            "modelProvenance": [
                {
                    "modelId": self.provider.lock.model_id,
                    "revision": self.provider.lock.model_revision,
                    "calibrationRevision": "asr-not-applicable",
                }
            ],
        }

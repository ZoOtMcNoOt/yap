from __future__ import annotations

from collections.abc import Callable, Iterator, Sequence, Set
from contextlib import contextmanager
from dataclasses import dataclass, field
import queue
import threading
import time
from typing import Protocol


class NemoStreamCancelled(RuntimeError):
    """One admitted stream was cancelled without affecting its siblings."""


class NemoStreamCapacityExceeded(RuntimeError):
    """The bounded runtime has no admission slot for another stream."""


class NemoStreamProtocolError(RuntimeError):
    """One stream violated the framing contract without poisoning its siblings."""


class NemoStreamRuntimeFenced(RuntimeError):
    """The shared pipeline cannot safely admit more streams until restart."""


class StreamingFrame(Protocol):
    stream_id: int
    is_last: bool


class StreamingStepOutput(Protocol):
    stream_id: int
    final_transcript: str
    partial_transcript: str


class CacheAwarePipeline(Protocol):
    def transcribe_step(
        self,
        requests: list[StreamingFrame],
    ) -> Sequence[StreamingStepOutput]: ...


StreamFactory = Callable[[bytes, str, int], Iterator[list[StreamingFrame]]]
ReleaseStream = Callable[[int], None]


@dataclass(frozen=True, slots=True)
class ScheduledTranscript:
    raw_transcript: str
    inference_ms: int
    inference_steps: int
    max_batch_size: int
    queue_ms: int
    total_ms: int


class LiveStream:
    """One synchronous producer, one scheduler. An idle stream never blocks a batch."""

    def __init__(self, stream_id: int, wake: threading.Event) -> None:
        self.stream_id = stream_id
        self._wake = wake
        self._condition = threading.Condition()
        self._frame: StreamingFrame | None = None
        self._reply: str | None = None
        self._closed = False
        self._error: BaseException | None = None

    def step(self, frame: StreamingFrame) -> str:
        with self._condition:
            if self._closed:
                raise self._error or NemoStreamProtocolError("live stream ended")
            self._reply = None
            self._frame = frame
            self._wake.set()
            self._condition.wait_for(lambda: self._closed or self._reply is not None)
            if self._error is not None:
                raise self._error
            assert self._reply is not None
            return self._reply

    def _take(self) -> StreamingFrame | None:
        with self._condition:
            frame, self._frame = self._frame, None
            return frame

    def _respond(
        self, text: str, *, closed: bool = False, error: BaseException | None = None
    ) -> None:
        with self._condition:
            self._closed = closed
            self._error = error
            self._reply = text
            self._condition.notify_all()


@dataclass(slots=True)
class _StreamTask:
    stream_id: int
    frames: Iterator[list[StreamingFrame]]
    cancelled: Callable[[], bool]
    admitted_at: float
    live: LiveStream | None = None
    done: threading.Event = field(default_factory=threading.Event)
    transcript_parts: list[str] = field(default_factory=list)
    inference_ms: float = 0.0
    inference_steps: int = 0
    max_batch_size: int = 0
    started_at: float | None = None
    result: ScheduledTranscript | None = None
    error: BaseException | None = None

    def next_frame(self) -> StreamingFrame | None:
        """Framing errors belong to the input stream, before shared dispatch."""
        if self.live is not None:
            frame = self.live._take()
            if frame is None:
                return None
        else:
            try:
                group = next(self.frames)
            except StopIteration as error:
                raise NemoStreamProtocolError(
                    "NeMo stream ended without a terminal frame"
                ) from error
            except Exception as error:
                raise NemoStreamProtocolError("NeMo stream framing failed") from error
            if not isinstance(group, list) or len(group) != 1:
                raise NemoStreamProtocolError("NeMo expected one frame per stream")
            frame = group[0]
        identity = getattr(frame, "stream_id", None)
        if (
            type(identity) is not int
            or identity != self.stream_id
            or not isinstance(getattr(frame, "is_last", None), bool)
        ):
            raise NemoStreamProtocolError(
                "NeMo stream factory returned an invalid frame"
            )
        return frame

    def transcript(self, completed_at: float) -> ScheduledTranscript:
        started_at = (
            self.started_at if self.started_at is not None else self.admitted_at
        )
        return ScheduledTranscript(
            raw_transcript="".join(self.transcript_parts),
            inference_ms=round(self.inference_ms),
            inference_steps=self.inference_steps,
            max_batch_size=self.max_batch_size,
            queue_ms=round((started_at - self.admitted_at) * 1_000),
            total_ms=round((completed_at - self.admitted_at) * 1_000),
        )


def _batch_transcripts(
    requested: Set[int], outputs: Sequence[StreamingStepOutput]
) -> dict[int, tuple[str, str]]:
    """Only a permutation of the dispatched identities may update stream state."""
    transcripts: dict[int, tuple[str, str]] = {}
    for output in outputs:
        identity = output.stream_id
        if (
            type(identity) is not int
            or identity not in requested
            or identity in transcripts
        ):
            raise NemoStreamRuntimeFenced(
                "NeMo pipeline returned an unexpected stream identity"
            )
        text = output.final_transcript
        partial = output.partial_transcript
        if not isinstance(text, str) or not isinstance(partial, str):
            raise NemoStreamRuntimeFenced(
                "NeMo pipeline returned a non-text transcript"
            )
        transcripts[identity] = text, partial
    if len(transcripts) != len(requested):
        raise NemoStreamRuntimeFenced("NeMo pipeline omitted a stream")
    return transcripts


class NemoStreamScheduler:
    """Single-owner scheduler for bounded cache-aware NeMo streams.

    All pipeline mutation and GPU dispatch happens on one thread. Callers may
    submit concurrently, but they never touch another stream's decoder state,
    feature buffer, or encoder-cache slot.
    """

    def __init__(
        self,
        *,
        pipeline: CacheAwarePipeline,
        stream_factory: StreamFactory,
        release_stream: ReleaseStream,
        max_streams: int,
        batch_window_seconds: float = 0.002,
        shutdown_timeout_seconds: float = 10.0,
    ) -> None:
        if type(max_streams) is not int or not 1 <= max_streams <= 64:
            raise ValueError("NeMo stream capacity must be between 1 and 64")
        if not 0 <= batch_window_seconds <= 0.1:
            raise ValueError("NeMo batch window is outside the bounded range")
        if shutdown_timeout_seconds <= 0:
            raise ValueError("NeMo shutdown timeout must be positive")
        self._pipeline = pipeline
        self._stream_factory = stream_factory
        self._release_stream = release_stream
        self._max_streams = max_streams
        self._batch_window_seconds = batch_window_seconds
        self._shutdown_timeout_seconds = shutdown_timeout_seconds
        self._admission = threading.BoundedSemaphore(max_streams)
        self._wake = threading.Event()
        self._pending: queue.Queue[_StreamTask] = queue.Queue(maxsize=max_streams)
        self._shutdown = threading.Event()
        self._closed = threading.Event()
        self._close_lock = threading.Lock()
        self._state_lock = threading.Lock()
        self._next_stream_id = 1
        self._fatal_error: BaseException | None = None
        self._thread = threading.Thread(
            target=self._run,
            name="yap-nemo-stream-scheduler",
            daemon=True,
        )
        self._thread.start()

    @contextmanager
    def _slot(self) -> Iterator[int]:
        if not self._admission.acquire(blocking=False):
            raise NemoStreamCapacityExceeded("NeMo stream admission is full")
        try:
            with self._state_lock:
                self._raise_if_unavailable_locked()
                identity = self._next_stream_id
                self._next_stream_id += 1
            yield identity
        finally:
            self._admission.release()

    def _submit(self, task: _StreamTask) -> None:
        # Closing and enqueueing share a lock. Every admitted task owns one slot.
        with self._state_lock:
            self._raise_if_unavailable_locked()
            self._pending.put_nowait(task)
            self._wake.set()

    @contextmanager
    def live_stream(
        self, *, cancelled: Callable[[], bool] = lambda: False
    ) -> Iterator[LiveStream]:
        with self._slot() as identity:
            stream = LiveStream(identity, self._wake)
            stop = threading.Event()
            task = _StreamTask(
                identity,
                iter(()),
                lambda: stop.is_set() or cancelled(),
                time.monotonic(),
                live=stream,
            )
            self._submit(task)
            try:
                yield stream
            finally:
                stop.set()
                self._wake.set()
                task.done.wait()
                if isinstance(task.error, NemoStreamRuntimeFenced):
                    raise task.error

    def transcribe(
        self,
        *,
        pcm_bytes: bytes,
        language: str,
        cancelled: Callable[[], bool] | None = None,
    ) -> ScheduledTranscript:
        cancellation = (lambda: False) if cancelled is None else cancelled
        with self._slot() as stream_id:
            admitted_at = time.monotonic()
            if self._cancellation_requested(cancellation):
                raise NemoStreamCancelled("NeMo stream was cancelled before admission")
            try:
                frames = self._stream_factory(pcm_bytes, language, stream_id)
            except Exception as error:
                raise NemoStreamProtocolError(
                    "NeMo stream framing could not be initialized"
                ) from error
            task = _StreamTask(stream_id, frames, cancellation, admitted_at)
            self._submit(task)
            task.done.wait()
            if task.error is not None:
                raise task.error
            if task.result is None:
                raise NemoStreamRuntimeFenced("NeMo stream completed without a result")
            return task.result

    def close(self) -> None:
        with self._close_lock:
            if self._closed.is_set():
                return
            with self._state_lock:
                self._shutdown.set()
            self._thread.join(timeout=self._shutdown_timeout_seconds)
            if self._thread.is_alive():
                raise NemoStreamRuntimeFenced(
                    "NeMo scheduler did not acknowledge shutdown in time"
                )
            self._closed.set()

    def _raise_if_unavailable_locked(self) -> None:
        if self._fatal_error is not None:
            raise NemoStreamRuntimeFenced(
                "NeMo stream runtime is fenced after a pipeline failure"
            ) from self._fatal_error
        if self._shutdown.is_set():
            raise NemoStreamRuntimeFenced("NeMo stream runtime is closed")

    @staticmethod
    def _cancellation_requested(cancelled: Callable[[], bool]) -> bool:
        try:
            return bool(cancelled())
        except BaseException:
            return True

    @staticmethod
    def _fenced_error(message: str, cause: BaseException) -> NemoStreamRuntimeFenced:
        error = NemoStreamRuntimeFenced(message)
        error.__cause__ = cause
        return error

    def _record_fatal_error(self, error: BaseException) -> None:
        with self._state_lock:
            if self._fatal_error is None:
                self._fatal_error = error
            self._shutdown.set()

    def _run(self) -> None:
        active: dict[int, _StreamTask] = {}
        try:
            while active or not self._shutdown.is_set():
                self._wake.clear()
                self._admit_tasks(active)
                if active:
                    self._step(active)
        except BaseException as error:
            self._fence_runtime(error, active)
        finally:
            self._drain_pending()

    def _step(self, active: dict[int, _StreamTask]) -> None:
        frames: dict[int, StreamingFrame] = {}
        for task in tuple(active.values()):
            if self._cancel_if_requested(task, active):
                continue
            try:
                frame = task.next_frame()
                if frame is not None:
                    frames[task.stream_id] = frame
            except NemoStreamProtocolError as error:
                self._finish(task, active, error)

        # Framing a sibling can take time. Recheck every stream before GPU work.
        for identity in tuple(frames):
            task = active[identity]
            if self._cancel_if_requested(task, active):
                del frames[identity]
        if not frames:
            if active:
                self._wake.wait(0.05)
            return

        started = time.monotonic()
        outputs = self._pipeline.transcribe_step(list(frames.values()))
        elapsed_ms = (time.monotonic() - started) * 1_000
        transcripts = _batch_transcripts(frames.keys(), outputs)
        for identity, frame in frames.items():
            task = active[identity]
            if task.started_at is None:
                task.started_at = started
            task.inference_ms += elapsed_ms
            task.inference_steps += 1
            task.max_batch_size = max(task.max_batch_size, len(frames))
            text, partial = transcripts[identity]
            if text:
                task.transcript_parts.append(text)
            if frame.is_last:
                self._finish(task, active)
            elif not self._cancel_if_requested(task, active) and task.live is not None:
                stable = "".join(task.transcript_parts)
                task.live._respond(" ".join(filter(None, (stable, partial))))

    def _admit_tasks(self, active: dict[int, _StreamTask]) -> None:
        available = self._max_streams - len(active)
        if available <= 0:
            return
        opened_batch_window = False
        if not active:
            try:
                first = self._pending.get(timeout=0.05)
            except queue.Empty:
                return
            active[first.stream_id] = first
            available -= 1
            opened_batch_window = True
        deadline = time.monotonic() + self._batch_window_seconds
        while available > 0:
            timeout = (
                max(0.0, deadline - time.monotonic()) if opened_batch_window else 0.0
            )
            try:
                task = self._pending.get(timeout=timeout)
            except queue.Empty:
                break
            active[task.stream_id] = task
            available -= 1

    def _cancelled(self, task: _StreamTask) -> bool:
        return self._shutdown.is_set() or self._cancellation_requested(task.cancelled)

    def _cancel_if_requested(
        self, task: _StreamTask, active: dict[int, _StreamTask]
    ) -> bool:
        if not self._cancelled(task):
            return False
        self._finish(task, active, NemoStreamCancelled("NeMo stream was cancelled"))
        return True

    def _finish(
        self,
        task: _StreamTask,
        active: dict[int, _StreamTask],
        error: BaseException | None = None,
    ) -> None:
        """Remove ownership before cleanup so a failure cannot release twice."""
        del active[task.stream_id]
        try:
            self._release_stream(task.stream_id)
            if error is not None:
                task.error = error
            elif self._cancelled(task):
                task.error = NemoStreamCancelled("NeMo stream was cancelled")
            else:
                task.result = task.transcript(time.monotonic())
        except BaseException as cause:
            self._record_fatal_error(cause)
            task.error = self._fenced_error(
                "NeMo stream cleanup failed; runtime fenced", cause
            )
            raise task.error
        finally:
            if task.live is not None:
                task.live._respond(
                    task.result.raw_transcript if task.result else "",
                    closed=True,
                    error=task.error,
                )
            task.done.set()

    def _fence_runtime(
        self,
        error: BaseException,
        active: dict[int, _StreamTask],
    ) -> None:
        self._record_fatal_error(error)
        for task in tuple(active.values()):
            failure = self._fenced_error(
                "NeMo stream pipeline failed; runtime fenced", error
            )
            try:
                self._finish(task, active, failure)
            except NemoStreamRuntimeFenced:
                # The failed release has already notified its caller. Drain siblings.
                continue

    def _drain_pending(self) -> None:
        while True:
            try:
                task = self._pending.get_nowait()
            except queue.Empty:
                return
            task.error = NemoStreamRuntimeFenced("NeMo stream runtime stopped")
            if task.live is not None:
                task.live._respond(
                    task.result.raw_transcript if task.result else "",
                    closed=True,
                    error=task.error,
                )
            task.done.set()

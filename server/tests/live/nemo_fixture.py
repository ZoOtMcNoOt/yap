"""Resident service, transport and scheduler with synthetic NeMo frames and text."""

from __future__ import annotations

from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from types import SimpleNamespace
import tempfile
import threading

from yap_server.pools.model_lock import load_model_pool_lock
from yap_server.pools.nemo_stream_scheduler import NemoStreamScheduler
from yap_server.pools.nemotron_nemo_pipeline import NemotronNemoPipeline
from yap_server.pools.nemotron_nemo_service import (
    NemotronNemoApplication,
    _NemotronNemoHttpServer,
)
from yap_server.pools.nemotron_nemo_streaming import NemotronNemoStreamingEngine

FRAME = 17920
KEY = "fixture-private-key"
LOCK = load_model_pool_lock(
    Path(__file__).resolve().parents[2] / "nemotron-nemo-serving.lock.json"
)


@dataclass(frozen=True)
class Frame:
    samples: bytes
    stream_id: int
    options: str | None
    is_first: bool = True
    is_last: bool = True


class Pipeline(NemotronNemoPipeline):
    def __init__(self):
        self.frames = []
        self.released = []
        self.entered = threading.Event()
        self.queued = threading.Event()
        self.resume = threading.Event()
        self.resume.set()
        self._scheduler = NemoStreamScheduler(
            pipeline=self,
            stream_factory=self._stream_factory,
            release_stream=self.released.append,
            max_streams=8,
        )

    def _stream_factory(self, pcm_bytes, language, stream_id):
        if stream_id == 2:
            self.queued.set()
        yield [Frame(pcm_bytes, stream_id, language)]

    def transcribe_step(self, frames):
        self.frames.extend(frames)
        self.entered.set()
        if not self.resume.wait(3):
            raise TimeoutError()
        return [
            SimpleNamespace(
                stream_id=f.stream_id,
                final_transcript="hello world<en-US>" if f.is_last else "",
                partial_transcript="hello" if not f.is_last else "",
            )
            for f in frames
        ]

    def close(self):
        self.resume.set()
        self._scheduler.close()


class Engine(NemotronNemoStreamingEngine):
    def __init__(self):
        self._runtime = Pipeline()
        self._closed = False
        self._lock = LOCK
        self._fixed_locales = ("en-US",)
        self._prompt_locales = ("auto", "en-US")
        self._versions = dict(LOCK.runtime_overlay_packages)

    def serving_identity(self):
        from tests.model_pools.test_nemotron_nemo_service import _FakeEngine

        value = _FakeEngine(self._lock).serving_identity()
        value["runtime"]["servingEngineVersion"] = self._versions["nemo_toolkit"]
        return value


@contextmanager
def resident_service():
    engine = Engine()
    try:
        with tempfile.TemporaryDirectory() as temp:
            app = NemotronNemoApplication(
                engine=engine, lock=LOCK, storage_root=Path(temp).resolve()
            )
            with _NemotronNemoHttpServer(
                ("127.0.0.1", 0), application=app, api_key=KEY
            ) as http:
                thread = threading.Thread(target=http.serve_forever, args=(0.02,))
                thread.start()
                try:
                    yield engine, app, f"http://127.0.0.1:{http.server_port}"
                finally:
                    engine._runtime.resume.set()
                    http.shutdown()
                    thread.join(2)
    finally:
        engine._runtime.close()

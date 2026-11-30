import hashlib
from pathlib import Path
import runpy
import unittest

from yap_server.jobs.intake_contract import validate_create_request


class DemoRecordingTests(unittest.TestCase):
    def test_demo_capture_satisfies_server_intake_on_repeated_runs(self) -> None:
        demo = runpy.run_path(
            str(Path(__file__).resolve().parents[3] / "demo/demo_recording.py")
        )
        previous = None
        for session in ("s-first-run", "s-second-run"):
            request, pcm = demo["prepare_recording"](session)
            validate_create_request(
                request, frozenset({"en-US"}), demo["CATALOG_REVISION"]
            )
            (chunk,) = request["chunks"]
            self.assertEqual(chunk["replayKey"]["sessionId"], session)
            self.assertEqual(
                chunk["contentIdentity"]["sha256"], hashlib.sha256(pcm).hexdigest()
            )
            if previous is not None:
                self.assertNotEqual(request["captureManifest"]["sha256"], previous)
            previous = request["captureManifest"]["sha256"]

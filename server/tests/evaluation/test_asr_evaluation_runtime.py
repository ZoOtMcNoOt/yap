from __future__ import annotations

from pathlib import Path
import tomllib
import unittest


SERVER_ROOT = Path(__file__).resolve().parents[2]
RUNTIME_ROOT = SERVER_ROOT / "runtime" / "asr-evaluation"


class AsrEvaluationRuntimeTests(unittest.TestCase):
    def test_scoring_overlay_matches_the_locked_evaluation_extra(self) -> None:
        project = tomllib.loads(
            (SERVER_ROOT / "pyproject.toml").read_text(encoding="utf-8")
        )
        requirements = (RUNTIME_ROOT / "requirements.lock").read_text(
            encoding="utf-8"
        )
        uv_lock = (SERVER_ROOT / "uv.lock").read_text(encoding="utf-8")

        self.assertEqual(
            project["project"]["optional-dependencies"]["evaluation"],
            ["rapidfuzz==3.14.6", "regex==2026.11.25"],
        )
        self.assertIn("rapidfuzz==3.14.6", requirements)
        self.assertIn(
            "96a548979cd939b2c69358a0f5088a408524fbf7454f04bf90939fa971e64310",
            requirements,
        )
        self.assertIn("regex==2026.11.25", requirements)
        self.assertIn(
            "036ae3dd8d501bd3b4daa47b17a2c1e4450b9707bf8e44b0a9b57d25ddd4c1b0",
            requirements,
        )
        for locked_line in requirements.splitlines():
            if "sha256:" in locked_line:
                self.assertIn(locked_line.split("sha256:", 1)[1], uv_lock)

    def test_overlay_keeps_the_worker_unprivileged_and_names_its_function(self) -> None:
        dockerfile = (RUNTIME_ROOT / "Dockerfile").read_text(encoding="utf-8")

        self.assertIn("ARG YAP_ASR_WORKER_IMAGE", dockerfile)
        self.assertIn("--require-hashes", dockerfile)
        self.assertIn("assert sys.version_info[:2] == (3, 12)", dockerfile)
        self.assertIn("WORKDIR /opt/yap-evaluation", dockerfile)
        self.assertIn("USER 10001:10001", dockerfile)
        self.assertIn(
            '"yap_server.evaluation.fleurs_cohere_comparator"',
            dockerfile,
        )
        self.assertNotIn("phase", dockerfile.casefold())

    def test_overlay_notice_marks_the_dependencies_nonproduction(self) -> None:
        notice = (RUNTIME_ROOT / "THIRD_PARTY_NOTICES.md").read_text(
            encoding="utf-8"
        )

        self.assertIn("RapidFuzz 3.14.6", notice)
        self.assertIn("regex 2026.11.25", notice)
        self.assertIn("not part of the desktop application or serving hot path", notice)


if __name__ == "__main__":
    unittest.main()

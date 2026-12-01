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
            ["rapidfuzz==3.14.7", "regex==2026.11.30"],
        )
        self.assertIn("rapidfuzz==3.14.7", requirements)
        self.assertIn(
            "79ce2d95c03af7b7eb188451d24d63ec808c667813ee02c1ae51fba1e17a05b9",
            requirements,
        )
        self.assertIn("regex==2026.11.30", requirements)
        self.assertIn(
            "c5107e3dc89b8cd6797630312abb48a7e1de8b681d3a3781877d26709651f982",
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

        self.assertIn("RapidFuzz 3.14.7", notice)
        self.assertIn("regex 2026.11.30", notice)
        self.assertIn("not part of the desktop application or serving hot path", notice)


if __name__ == "__main__":
    unittest.main()

import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


REPO_ROOT = Path(__file__).resolve().parents[3]
SERVER_LAUNCH = Path("infra/yap-server-node/development-batch-server.sh")


@unittest.skipUnless(
    sys.platform.startswith("linux"), "the stock launcher targets Linux"
)
class DevelopmentBatchServerContractTests(unittest.TestCase):
    def setUp(self) -> None:
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.private = Path(temporary.name)
        self.repo = self.private / "checkout"
        self.launcher = self.repo / SERVER_LAUNCH
        self.launcher.parent.mkdir(parents=True)
        self.launcher.write_bytes((REPO_ROOT / SERVER_LAUNCH).read_bytes())
        self.launcher.chmod(0o700)
        self.server = self.repo / "server"
        self.server.mkdir()
        for name in (
            "asr-capabilities.lock.json",
            "cohere-vllm-serving.lock.json",
            "lid-component.lock.json",
            "meeting-transcription-runtime.lock.json",
            "nemotron-nemo-serving.lock.json",
            "tiron-candidate-asr-capabilities.lock.json",
        ):
            (self.server / name).touch()
        (self.repo / ".gitignore").write_text("server/.venv/\n")
        self.git("init", "--quiet")
        self.git("add", ".")
        self.git(
            "-c",
            "user.name=Fixture",
            "-c",
            "user.email=fixture@example.invalid",
            "-c",
            "commit.gpgsign=false",
            "commit",
            "--quiet",
            "-m",
            "checked fixture",
        )
        self.head = self.git("rev-parse", "HEAD")
        self.model = self.private / "model"
        self.model.mkdir()
        self.storage = self.private / "jobs"
        self.synced = self.private / "sync-arguments"
        self.sync_env = self.private / "sync-environment"
        self.launched = self.private / "server-arguments"
        self.server_env = self.private / "server-environment"
        self.python = self.private / "server-python"
        self.python.write_text("""#!/bin/sh
if [ "$1" = -c ]; then echo 3.12; exit; fi
printf '%s\\n' "$@" >"$TEST_SERVER_ARGUMENTS"
TEST_SERVER_PID=$$ env >"$TEST_SERVER_ENVIRONMENT"
exit 23
""")
        self.python.chmod(0o700)
        uv = self.private / "uv"
        uv.write_text("""#!/bin/sh
set -eu
printf '%s\\n' "$@" >"$TEST_SYNC_ARGUMENTS"
env >"$TEST_SYNC_ENVIRONMENT"
mkdir -p "$TEST_SERVER/bin"
cp "$TEST_PYTHON" "$TEST_SERVER/bin/python"
""")
        uv.chmod(0o700)
        self.env = {
            "PATH": os.environ["PATH"],
            "HOME": str(self.private),
            "TEST_SERVER_ARGUMENTS": str(self.launched),
            "TEST_SERVER_ENVIRONMENT": str(self.server_env),
            "TEST_SYNC_ARGUMENTS": str(self.synced),
            "TEST_SYNC_ENVIRONMENT": str(self.sync_env),
            "TEST_SERVER": str(self.server / ".venv"),
            "TEST_PYTHON": str(self.python),
            "YAP_UV_BINARY": str(uv),
            "YAP_CHECKED_HEAD": self.head,
            "YAP_BATCH_JOB_STORAGE_DIR": str(self.storage),
            "YAP_ASR_MODEL_DIR": str(self.model),
            "YAP_COHERE_VLLM_API_KEY": "fixture-key",
        }

    def git(self, *arguments: str) -> str:
        return subprocess.check_output(
            ["git", *arguments],
            cwd=self.repo,
            env={
                "PATH": os.environ["PATH"],
                "HOME": str(self.private),
                "GIT_CONFIG_NOSYSTEM": "1",
            },
            text=True,
        ).strip()

    def launch(
        self, environment: dict[str, str]
    ) -> tuple[int, subprocess.CompletedProcess[str]]:
        with subprocess.Popen(
            [self.launcher],
            env=environment,
            cwd=self.private,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        ) as process:
            try:
                stdout, stderr = process.communicate(timeout=10)
            except subprocess.TimeoutExpired:
                process.kill()
                process.communicate()
                raise
            result = subprocess.CompletedProcess(
                process.args, process.returncode, stdout, stderr
            )
            return process.pid, result

    @staticmethod
    def environment_at(path: Path) -> dict[str, str]:
        return dict(line.split("=", 1) for line in path.read_text().splitlines())

    def assert_started(self, environment: dict[str, str]) -> dict[str, str]:
        launcher_pid, result = self.launch(environment)
        self.assertEqual(result.returncode, 23, result.stderr)
        self.assertEqual(self.launched.read_text().splitlines(), ["-m", "yap_server"])
        received = self.environment_at(self.server_env)
        self.assertEqual(received["TEST_SERVER_PID"], str(launcher_pid))
        return received

    def assert_refused(self, environment: dict[str, str], reason: str) -> None:
        _, result = self.launch(environment)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(reason, result.stderr)
        self.assertFalse(self.synced.exists())
        self.assertFalse(self.launched.exists())

    def test_stock_batch_uses_locked_environment_and_private_loopback(self) -> None:
        inherited = (
            "UV_NO_SYNC",
            "UV_PROJECT_ENVIRONMENT",
            "UV_PROJECT",
            "UV_WORKING_DIR",
            "UV_NO_PROJECT",
            "UV_PYTHON",
            "VIRTUAL_ENV",
            "PYTHONHOME",
            "PYTHONPLATLIBDIR",
            "PYTHONPATH",
            "PYTHONUSERBASE",
        )
        environment = (
            self.env
            | dict.fromkeys(inherited, "stale")
            | {
                "YAP_SERVER_CONFIGURATION": "release",
                "YAP_AUTH_MODE": "entra",
                "YAP_SERVER_HOST": "bad.example.invalid",
                "YAP_SERVER_PORT": "1",
            }
        )
        received = self.assert_started(environment)
        self.assertEqual(
            self.synced.read_text().splitlines(),
            [
                "--offline",
                "--project",
                str(self.server),
                "sync",
                "--locked",
                "--no-dev",
                "--python",
                "python3.12",
                "--no-python-downloads",
            ],
        )
        sync = self.environment_at(self.sync_env)
        for key in inherited:
            self.assertNotIn(key, sync)
            if key != "PYTHONPATH":
                self.assertNotIn(key, received)
        self.assertEqual(sync["PYTHONNOUSERSITE"], "1")
        expected = {
            "PYTHONNOUSERSITE": "1",
            "PYTHONPATH": str(self.server / "src"),
            "YAP_SERVER_CONFIGURATION": "development",
            "YAP_AUTH_MODE": "development_loopback",
            "YAP_SERVER_HOST": "127.0.0.1",
            "YAP_SERVER_PORT": "18765",
            "YAP_BATCH_ASR_ENABLED": "1",
            "YAP_CHECKED_HEAD": self.head,
            "YAP_BATCH_JOB_STORAGE_DIR": str(self.storage),
            "YAP_COHERE_ASR_RUNTIME": "vllm",
            "YAP_ASR_MODEL_DIR": str(self.model),
            "YAP_ASR_MODEL_LOCK": str(self.server / "cohere-vllm-serving.lock.json"),
            "YAP_ASR_CAPABILITY_LOCK": str(self.server / "asr-capabilities.lock.json"),
            "YAP_COHERE_VLLM_API_KEY": "fixture-key",
            "YAP_COHERE_VLLM_ENDPOINT": "http://127.0.0.1:18000",
            "YAP_LANGUAGE_DETECTION_ENABLED": "0",
            "YAP_TIRON_MODEL_DIR": "",
            "YAP_NEMOTRON_MODEL_DIR": "",
        }
        self.assertEqual({key: received[key] for key in expected}, expected)
        self.assertEqual(self.storage.stat().st_mode & 0o777, 0o700)

    def test_unchecked_worktree_and_shared_job_storage_are_refused_before_launch(
        self,
    ) -> None:
        for key in ("YAP_CHECKED_HEAD", "YAP_ASR_MODEL_DIR", "YAP_COHERE_VLLM_API_KEY"):
            with self.subTest(key=key):
                environment = self.env.copy()
                del environment[key]
                self.assert_refused(environment, key)
        self.assertFalse(self.storage.exists())
        self.assert_refused(self.env | {"YAP_CHECKED_HEAD": "a" * 40}, "does not match")
        untracked = self.repo / "untracked"
        untracked.touch()
        self.assert_refused(self.env, "clean checked head")
        untracked.unlink()
        self.storage.mkdir()
        self.storage.chmod(0o750)
        self.assert_refused(self.env, "mode 0700")

    def test_optional_providers_require_explicit_inputs_and_external_candidate_catalog(
        self,
    ) -> None:
        self.assert_refused(
            self.env | {"YAP_LANGUAGE_DETECTION_ENABLED": "2"}, "must be 0 or 1"
        )
        external = self.private / "candidate.json"
        external.touch()
        settings = {
            "YAP_NEMOTRON_MODEL_DIR": str(self.model),
            "YAP_NEMOTRON_NEMO_API_KEY": "fixture-nemo",
            "YAP_LANGUAGE_DETECTION_ENABLED": "1",
            "YAP_LANGUAGE_DETECTION_MODEL_DIR": str(self.model),
            "YAP_LANGUAGE_DETECTION_PREPARATION_RECEIPT": str(self.private / "receipt"),
            "YAP_LANGUAGE_DETECTION_PREPARATION_RECEIPT_SHA256": "e" * 64,
            "YAP_LANGUAGE_DETECTION_WORKER_IMAGE": "fixture-image",
        }
        (self.private / "receipt").touch()
        self.assert_refused(self.env | settings, "explicit candidate capability lock")
        self.assert_refused(
            self.env
            | settings
            | {
                "YAP_ASR_CAPABILITY_LOCK": str(
                    self.server / "tiron-candidate-asr-capabilities.lock.json"
                )
            },
            "outside the repository",
        )
        settings["YAP_ASR_CAPABILITY_LOCK"] = str(external)
        for key in ("YAP_NEMOTRON_NEMO_API_KEY", "YAP_LANGUAGE_DETECTION_WORKER_IMAGE"):
            with self.subTest(key=key):
                self.assert_refused(self.env | settings | {key: ""}, key)
        received = self.assert_started(self.env | settings)
        self.assertEqual({key: received[key] for key in settings}, settings)
        self.assertEqual(received["YAP_NEMOTRON_ASR_RUNTIME"], "nemo-resident")
        self.assertEqual(
            received["YAP_NEMOTRON_NEMO_ENDPOINT"], "http://127.0.0.1:18001"
        )
        self.assertEqual(
            received["YAP_NEMOTRON_MODEL_LOCK"],
            str(self.server / "nemotron-nemo-serving.lock.json"),
        )
        self.assertEqual(
            received["YAP_LANGUAGE_DETECTION_COMPONENT_LOCK"],
            str(self.server / "lid-component.lock.json"),
        )

    def test_meeting_candidate_runs_separately_from_standard_workers(self) -> None:
        receipt = self.private / "receipt"
        receipt.touch()
        meeting = {
            "YAP_TIRON_MODEL_DIR": str(self.model),
            "YAP_TIRON_ECAPA_DIR": str(self.private),
            "YAP_TIRON_PREPARATION_RECEIPT": str(receipt),
            "YAP_TIRON_PREPARATION_RECEIPT_SHA256": "f" * 64,
            "YAP_TIRON_WORKER_IMAGE": "fixture-image",
        }
        self.assert_refused(self.env | meeting, "cannot be mixed")
        environment = self.env | meeting
        del environment["YAP_ASR_MODEL_DIR"], environment["YAP_COHERE_VLLM_API_KEY"]
        self.assert_refused(
            environment | {"YAP_TIRON_PREPARATION_RECEIPT": ""},
            "YAP_TIRON_PREPARATION_RECEIPT",
        )
        received = self.assert_started(environment)
        self.assertEqual({key: received[key] for key in meeting}, meeting)
        self.assertEqual(received["YAP_COHERE_ASR_RUNTIME"], "")
        self.assertEqual(
            received["YAP_ASR_CAPABILITY_LOCK"],
            str(self.server / "tiron-candidate-asr-capabilities.lock.json"),
        )
        self.assertEqual(
            received["YAP_TIRON_RUNTIME_LOCK"],
            str(self.server / "meeting-transcription-runtime.lock.json"),
        )


if __name__ == "__main__":
    unittest.main()

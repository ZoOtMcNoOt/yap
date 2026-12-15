import hashlib
import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path


REPO_ROOT = Path(__file__).resolve().parents[3]
SERVER_LAUNCH = REPO_ROOT / "infra" / "yap-server-node" / "cohere-vllm-server.sh"


class CohereVllmServerContractTests(unittest.TestCase):
    @unittest.skipUnless(os.name == "posix", "The private launcher requires Bash on Linux")
    def test_supervised_start_checks_the_lock_and_staged_model_before_docker(
        self,
    ) -> None:
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            model_dir = root / "model"
            model_dir.mkdir()
            source = REPO_ROOT / "server" / "cohere-vllm-serving.lock.json"
            manifest = json.loads(source.read_bytes())
            sample = b"local synthetic model"
            manifest["pool"]["artifacts"] = [
                {
                    "path": "model.bin",
                    "size": len(sample),
                    "sha256": hashlib.sha256(sample).hexdigest(),
                }
            ]
            lock_path = root / "serving.json"
            lock_path.write_text(json.dumps(manifest))
            digest = hashlib.sha256(lock_path.read_bytes()).hexdigest()
            # The first Docker operation is a read of the private network identity.
            docker = root / "docker"
            docker.write_text('#!/bin/sh\nprintf "%s\\n" "$*" >> "$CALLS"\nexit 75\n')
            docker.chmod(0o700)
            if os.geteuid() == 0 or os.getegid() == 0:
                fake_id = root / "id"
                fake_id.write_text("#!/bin/sh\necho 1000\n")
                fake_id.chmod(0o700)
            calls = root / "calls"
            env = dict(
                os.environ,
                PATH=f"{root}:{os.environ['PATH']}",
                CALLS=str(calls),
                YAP_CHECKED_HEAD="a" * 40,
                YAP_COHERE_VLLM_IMAGE="fixture",
                YAP_COHERE_MODEL_DIR=str(model_dir),
                YAP_COHERE_VLLM_API_KEY="fixture",
                YAP_PRIVATE_INFERENCE_NETWORK="fixture",
                YAP_RUNTIME_OWNER_TOKEN="b" * 64,
                YAP_PROXY_PROCESS_GROUP_FILE=str(root / "proxy"),
            )

            def start(sha):
                return subprocess.run(
                    [
                        "bash",
                        str(SERVER_LAUNCH),
                        "--verified-serving-lock",
                        str(lock_path),
                        sha,
                        manifest["pool"]["model"]["id"],
                        manifest["runtime"]["reportedServingVersion"],
                    ],
                    env=env,
                    capture_output=True,
                    timeout=15,
                )

            self.assertNotEqual(start(digest).returncode, 0)
            (model_dir / "model.bin").write_bytes(sample)
            self.assertNotEqual(start("0" * 64).returncode, 0)
            self.assertFalse(calls.exists())
            self.assertEqual(start(digest).returncode, 75)
            self.assertTrue(calls.read_text().startswith("network inspect "))
            calls.unlink()
            (model_dir / "model.bin").write_bytes(b"X" * len(sample))
            self.assertNotEqual(start(digest).returncode, 0)
            self.assertFalse(calls.exists())

    def test_launches_the_checked_image_on_a_loopback_only_host_port(self) -> None:
        script = SERVER_LAUNCH.read_text(encoding="utf-8")

        self.assertIn("YAP_CHECKED_HEAD:?", script)
        self.assertIn("YAP_COHERE_VLLM_IMAGE:?", script)
        self.assertIn("YAP_COHERE_MODEL_DIR:?", script)
        self.assertIn("YAP_COHERE_VLLM_API_KEY:?", script)
        self.assertIn("YAP_PRIVATE_INFERENCE_NETWORK:?", script)
        self.assertIn("YAP_PROXY_PROCESS_GROUP_FILE:?", script)
        self.assertIn("org.opencontainers.image.revision", script)
        self.assertIn("com.mcnatg1.yap.runtime", script)
        self.assertIn('runtime_identity" != "cohere-vllm"', script)
        self.assertIn('architecture" != "arm64"', script)
        self.assertIn('run_as_uid="$(id -u)"', script)
        self.assertIn('run_as_gid="$(id -g)"', script)
        self.assertIn('--user "$run_as_uid:$run_as_gid"', script)
        self.assertIn("must run as a non-root model owner", script)
        self.assertIn("private-container-loopback-proxy.sh", script)
        self.assertIn("run_private_container_with_loopback_proxy", script)
        self.assertIn('"$YAP_COHERE_VLLM_PORT"', script)
        self.assertIn('"$YAP_PROXY_PROCESS_GROUP_FILE"', script)
        self.assertIn("--env VLLM_API_KEY", script)
        self.assertIn('VLLM_API_KEY="$YAP_COHERE_VLLM_API_KEY"', script)
        self.assertIn("export VLLM_API_KEY", script)
        self.assertIn("--pull", script)
        self.assertIn("never", script)
        self.assertIn('--network "$YAP_PRIVATE_INFERENCE_NETWORK"', script)
        self.assertIn("docker network inspect", script)
        self.assertIn('network_internal" != "true"', script)
        self.assertIn("io.yap.owner", script)
        self.assertIn("io.yap.revision", script)
        self.assertIn("io.yap.run-token", script)
        self.assertIn('network_run_token" != "$YAP_RUNTIME_OWNER_TOKEN"', script)
        self.assertIn("YAP_RUNTIME_OWNER_TOKEN must be", script)
        self.assertIn("--read-only", script)
        self.assertIn("--cap-drop", script)
        self.assertIn("ALL", script)
        self.assertIn("no-new-privileges", script)
        self.assertIn("--memory 32g", script)
        self.assertIn("--memory-swap 32g", script)
        self.assertIn("--cpus 16", script)
        self.assertIn("--log-driver local", script)
        self.assertIn("--log-opt max-size=10m", script)
        self.assertIn("nvidia.com/gpu=all", script)
        self.assertIn(
            "type=bind,src=$YAP_COHERE_MODEL_DIR,dst=/models/asr,readonly", script
        )
        self.assertNotIn("nohup", script)
        self.assertNotIn("\n  --rm \\\n", script)
        self.assertNotIn("0.0.0.0:", script)
        self.assertNotIn("--publish", script)

    def test_never_places_the_private_api_key_in_an_argument_or_file(self) -> None:
        script = SERVER_LAUNCH.read_text(encoding="utf-8")

        self.assertNotIn("--api-key", script)
        self.assertNotIn('--env "VLLM_API_KEY=', script)
        self.assertNotIn("echo $YAP_COHERE_VLLM_API_KEY", script)
        self.assertNotIn("> .env", script)
        self.assertNotIn("YAP_COHERE_VLLM_API_KEY >", script)


if __name__ == "__main__":
    unittest.main()

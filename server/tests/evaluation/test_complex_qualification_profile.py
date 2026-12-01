from dataclasses import replace
from pathlib import Path
import unittest

from yap_server.evaluation.complex_qualification_profile import (
    require_full_complex_profile,
)
from yap_server.pools.agent_vllm_service_profile import (
    load_complex_agent_vllm_service_profile,
)


class ComplexQualificationProfileTests(unittest.TestCase):
    def test_full_complex_route_rejects_throttling_or_prefix_caching(self) -> None:
        server = Path(__file__).resolve().parents[2]
        profile = load_complex_agent_vllm_service_profile(
            server / "agent-service-profiles/complex-orchestration.json",
            server / "agent-reasoning-candidates.lock.json",
        )
        require_full_complex_profile(profile, role="Analyst")

        launch = profile.launch_arguments
        reduced_profiles = [
            replace(profile, maximum_sequences=7),
            replace(profile, batch_invariant=False),
            replace(
                profile,
                launch_arguments=tuple(
                    arg for arg in launch if arg != "--no-enable-prefix-caching"
                ),
            ),
            replace(profile, launch_arguments=(*launch, "--enable-prefix-caching")),
        ]
        for flag, value in (
            ("--gpu-memory-utilization", "0.60"),
            ("--max-model-len", "4096"),
            ("--max-num-seqs", "7"),
            ("--max-num-batched-tokens", "4096"),
        ):
            args = list(launch)
            args[args.index(flag) + 1] = value
            reduced_profiles.append(replace(profile, launch_arguments=tuple(args)))

        for reduced in reduced_profiles:
            with self.subTest(profile=reduced):
                with self.assertRaisesRegex(
                    ValueError,
                    "Analyst qualification requires the full complex profile",
                ):
                    require_full_complex_profile(reduced, role="Analyst")

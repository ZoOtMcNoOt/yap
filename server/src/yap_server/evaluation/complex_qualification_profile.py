"""Full complex vLLM serving requirements for role qualification."""

from itertools import pairwise

from yap_server.pools.agent_vllm_service_profile import AgentVllmServiceProfile


def require_full_complex_profile(
    profile: AgentVllmServiceProfile, *, role: str
) -> None:
    launch = profile.launch_arguments
    arguments = {
        flag: value
        for flag, value in pairwise(launch)
        if flag.startswith("--") and not value.startswith("--")
    }
    if (
        profile.maximum_sequences != 8
        or profile.batch_invariant is not True
        or arguments.get("--gpu-memory-utilization") != "0.70"
        or arguments.get("--max-model-len") != "8192"
        or arguments.get("--max-num-seqs") != "8"
        or arguments.get("--max-num-batched-tokens") != "8192"
        or "--no-enable-prefix-caching" not in launch
        or "--enable-prefix-caching" in launch
    ):
        raise ValueError(f"{role} qualification requires the full complex profile")

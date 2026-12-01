from __future__ import annotations

from functools import cache
import os
from pathlib import Path
import shutil
import subprocess
import unittest


LINUX_BASH_DISCOVERY_TIMEOUT_SECONDS = 30


@cache
def find_linux_bash() -> str | None:
    """Return bash only when it provides the Linux process model under test."""

    bash = shutil.which("bash")
    if bash is None:
        _raise_if_linux_lifecycle_is_required("bash is unavailable")
        return None
    try:
        probe = subprocess.run(
            [bash, "-lc", 'test "$(uname -s)" = Linux'],
            check=False,
            capture_output=True,
            timeout=LINUX_BASH_DISCOVERY_TIMEOUT_SECONDS,
        )
    except (OSError, subprocess.SubprocessError):
        _raise_if_linux_lifecycle_is_required("the Linux bash probe failed")
        return None
    if probe.returncode != 0:
        _raise_if_linux_lifecycle_is_required(
            "bash does not expose the Linux process model"
        )
        return None
    return bash


def _raise_if_linux_lifecycle_is_required(reason: str) -> None:
    if os.environ.get("YAP_REQUIRE_LINUX_LIFECYCLE_TESTS") == "1":
        raise RuntimeError(
            f"Linux lifecycle tests are required and cannot skip: {reason}"
        )


def assert_command_path_fallbacks(test_case: unittest.TestCase, gate_path: Path) -> None:
    bash = shutil.which("bash")
    if bash is None:
        test_case.skipTest("bash is unavailable for the command-path replay")
    script = gate_path.read_text(encoding="utf-8")
    function_start = script.index("append_command_path_fallbacks() {")
    function_end = script.index("\n}\n", function_start) + len("\n}\n")
    function = script[function_start:function_end]
    production_call = (
        'append_command_path_fallbacks "/usr/local/sbin:/usr/local/bin:'
        '/usr/sbin:/usr/bin:/sbin:/bin"'
    )
    test_case.assertIn(production_call, script)
    test_case.assertLess(
        script.index(production_call), script.index("capture_host_boundary()")
    )
    harness = r"""
set -euo pipefail
caller_bin="$(mktemp -d)"
fallback_bin="$(mktemp -d)"
trap 'rm -rf "$caller_bin" "$fallback_bin"' EXIT
for command_name in python3.12 uv; do
  printf '#!/usr/bin/env bash\nexit 0\n' >"$caller_bin/$command_name"
  chmod 0700 "$caller_bin/$command_name"
done
for command_name in ufw nft iptables-save; do
  printf '#!/usr/bin/env bash\nexit 0\n' >"$fallback_bin/$command_name"
  chmod 0700 "$fallback_bin/$command_name"
done
PATH="$caller_bin:/usr/bin:/bin"
append_command_path_fallbacks "$fallback_bin"
test "$PATH" = "$caller_bin:/usr/bin:/bin:$fallback_bin"
test "$(command -v python3.12)" = "$caller_bin/python3.12"
test "$(command -v uv)" = "$caller_bin/uv"
test "$(command -v ufw)" = "$fallback_bin/ufw"
test "$(command -v nft)" = "$fallback_bin/nft"
test "$(command -v iptables-save)" = "$fallback_bin/iptables-save"
test "$(/bin/bash -c 'printf %s "$PATH"')" = "$PATH"
"""
    completed = subprocess.run(
        [bash],
        input=(function + harness).encode("utf-8"),
        check=False,
        capture_output=True,
        timeout=30,
    )
    test_case.assertEqual(
        completed.returncode,
        0,
        (completed.stdout + completed.stderr).decode(
            "utf-8",
            errors="replace",
        ),
    )

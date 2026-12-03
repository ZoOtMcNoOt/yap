"""Wait for the private container, its proxy owner, or the launcher's control pipe."""

import os
import select
import subprocess
import sys
from contextlib import ExitStack
from pathlib import Path


def start_readiness_client(
    stack, container_id, request_fd, response_fd, model, version
):
    # Docker supplies the existing container's environment. The host CLI needs no key.
    environment = os.environ.copy()
    for name in ("VLLM_API_KEY", "YAP_COHERE_VLLM_API_KEY"):
        environment.pop(name, None)
    source = (
        Path(__file__).with_name("probe-cohere-vllm.py").read_text(encoding="utf-8")
    )
    client = stack.enter_context(
        subprocess.Popen(
            [
                "docker",
                "exec",
                "-i",
                container_id,
                "python3",
                "-I",
                "-S",
                "-u",
                "-c",
                source,
                model,
                version,
            ],
            stdin=int(request_fd),
            stdout=int(response_fd),
            stderr=subprocess.DEVNULL,
            env=environment,
        )
    )
    stack.callback(client.kill)
    return stack.enter_context(os.fdopen(os.pidfd_open(client.pid), "rb", buffering=0))


def wait_for_provider(
    container_id: str, proxy_pid: int, result_file: Path, *readiness
) -> int:
    try:
        proxy_fd = os.pidfd_open(proxy_pid)
    except ProcessLookupError:
        return proxy_exited()

    with os.fdopen(proxy_fd, "rb", buffering=0) as proxy:
        # The readiness handshake supplied this direct sibling. If its PID
        # was reused before pidfd_open, a foreign process cannot keep us ready.
        parent = f"PPid:\t{os.getppid()}"
        status_file = Path(f"/proc/{proxy_pid}/status")
        if result_file.exists() or parent not in status_file.read_text().splitlines():
            return proxy_exited()
        with subprocess.Popen(
            ["docker", "wait", container_id],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
        ) as client:
            try:
                with ExitStack() as stack:
                    done = stack.enter_context(
                        os.fdopen(os.pidfd_open(client.pid), "rb", buffering=0)
                    )
                    events = select.poll()
                    for descriptor in (sys.stdin, proxy, done):
                        events.register(descriptor, select.POLLIN)
                    if readiness:
                        checker = start_readiness_client(
                            stack, container_id, *readiness
                        )
                        events.register(checker, select.POLLIN)
                    ready = dict(events.poll())
                    if readiness and checker.fileno() in ready:
                        return 1
                if sys.stdin.fileno() in ready:
                    return 1
                if proxy.fileno() in ready:
                    return proxy_exited()
                if client.wait() != 0 or client.stdout is None:
                    return 1
                line = client.stdout.read(5)
                if len(line) > 4 or not line.endswith(b"\n") or not line[:-1].isdigit():
                    return 1
                status = int(line[:-1])
                return status if status <= 255 else 1
            finally:
                # This client observes the container. The launcher owns its teardown.
                client.kill()


def proxy_exited() -> int:
    print("private loopback proxy exited while serving the provider", file=sys.stderr)
    return 1


if __name__ == "__main__":
    try:
        code = wait_for_provider(
            sys.argv[1], int(sys.argv[2]), Path(sys.argv[3]), *sys.argv[4:]
        )
    except OSError:
        print("private provider wait failed", file=sys.stderr)
        code = 1
    sys.exit(code)

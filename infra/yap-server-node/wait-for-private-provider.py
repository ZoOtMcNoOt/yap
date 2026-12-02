"""Wait for the private container, its proxy owner, or the launcher's control pipe."""

import os
import select
import subprocess
import sys
from pathlib import Path


def wait_for_provider(container_id: str, proxy_pid: int, result_file: Path) -> int:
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
                with os.fdopen(os.pidfd_open(client.pid), "rb", buffering=0) as done:
                    events = select.poll()
                    for descriptor in (sys.stdin, proxy, done):
                        events.register(descriptor, select.POLLIN)
                    ready = dict(events.poll())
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
        code = wait_for_provider(sys.argv[1], int(sys.argv[2]), Path(sys.argv[3]))
    except OSError:
        print("private provider wait failed", file=sys.stderr)
        code = 1
    sys.exit(code)

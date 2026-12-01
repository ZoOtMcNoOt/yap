from typing import Protocol


_MAXIMUM_TERMINAL_JOBS = 256
_TERMINAL_RETENTION_SECONDS = 15 * 60.0


class _Job(Protocol):
    terminal_at: float | None


def prune_terminal_jobs[Job: _Job](jobs: dict[str, Job], *, now: float) -> None:
    """Apply retention to a service's jobs while the caller holds its lock."""
    cutoff = now - _TERMINAL_RETENTION_SECONDS
    newest_first = sorted(
        (
            (job.terminal_at, request_id)
            for request_id, job in jobs.items()
            if job.terminal_at is not None
        ),
        reverse=True,
    )
    for index, (terminal_at, request_id) in enumerate(newest_first):
        if terminal_at < cutoff or index >= _MAXIMUM_TERMINAL_JOBS:
            del jobs[request_id]

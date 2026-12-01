from types import SimpleNamespace
import unittest

from yap_server.agents.job_retention import prune_terminal_jobs


class JobRetentionTests(unittest.TestCase):
    def test_keeps_256_newest_terminal_jobs_and_all_active_jobs(self) -> None:
        recent = [f"recent-{number}" for number in range(255)]
        jobs = {key: SimpleNamespace(terminal_at=300.0) for key in recent}
        jobs.update({
            "tie-b": SimpleNamespace(terminal_at=200.0),
            "tie-a": SimpleNamespace(terminal_at=200.0),
            "oldest": SimpleNamespace(terminal_at=100.0),
            "running": SimpleNamespace(terminal_at=None),
        })

        for history in (jobs, dict(reversed(jobs.items()))):
            prune_terminal_jobs(history, now=300.0)
            self.assertEqual(set(history), {*recent, "tie-b", "running"})

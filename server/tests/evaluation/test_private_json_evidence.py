from __future__ import annotations

import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from yap_server.evaluation.private_json_evidence import (
    new_private_evidence_destination,
    write_new_private_json_evidence,
)


class PrivateJsonEvidenceTests(unittest.TestCase):
    def test_qualification_requires_a_new_absolute_path_outside_the_repository(
        self,
    ) -> None:
        with TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            repository = root / "repository"
            repository.mkdir()
            existing = root / "old.json"
            existing.touch()
            destination = root / "new" / "receipt.json"
            self.assertEqual(
                new_private_evidence_destination(
                    destination, repository_root=repository, gate="Analyst"
                ),
                destination,
            )
            self.assertFalse(destination.parent.exists())
            for invalid in (
                existing,
                Path("relative.json"),
                repository,
                repository / "new.json",
                root / "nested" / ".." / "new.json",
            ):
                with self.subTest(path=invalid):
                    with self.assertRaisesRegex(
                        ValueError,
                        "Analyst evidence destination must be new and outside",
                    ):
                        new_private_evidence_destination(
                            invalid, repository_root=repository, gate="Analyst"
                        )

    def test_qualification_rejects_linked_and_dangling_ancestors(self) -> None:
        with TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            repository = root / "repository"
            repository.mkdir()
            linked = root / "linked"
            dangling = root / "dangling"
            try:
                linked.symlink_to(repository, target_is_directory=True)
                dangling.symlink_to(root / "absent", target_is_directory=True)
            except OSError:
                self.skipTest("directory links are unavailable")
            for alias in (linked, dangling):
                for invalid in (alias, alias / "nested" / "receipt.json"):
                    with self.subTest(path=invalid):
                        with self.assertRaisesRegex(
                            ValueError,
                            "Analyst product evidence destination must be new and outside",
                        ):
                            new_private_evidence_destination(
                                invalid,
                                repository_root=repository,
                                gate="Analyst product",
                            )

    def test_publishes_canonical_owner_private_create_once_json(self) -> None:
        with TemporaryDirectory() as directory:
            path = Path(directory) / "evidence.json"
            write_new_private_json_evidence(path, {"z": 1, "a": "é"})

            self.assertEqual(path.read_bytes(), b'{"a":"\xc3\xa9","z":1}\n')
            self.assertEqual(json.loads(path.read_text(encoding="utf-8"))["z"], 1)
            if os.name == "posix":
                self.assertEqual(path.stat().st_mode & 0o777, 0o600)
            with self.assertRaisesRegex(ValueError, "must be new"):
                write_new_private_json_evidence(path, {})

    def test_rejects_linked_parent(self) -> None:
        with TemporaryDirectory() as directory:
            root = Path(directory)
            real = root / "real"
            real.mkdir()
            linked = root / "linked"
            try:
                linked.symlink_to(real, target_is_directory=True)
            except OSError:
                self.skipTest("directory links are unavailable")
            with self.assertRaisesRegex(ValueError, "must be new"):
                write_new_private_json_evidence(linked / "evidence.json", {})

    @unittest.skipUnless(os.name == "posix", "POSIX permission proof")
    def test_creates_every_nested_parent_owner_private(self) -> None:
        with TemporaryDirectory() as directory:
            root = Path(directory)
            path = root / "candidate" / "children" / "evidence.json"
            previous_umask = os.umask(0o002)
            try:
                write_new_private_json_evidence(path, {})
            finally:
                os.umask(previous_umask)

            self.assertEqual(path.parent.parent.stat().st_mode & 0o777, 0o700)
            self.assertEqual(path.parent.stat().st_mode & 0o777, 0o700)


if __name__ == "__main__":
    unittest.main()

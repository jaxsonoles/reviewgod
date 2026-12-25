"""The tools must import cleanly without touching the network or the disk."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))


class ImportTests(unittest.TestCase):
    def test_tools_import(self):
        import build_cases
        import gh
        import mine

        self.assertTrue(callable(build_cases.main))
        self.assertTrue(callable(gh.api))
        self.assertTrue(mine.REPOS)

    def test_every_mined_repository_has_a_licence_id(self):
        import mine

        for repo, spdx in mine.REPOS.items():
            self.assertRegex(repo, r"^[\w.-]+/[\w.-]+$")
            self.assertTrue(spdx, f"{repo} has no licence id")


if __name__ == "__main__":
    unittest.main()

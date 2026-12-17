"""Check check_migrations_immutable.py on temporary Git history. Needs only Git."""

import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parent / "check_migrations_immutable.py"
FIRST = "supabase/migrations/20260101000000_first.sql"
NEW = "supabase/migrations/20260201000000_new.sql"


class MigrationHistory(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.repo = Path(tmp.name)
        # Keep the developer's own Git settings out of the temporary repository.
        self.env = os.environ | {
            "GIT_CONFIG_GLOBAL": os.devnull,
            "GIT_CONFIG_NOSYSTEM": "1",
            "GIT_AUTHOR_NAME": "Test",
            "GIT_AUTHOR_EMAIL": "test@example.invalid",
            "GIT_COMMITTER_NAME": "Test",
            "GIT_COMMITTER_EMAIL": "test@example.invalid",
        }
        self.git("init", "--quiet", "--initial-branch=main")
        self.commit({FIRST: "CREATE TABLE first ();\n" * 5, "docs/guide.md": "Guide.\n"})
        self.git("switch", "--quiet", "-c", "feature")

    def git(self, *args):
        subprocess.run(["git", "-C", str(self.repo), *args], env=self.env, check=True,
                       capture_output=True)

    def commit(self, files):
        """Write each path, or delete it when its content is None, then commit."""
        for name, content in files.items():
            path = self.repo / name
            if content is None:
                path.unlink()
            else:
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(content, encoding="utf-8")
        self.git("add", "--all")
        self.git("commit", "--quiet", "-m", "change")

    def check(self):
        return subprocess.run(
            [sys.executable, str(SCRIPT), "--repo", str(self.repo), "--base", "main",
             "--head", "feature"],
            env=self.env, capture_output=True, text=True, timeout=60, check=False)

    def assert_passes(self):
        result = self.check()
        self.assertEqual(result.returncode, 0, result.stderr)

    def assert_fails(self, path, what):
        result = self.check()
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertIn(f"{path}: {what}", result.stderr)
        self.assertIn("add a new timestamped migration", result.stderr)

    def test_adding_a_migration_passes(self):
        self.commit({NEW: "SELECT 1;\n"})
        self.assert_passes()

    def test_revising_a_migration_the_branch_added_passes(self):
        self.commit({NEW: "SELECT 1;\n"})
        self.commit({NEW: "SELECT 2;\n"})
        self.assert_passes()

    def test_a_docs_only_change_passes(self):
        self.commit({"docs/guide.md": "A better guide.\n"})
        self.assert_passes()

    def test_editing_a_base_migration_fails(self):
        self.commit({FIRST: "CREATE TABLE changed ();\n"})
        self.assert_fails(FIRST, "modified")

    def test_deleting_a_base_migration_fails(self):
        self.commit({FIRST: None})
        self.assert_fails(FIRST, "deleted or renamed")

    def test_renaming_a_base_migration_fails(self):
        self.git("mv", FIRST, NEW)
        self.git("commit", "--quiet", "-m", "rename")
        self.assert_fails(FIRST, "deleted or renamed")

    def test_a_rename_with_new_content_fails(self):
        self.commit({FIRST: None, NEW: "SELECT 1;\n"})
        self.assert_fails(FIRST, "deleted or renamed")

    def test_moving_a_base_migration_out_of_the_folder_fails(self):
        (self.repo / "docs").mkdir(exist_ok=True)
        self.git("mv", FIRST, "docs/first.sql")
        self.git("commit", "--quiet", "-m", "move")
        self.assert_fails(FIRST, "deleted or renamed")

    def test_replacing_a_migration_merged_since_the_branch_point_fails(self):
        self.git("switch", "--quiet", "main")
        self.commit({NEW: "SELECT 'merged';\n"})
        self.git("switch", "--quiet", "feature")
        self.commit({NEW: "SELECT 'mine';\n"})
        self.assert_fails(NEW, "replaced")

    def test_later_base_migrations_do_not_count_as_deletions(self):
        self.git("switch", "--quiet", "main")
        self.commit({NEW: "SELECT 'merged';\n"})
        self.git("switch", "--quiet", "feature")
        self.commit({"docs/guide.md": "A better guide.\n"})
        self.assert_passes()

    def test_an_unknown_base_fails(self):
        self.git("branch", "-m", "main", "other")
        result = self.check()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("merge-base main feature failed", result.stderr)


if __name__ == "__main__":
    unittest.main()

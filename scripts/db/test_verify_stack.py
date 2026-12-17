"""Tests for verify_stack.py's ownership rules. Needs no Docker.

    python scripts/db/test_verify_stack.py

Docker, the Supabase CLI and the stack claim are replaced by fakes, and the
record lives in a temporary checkout.
"""

import contextlib
import io
import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import stack_lock
import verify_stack


class FakeLease:
    def __init__(self, test, project, returncode):
        self.test, self.project, self.returncode = test, project, returncode

    def __enter__(self):
        return self

    def __exit__(self, *_exc):
        return False

    def run(self, args, **_kwargs):
        # What exists on disk when the CLI runs is part of the contract.
        self.test.commands.append((self.project, args[1:], verify_stack.RECORD.exists()))
        return subprocess.CompletedProcess(args, self.returncode)


class VerifyStackTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.record = self.root / ".dev" / "verify-stack.json"
        self.commands = []
        self.claims = []
        self.resources = []
        self.returncode = 0

        def claim(project, purpose):
            self.claims.append(project)
            return FakeLease(self, project, self.returncode)

        for patch in (
            mock.patch.object(verify_stack, "ROOT", self.root),
            mock.patch.object(verify_stack, "RECORD", self.record),
            mock.patch.object(verify_stack, "cli", return_value="supabase"),
            mock.patch.object(verify_stack, "project_resources", side_effect=lambda _p: self.resources),
            mock.patch.object(stack_lock, "claim", side_effect=claim),
        ):
            patch.start()
            self.addCleanup(patch.stop)

    def main(self, *argv):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = verify_stack.main(list(argv))
        return code, out.getvalue(), err.getvalue()

    def write_record(self, project, checkout=None):
        self.record.parent.mkdir(exist_ok=True)
        self.record.write_text(json.dumps({"project": project, "checkout": str(checkout or self.root)}))

    def test_start_records_the_name_before_creating_the_project(self):
        code, out, _ = self.main("start", "--name", "pheme-verify-run1")
        self.assertEqual(code, 0)
        self.assertEqual(self.claims, ["pheme-verify-run1"])
        project, args, recorded = self.commands[0]
        self.assertEqual((project, args[0]), ("pheme-verify-run1", "start"))
        self.assertTrue(recorded)
        self.assertEqual(json.loads(self.record.read_text())["project"], "pheme-verify-run1")
        self.assertIn("pheme-verify-run1", out)

    def test_default_names_are_new_verification_names(self):
        self.assertEqual(self.main("start")[0], 0)
        self.assertRegex(self.claims[0], r"^pheme-verify-[0-9a-f]{6}$")

    def test_start_refuses_a_name_with_existing_containers_or_volumes(self):
        self.resources = ["supabase_db_pheme-verify-taken"]
        code, _, err = self.main("start", "--name", "pheme-verify-taken")
        self.assertEqual(code, stack_lock.FAILED)
        self.assertIn("not this run's", err)
        self.assertEqual(self.commands, [])
        self.assertFalse(self.record.exists())

    def test_start_refuses_names_outside_the_verification_prefix(self):
        for name in ("pheme", "pheme-issue36", "pheme-verify-", "Pheme-verify-a", "pheme-verify-a_b"):
            with self.subTest(name=name):
                code, _, err = self.main("start", "--name", name)
                self.assertEqual(code, stack_lock.FAILED)
                self.assertIn("not a verification project name", err)
        self.assertEqual(self.claims, [])

    def test_start_refuses_while_this_checkout_has_a_project(self):
        self.write_record("pheme-verify-old")
        code, _, err = self.main("start", "--name", "pheme-verify-new")
        self.assertEqual(code, stack_lock.FAILED)
        self.assertIn("pheme-verify-old", err)
        self.assertEqual(self.claims, [])

    def test_a_failed_start_keeps_the_record_for_stop(self):
        self.returncode = 1
        self.assertEqual(self.main("start", "--name", "pheme-verify-half")[0], stack_lock.FAILED)
        self.assertTrue(self.record.exists())
        self.returncode = 0
        self.assertEqual(self.main("stop")[0], 0)
        self.assertEqual(self.commands[-1][:2], ("pheme-verify-half", ["stop", "--no-backup"]))

    def test_stop_deletes_only_the_recorded_project_and_forgets_it(self):
        self.write_record("pheme-verify-mine")
        with mock.patch.dict("os.environ", {"SUPABASE_PROJECT_ID": "pheme-verify-theirs"}):
            code, out, _ = self.main("stop")
        self.assertEqual(code, 0)
        self.assertEqual(self.claims, ["pheme-verify-mine"])
        self.assertEqual(self.commands, [("pheme-verify-mine", ["stop", "--no-backup"], True)])
        self.assertFalse(self.record.exists())
        self.assertIn("pheme-verify-mine", out)

    def test_a_failed_stop_keeps_the_record(self):
        self.write_record("pheme-verify-mine")
        self.returncode = 1
        self.assertEqual(self.main("stop")[0], stack_lock.FAILED)
        self.assertTrue(self.record.exists())

    def test_stop_refuses_without_a_record(self):
        code, _, err = self.main("stop")
        self.assertEqual(code, stack_lock.FAILED)
        self.assertIn("No verification project is recorded", err)
        self.assertEqual(self.claims, [])

    def test_stop_refuses_another_checkouts_record(self):
        self.write_record("pheme-verify-mine", checkout=self.root / "elsewhere")
        code, _, err = self.main("stop")
        self.assertEqual(code, stack_lock.FAILED)
        self.assertIn("another checkout", err)
        self.assertEqual(self.claims, [])

    def test_stop_refuses_a_recorded_name_outside_the_prefix(self):
        for name in ("pheme", "pheme-issue36"):
            with self.subTest(name=name):
                self.write_record(name)
                self.assertEqual(self.main("stop")[0], stack_lock.FAILED)
        self.assertEqual(self.claims, [])

    def test_name_prints_the_recorded_project(self):
        self.write_record("pheme-verify-mine")
        self.assertEqual(self.main("name")[:2], (0, "pheme-verify-mine\n"))

    def test_a_busy_project_reports_busy(self):
        self.write_record("pheme-verify-mine")
        with mock.patch.object(stack_lock, "claim", side_effect=stack_lock.StackBusy("in use")):
            self.assertEqual(self.main("stop")[0], stack_lock.BUSY)
        self.assertTrue(self.record.exists())


class ProjectResourceTests(unittest.TestCase):
    def test_lists_labeled_containers_and_volumes(self):
        calls = []

        def run(args, **_kwargs):
            calls.append(args)
            return subprocess.CompletedProcess(args, 0, stdout="abc\n", stderr="")

        with mock.patch.object(verify_stack.subprocess, "run", side_effect=run):
            self.assertEqual(verify_stack.project_resources("pheme-verify-x"), ["abc", "abc"])
        label = "label=com.supabase.cli.project=pheme-verify-x"
        self.assertEqual([c[1:3] for c in calls], [["ps", "--all"], ["volume", "ls"]])
        self.assertTrue(all(c[-2:] == ["--filter", label] for c in calls))

    def test_a_docker_failure_is_not_an_empty_project(self):
        failed = subprocess.CompletedProcess([], 1, stdout="", stderr="daemon down")
        with (mock.patch.object(verify_stack.subprocess, "run", return_value=failed),
              self.assertRaisesRegex(verify_stack.VerifyStackError, "daemon down")):
            verify_stack.project_resources("pheme-verify-x")


if __name__ == "__main__":
    unittest.main()

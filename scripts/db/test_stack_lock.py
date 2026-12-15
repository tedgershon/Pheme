"""Contention tests for stack_lock.py with disposable claims and fixtures.

Run from the repository root: python scripts/db/test_stack_lock.py

Contenders are real processes. Claims live in a temporary directory and the
projects are made-up names, so no Docker stack or shared claim is touched.
"""

import os
import signal
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

import stack_lock
import test_migrations

HELPER = str(Path(stack_lock.__file__).resolve())


class Contenders(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="stack-lock-test-"))
        self.locks = str(self.tmp / "locks")
        self.project = f"lock-test-{os.getpid()}"
        self.running = []

    def tearDown(self):
        for process in self.running:
            if process.poll() is None:
                process.kill()
                process.wait()
            for stream in (process.stdin, process.stdout, process.stderr):
                if stream:
                    stream.close()

    def cli(self, *args, stdin=subprocess.DEVNULL):
        return subprocess.run(
            [sys.executable, HELPER, *args],
            stdin=stdin,
            capture_output=True,
            text=True,
            timeout=60,
        )

    def hold(self, project=None, purpose="the browser suite"):
        """Start the helper the browser suite uses and wait for its claim."""
        project = project or self.project
        process = subprocess.Popen(
            [sys.executable, HELPER, "hold", "--project", project,
             "--purpose", purpose, "--lock-dir", self.locks],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        self.running.append(process)
        line = process.stdout.readline()
        if line != f"claimed {project}\n":
            process.wait(10)
            self.fail(f"hold did not claim {project}: {line!r} {process.stderr.read()}")
        return process

    def release(self, process):
        process.stdin.close()
        self.assertEqual(process.wait(10), 0)

    def assert_busy(self, owner_purpose, project=None, *, recorded=True):
        result = self.cli("hold", "--project", project or self.project,
                          "--purpose", "a contender", "--lock-dir", self.locks)
        self.assertEqual(result.returncode, stack_lock.BUSY, result.stderr)
        owner = f"is in use by {owner_purpose}" + (" (pid " if recorded else ". ")
        self.assertIn(owner, result.stderr)
        self.assertIn("Nothing was changed.", result.stderr)
        self.assertEqual(result.stdout, "")

    def claim_eventually(self, project=None, seconds=10):
        """Claim once the kernel has dropped a dead holder's lock."""
        deadline = time.monotonic() + seconds
        while True:
            try:
                return stack_lock.claim(project or self.project, "a later run",
                                        lock_dir=self.locks)
            except stack_lock.StackBusy:
                if time.monotonic() > deadline:
                    raise
                time.sleep(0.1)

    def write_fixture(self, text):
        """A `run` contender that overwrites the disposable fixture file."""
        return self.cli(
            "run", "--project", self.project, "--lock-dir", self.locks, "--",
            sys.executable, "-c",
            f"open({str(self.fixture)!r}, 'w').write({text!r})",
        )

    # ---- two contenders on one project ------------------------------------

    def test_second_contender_cannot_alter_the_first_runs_fixture(self):
        self.fixture = self.tmp / "fixture.txt"
        self.fixture.write_text("first run")
        first = self.hold()

        second = self.write_fixture("second run")
        self.assertEqual(second.returncode, stack_lock.BUSY, second.stderr)
        self.assertIn("is in use by the browser suite", second.stderr)
        self.assertEqual(self.fixture.read_text(), "first run")
        # The first run continues and still holds the project.
        self.assertIsNone(first.poll())
        self.assert_busy("the browser suite")

        self.release(first)
        later = self.write_fixture("later run")
        self.assertEqual(later.returncode, 0, later.stderr)
        self.assertEqual(self.fixture.read_text(), "later run")

    def test_independent_projects_proceed_together(self):
        first = self.hold(f"{self.project}-a")
        second = self.hold(f"{self.project}-b")
        self.assertIsNone(first.poll())
        self.release(first)
        self.release(second)

    def test_release_keeps_the_file_and_clears_the_owner(self):
        self.release(self.hold())
        path = Path(self.locks) / f"{self.project}.lock"
        self.assertTrue(path.exists())
        self.assertEqual(path.read_text(), "")

    # ---- browser suite versus migration harness ---------------------------

    def harness_patches(self, work):
        return [
            mock.patch.object(stack_lock, "default_lock_dir", return_value=Path(self.locks)),
            mock.patch.object(test_migrations, "CLI", Path(sys.executable)),
            mock.patch.object(test_migrations, "WORK", work),
        ]

    def test_harness_changes_nothing_while_a_browser_run_holds_its_project(self):
        browser = self.hold(test_migrations.PROJECT)
        work = self.tmp / "migration-test"
        patches = self.harness_patches(work) + [
            mock.patch.object(test_migrations, "run",
                              side_effect=AssertionError("harness ran a command")),
        ]
        for patch in patches:
            patch.start()
            self.addCleanup(patch.stop)

        with self.assertRaises(SystemExit) as refused:
            test_migrations.main()
        self.assertIn("Supabase project 'pheme-issue36' is in use by the browser suite",
                      str(refused.exception.code))
        self.assertFalse(work.exists())
        self.assertIsNone(browser.poll())
        self.release(browser)

    def test_browser_run_is_refused_while_the_harness_runs(self):
        started, finish = threading.Event(), threading.Event()

        def bootstrap():
            started.set()
            finish.wait(30)

        for patch in self.harness_patches(self.tmp / "migration-test") + [
            mock.patch.object(test_migrations, "bootstrap", side_effect=bootstrap),
        ]:
            patch.start()
            self.addCleanup(patch.stop)
        harness = threading.Thread(target=test_migrations.main)
        harness.start()
        try:
            self.assertTrue(started.wait(10))
            self.assert_busy("the migration harness", test_migrations.PROJECT)
        finally:
            finish.set()
            harness.join(10)
        # A browser run after the harness finishes succeeds.
        self.release(self.hold(test_migrations.PROJECT))

    # ---- startup failure, cancellation and stale ownership ----------------

    def test_failed_startup_releases(self):
        with self.assertRaises(RuntimeError):
            with stack_lock.claim(self.project, "a run", lock_dir=self.locks):
                raise RuntimeError("supabase start failed")
        failing = self.cli("run", "--project", self.project, "--lock-dir", self.locks,
                           "--", sys.executable, "-c", "raise SystemExit(7)")
        self.assertEqual(failing.returncode, 7)
        stack_lock.claim(self.project, "a later run", lock_dir=self.locks).release()

    def test_killed_holder_leaves_no_owner_behind(self):
        first = self.hold()
        first.kill()
        first.wait()
        # Windows may drop a terminated process's locks a moment after it exits.
        deadline = time.monotonic() + 10
        while True:
            later = self.cli("run", "--project", self.project, "--lock-dir", self.locks,
                             "--", sys.executable, "-c", "pass")
            if later.returncode != stack_lock.BUSY or time.monotonic() > deadline:
                break
            time.sleep(0.1)
        self.assertEqual(later.returncode, 0, later.stderr)
        self.assertIn("Note: the browser suite (pid ", later.stderr)
        self.assertIn("ended without releasing", later.stderr)

    def test_claim_ends_when_the_runner_that_started_the_helper_dies(self):
        runner = subprocess.Popen(
            [sys.executable, "-c", (
                "import subprocess, sys, time\n"
                f"helper = subprocess.Popen([sys.executable, {HELPER!r}, 'hold', "
                f"'--project', {self.project!r}, '--purpose', 'the browser suite', "
                f"'--lock-dir', {self.locks!r}], stdin=subprocess.PIPE, stdout=subprocess.PIPE)\n"
                "sys.stdout.write(helper.stdout.readline().decode())\n"
                "sys.stdout.flush()\n"
                "time.sleep(600)\n"
            )],
            stdout=subprocess.PIPE,
            text=True,
        )
        self.running.append(runner)
        self.assertEqual(runner.stdout.readline(), f"claimed {self.project}\n")
        self.assert_busy("the browser suite")
        runner.kill()
        runner.wait()
        # The helper reads end-of-file on stdin, releases and exits.
        self.claim_eventually().release()

    @unittest.skipIf(os.name == "nt", "Ctrl+C cannot target one process on Windows")
    def test_helper_outlasts_an_interrupt_until_its_runner_releases(self):
        first = self.hold()
        first.send_signal(signal.SIGINT)
        time.sleep(0.5)
        self.assertIsNone(first.poll())
        self.assert_busy("the browser suite")
        self.release(first)

    def test_unreadable_owner_record_is_still_refused(self):
        with stack_lock.claim(self.project, "a run", lock_dir=self.locks) as lease:
            lease.path.write_text("not json")
            self.assert_busy("another verification run", recorded=False)


class Targets(unittest.TestCase):
    def fake_docker(self, output, code=0):
        script = (
            "import sys\n"
            "assert sys.argv[1:4] == ['ps', '--filter', 'publish=55321'], sys.argv\n"
            f"sys.stdout.write({output!r})\n"
            f"sys.exit({code})\n"
        )
        return (sys.executable, "-c", script)

    def test_project_comes_from_the_container_publishing_the_port(self):
        docker = self.fake_docker("pheme-issue36\n\npheme-issue36\n")
        self.assertEqual(
            stack_lock.project_for_api_url("http://127.0.0.1:55321", docker), "pheme-issue36"
        )

    def test_unknown_or_ambiguous_port_is_refused(self):
        for output in ("", "\n", "one\ntwo\n"):
            with self.assertRaises(stack_lock.ClaimError) as error:
                stack_lock.project_for_api_url("http://127.0.0.1:55321", self.fake_docker(output))
            self.assertIn("publish port 55321", str(error.exception))
        with self.assertRaises(stack_lock.ClaimError):
            stack_lock.project_for_api_url("http://127.0.0.1:55321", self.fake_docker("", 1))

    def test_only_loopback_urls_are_looked_up(self):
        never = ("docker-must-not-run",)
        for url in ("https://example.supabase.co", "http://10.0.0.5:55321", "http://127.0.0.1"):
            with self.assertRaises(stack_lock.ClaimError):
                stack_lock.project_for_api_url(url, never)

    def test_project_names_cannot_leave_the_claim_directory(self):
        with self.assertRaises(stack_lock.ClaimError):
            stack_lock.claim("../escape", "a run", lock_dir=tempfile.gettempdir())

    def test_default_directory_is_shared_by_the_clones_worktrees(self):
        common = subprocess.run(
            ["git", "rev-parse", "--path-format=absolute", "--git-common-dir"],
            cwd=stack_lock.ROOT, capture_output=True, text=True, check=True,
        ).stdout.strip()
        self.assertEqual(stack_lock.default_lock_dir(), Path(common) / "pheme-stack-locks")


if __name__ == "__main__":
    unittest.main(verbosity=2)

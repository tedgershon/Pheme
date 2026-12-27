"""Check the migration harness's own safeguards. Needs no Docker, database or npm packages."""

import contextlib
import io
import json
import os
import subprocess
import sys
import tempfile
import tomllib
import unittest
from pathlib import Path
from unittest import mock

import settlement_replay as replay
import test_migrations as harness

HERE = Path(__file__).resolve().parent


class TemporaryCase(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.tmp = Path(tmp.name)

    def patch(self, name, value):
        patcher = mock.patch.object(harness, name, value)
        patcher.start()
        self.addCleanup(patcher.stop)

    def write(self, name, text):
        path = self.tmp / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")


class SqlFiles(TemporaryCase):
    def setUp(self):
        super().setUp()
        self.sent = []
        self.patch("TESTS", self.tmp)
        self.patch("SENT", set())
        self.patch("FIXTURES", {"shared_fixture.sql"})
        self.patch("UPGRADE_SCRIPTS", set())
        self.patch("psql", self.psql)
        self.write("shared_fixture.sql", "SELECT 'fixture';\n")
        self.write("b.sql", "\\ir shared_fixture.sql\nSELECT 'b';\n")
        self.write("a.sql", "SELECT 'a';\n")

    def psql(self, sql):
        self.sent.append(sql)
        if "boom" in sql:
            raise RuntimeError("ERROR:  boom")
        return ""

    def run_standalone(self):
        for name in harness.standalone_sql_tests():
            harness.run_sql_test(name)

    def test_every_sql_file_runs_in_name_order_except_the_fixture(self):
        self.write("nested/c.sql", "SELECT 'c';\n")
        self.write("Z.SQL", "SELECT 'z';\n")
        self.write("notes.md", "Not SQL.\n")
        self.assertEqual(harness.standalone_sql_tests(), ["Z.SQL", "a.sql", "b.sql", "nested/c.sql"])
        self.run_standalone()
        # The fixture only ever arrives inside the test that includes it.
        self.assertNotIn("SELECT 'fixture';\n", self.sent)
        self.assertIn("SELECT 'fixture';\n\nSELECT 'b';\n", self.sent)
        harness.report_sql_tests()

    def test_a_new_failing_test_fails_verification(self):
        self.write("new_feature.sql", "SELECT boom;\n")
        self.patch("verify_governance_concurrency", lambda *_: None)
        with self.assertRaisesRegex(RuntimeError, r"supabase/tests/new_feature\.sql failed"):
            harness.verify()

    def test_an_upgrade_script_must_be_run_by_an_upgrade_check(self):
        self.write("upgrade_only.sql", "SELECT 'upgrade';\n")
        self.patch("UPGRADE_SCRIPTS", {"upgrade_only.sql"})
        self.run_standalone()
        self.assertNotIn("SELECT 'upgrade';\n", self.sent)
        with self.assertRaisesRegex(SystemExit, "never ran: upgrade_only.sql"):
            harness.report_sql_tests()
        harness.run_sql_test("upgrade_only.sql")
        harness.report_sql_tests()

    def test_a_fixture_that_nothing_includes_is_refused(self):
        self.write("b.sql", "SELECT 'b';\n")
        self.run_standalone()
        with self.assertRaisesRegex(SystemExit, "never ran: shared_fixture.sql"):
            harness.report_sql_tests()


class DisposableProject(TemporaryCase):
    def setUp(self):
        super().setUp()
        docker = mock.patch.object(harness.stack_lock, "docker")
        self.docker = docker.start()
        self.addCleanup(docker.stop)
        self.docker.return_value = subprocess.CompletedProcess([], 0, "", "")

    def test_previous_stack_blocks_start_before_workdir_changes(self):
        self.patch("WORK", self.tmp / ".migration-test")
        self.docker.return_value = subprocess.CompletedProcess([], 0, "abc123\n", "")
        with mock.patch.object(harness, "cli") as cli:
            with self.assertRaisesRegex(SystemExit, "pheme-issue36"):
                harness.bootstrap()
            cli.assert_not_called()
        self.assertFalse(harness.WORK.exists())
        self.docker.assert_called_once_with(
            "ps", "--quiet", "--filter", "label=com.supabase.cli.project=pheme-issue36"
        )

    def test_the_repository_config_names_the_disposable_project(self):
        source = (harness.ROOT / "supabase/config.toml").read_text(encoding="utf-8")
        config = tomllib.loads(harness.disposable_config(source))
        self.assertEqual(config["project_id"], "pheme-migrations")
        self.assertEqual(harness.psql_args()[3], "supabase_db_pheme-migrations")

    def test_a_config_that_does_not_name_it_is_refused_before_anything_runs(self):
        cases = {
            "empty": "",
            "unspaced": 'project_id="pheme"\n',
            "only inside a table": '[auth.third_party.firebase]\nproject_id = "pheme"\n',
            "duplicated": 'project_id = "pheme"\nproject_id = "other"\n',
            "not TOML": 'project_id = "pheme"\n[api\n',
        }
        self.patch("ROOT", self.tmp)
        self.patch("WORK", self.tmp / ".migration-test")
        for label, source in cases.items():
            with self.subTest(label), mock.patch.object(harness, "cli") as cli:
                self.write("supabase/config.toml", source)
                with self.assertRaisesRegex(SystemExit, "Refusing to start or reset"):
                    harness.bootstrap()
                cli.assert_not_called()
                self.assertFalse(harness.WORK.exists())


class ReplaySessions(unittest.TestCase):
    def test_close_lets_communicate_finish_stdin(self):
        with subprocess.Popen(
            [sys.executable, "-c", "import sys; print(sys.stdin.read().strip())"],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            text=True, encoding="utf-8",
        ) as process:
            session = replay.Session("test", lambda: process, None)
            session.send("hello")
            self.assertEqual(session.close(), ("hello\n", ""))

    def test_failed_connect_preserves_error_if_termination_also_fails(self):
        process = mock.Mock(stdin=io.StringIO(), returncode=0)
        process.poll.return_value = None
        probe = RuntimeError("failed activity probe")
        psql = mock.Mock(side_effect=[probe, RuntimeError("failed backend termination")])
        with self.assertRaises(RuntimeError) as raised, replay.replay_sessions(
            psql, lambda: process
        ) as (start, _, _):
            start("test")
        self.assertIs(raised.exception, probe)
        self.assertIn("failed backend termination", raised.exception.__notes__[0])
        process.communicate.assert_called_once_with(timeout=30)

    def test_close_failure_still_closes_other_sessions(self):
        first = mock.Mock(stdin=io.StringIO(), returncode=1)
        first.communicate.return_value = "", "failed subprocess"
        second = mock.Mock(stdin=io.StringIO(), returncode=0)
        second.communicate.return_value = "", ""
        first.poll.return_value = second.poll.return_value = None
        start_process = mock.Mock(side_effect=[first, second])
        with self.assertRaises(ExceptionGroup), replay.replay_sessions(
            lambda *_: "idle||", start_process
        ) as (start, _, _):
            start("first")
            start("second")
        second.communicate.assert_called_once_with(timeout=30)

    def test_wrong_credit_recipient_is_rejected(self):
        trace = json.loads(replay.TRACE.read_text(encoding="utf-8"))
        market = trace["steps"][-1]["market"]
        market["credits"][0]["user"] = "u1"
        with self.assertRaisesRegex(AssertionError, "Credit recipient"):
            replay.expected_rows(trace, market)


class Cleanup(TemporaryCase):
    def setUp(self):
        super().setUp()
        self.events = []
        self.resources = []
        self.patch("CLI", Path(sys.executable))
        self.patch("project_resources", lambda project: list(self.resources))
        self.patch("cli", lambda *args: self.events.append(args) or self.resources.clear())

        class Lease:
            def __enter__(lease):
                self.events.append("claimed")

            def __exit__(lease, *_exc):
                self.events.append("released")

            def leave_networks(lease):
                self.events.append("left networks")

        claim = mock.patch.object(harness.stack_lock, "claim", return_value=Lease())
        claim.start()
        self.addCleanup(claim.stop)

    def main(self, *argv):
        with contextlib.redirect_stdout(io.StringIO()) as out:
            harness.main(list(argv))
        return out.getvalue()

    def test_a_pass_deletes_a_new_project_before_releasing_the_claim(self):
        self.patch("bootstrap", lambda: self.events.append("verified") or self.resources.append("volume"))
        self.assertIn("Deleted pheme-migrations", self.main("--cleanup"))
        # A network the claim holder still uses would survive the stop.
        self.assertEqual(self.events, ["claimed", "verified", "left networks", ("stop", "--no-backup"), "released"])

    def test_a_project_that_existed_before_the_run_stays(self):
        self.resources = ["volume"]
        self.patch("bootstrap", lambda: self.events.append("verified"))
        self.assertIn("If you started it, delete it with", self.main("--cleanup"))
        self.assertEqual(self.events, ["claimed", "verified", "released"])

    def test_only_a_run_that_reset_the_project_says_to_delete_it(self):
        def failed_run(error=SystemExit):
            err = io.StringIO()
            with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(err), \
                    self.assertRaises(error):
                harness.main([])
            return err.getvalue()

        def docker_ps(stdout):
            return mock.patch.object(harness.stack_lock, "docker",
                                     return_value=subprocess.CompletedProcess([], 0, stdout, ""))

        self.patch("WORK", self.tmp)
        self.patch("MIGRATIONS", [])
        self.patch("verify", mock.Mock(side_effect=AssertionError("a check failed")))
        self.patch("cli", lambda *args: self.events.append(args))
        with mock.patch.object(harness.stack_lock, "claim", side_effect=harness.stack_lock.StackBusy("in use")):
            self.assertNotIn(harness.DELETE, failed_run())
        with docker_ps("old-stack-container\n"):
            self.assertNotIn(harness.DELETE, failed_run())
        self.assertNotIn(("start",), [event[:1] for event in self.events if isinstance(event, tuple)])
        with docker_ps(""):
            self.resources = ["existing-volume"]
            self.write("supabase/migrations", "blocks the staging directory")
            self.assertNotIn(harness.DELETE, failed_run(FileExistsError))
            self.assertNotIn(("db", "reset", "--local"), self.events)
            (self.tmp / "supabase/migrations").unlink()
            with mock.patch.object(harness, "reset", side_effect=OSError("reset interrupted")):
                self.assertNotIn(harness.DELETE, failed_run(OSError))
            self.assertIn(harness.DELETE, failed_run(AssertionError))
            self.assertIn(("db", "reset", "--local"), self.events)

    def test_a_failed_run_or_no_cleanup_keeps_the_project(self):
        def fail():
            self.resources.append("volume")
            raise AssertionError("a check failed")

        self.patch("bootstrap", fail)
        with self.assertRaises(AssertionError):
            self.main("--cleanup")
        self.patch("bootstrap", lambda: None)
        self.main()
        self.assertNotIn(("stop", "--no-backup"), self.events)

    def test_resources_left_after_the_stop_fail_the_run(self):
        self.patch("bootstrap", lambda: self.resources.append("volume"))
        self.patch("cli", lambda *args: None)
        with self.assertRaisesRegex(SystemExit, "Teardown incomplete"):
            self.main("--cleanup")


class OptimizedPython(unittest.TestCase):
    # Stops at the project claim, so no run here can reach Docker.
    CODE = (
        "import sys\n"
        "from pathlib import Path\n"
        "import test_migrations as harness\n"
        "harness.CLI = Path(sys.executable)\n"
        "def claim(*_):\n"
        "    raise SystemExit('CLAIMED')\n"
        "harness.stack_lock.claim = claim\n"
        "harness.main()\n"
    )

    def run_main(self, *flags, **env):
        inherited = {k: v for k, v in os.environ.items() if k.upper() != "PYTHONOPTIMIZE"}
        return subprocess.run([sys.executable, *flags, "-c", self.CODE], cwd=HERE,
                              env=inherited | env, capture_output=True, text=True, timeout=60,
                              check=False)

    def test_is_refused_before_the_project_is_claimed(self):
        for flags, env in ((["-O"], {}), (["-OO"], {}), ([], {"PYTHONOPTIMIZE": "1"})):
            with self.subTest(flags=flags, env=env):
                result = self.run_main(*flags, **env)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("Refusing to verify with optimized Python", result.stderr)
                self.assertNotIn("CLAIMED", result.stderr)

    def test_ordinary_python_goes_on_to_claim_the_project(self):
        self.assertIn("CLAIMED", self.run_main().stderr)


if __name__ == "__main__":
    unittest.main()

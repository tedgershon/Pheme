"""Check the migration harness's own safeguards. Needs no Docker, database or npm packages."""

import os
import subprocess
import sys
import tempfile
import tomllib
import unittest
from pathlib import Path
from unittest import mock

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
    def test_the_repository_config_names_the_disposable_project(self):
        source = (harness.ROOT / "supabase/config.toml").read_text(encoding="utf-8")
        config = tomllib.loads(harness.disposable_config(source))
        self.assertEqual(config["project_id"], harness.PROJECT)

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

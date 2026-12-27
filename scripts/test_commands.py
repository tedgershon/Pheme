"""Tests for the root npm commands in scripts/commands.py and commands.mjs. Needs no Docker.

    python scripts/test_commands.py

Docker, the Supabase CLI, Playwright and the stack claim are fakes, and the
records live in a temporary checkout. The launcher tests run Node on a copy of
commands.mjs with a throwaway virtual environment.
"""

import contextlib
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))

import commands  # noqa: E402
from commands import stack_lock, verify_stack  # noqa: E402

PROJECT = "pheme-verify-run1"
RUN = "a" * 32


class FakeLease:
    def __init__(self, test, project):
        self.test, self.project = test, project

    def __enter__(self):
        return self

    def __exit__(self, *_exc):
        return False

    def run(self, args, **kwargs):
        self.test.leases.append((self.project, args[1:], kwargs.get("stdout")))
        if self.test.lease_code == 0:
            self.test.db = "c1" if args[1] == "start" else None
        return subprocess.CompletedProcess(args, self.test.lease_code)


class CommandTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.record = self.root / ".dev" / "verify-stack.json"
        self.dev_record = self.root / ".dev" / "dev-stack.json"
        self.calls = []
        self.leases = []
        self.claims = []
        self.serving = set()
        self.busy_ports = set()
        self.markers = {}
        self.resources = {}
        self.gap = ([], [])
        self.docker_down = None
        self.claim_owner = ""
        self.db = None
        self.codes = {"start": 0, "stop": 0, "playwright": 0, "harness": 0}
        self.during_playwright = None
        self.lease_code = 0

        def claim(project, purpose):
            self.claims.append(project)
            return FakeLease(self, project)

        patches = [
            mock.patch.object(commands, "ROOT", self.root),
            mock.patch.object(commands, "DEV_RECORD", self.dev_record),
            mock.patch.object(commands, "WINDOWS", False),
            mock.patch.object(commands, "run", side_effect=self.fake_run),
            mock.patch.object(commands, "serve", side_effect=lambda *a: self.calls.append(("serve", a)) or 0),
            mock.patch.object(commands, "require_checkout", return_value=None),
            mock.patch.object(commands, "pnpm", return_value="pnpm"),
            mock.patch.object(commands, "docker_problem", side_effect=lambda: self.docker_down),
            mock.patch.object(commands, "port_projects", side_effect=lambda: set(self.serving)),
            mock.patch.object(commands, "port_in_use", side_effect=lambda port: port in self.busy_ports),
            mock.patch.object(commands, "migration_gap", side_effect=lambda _p: self.gap),
            mock.patch.object(commands, "last_claim", side_effect=lambda _p: self.claim_owner),
            mock.patch.object(commands, "db_container", side_effect=lambda _p: self.db),
            mock.patch.object(commands, "docker", return_value=subprocess.CompletedProcess([], 0, "", "")),
            mock.patch.object(verify_stack, "ROOT", self.root),
            mock.patch.object(verify_stack, "RECORD", self.record),
            mock.patch.object(verify_stack, "cli", return_value="supabase"),
            mock.patch.object(verify_stack, "project_resources", side_effect=lambda p: self.resources.get(p, [])),
            mock.patch.object(verify_stack, "marker_exists", side_effect=lambda name, run=None: (
                name in self.markers and run in (None, self.markers[name]))),
            mock.patch.object(stack_lock, "claim", side_effect=claim),
            mock.patch.dict("os.environ", {}, clear=True),
        ]
        for patch in patches:
            patch.start()
            self.addCleanup(patch.stop)

    def write_record(self, project=PROJECT, run_id=RUN, checkout=None):
        self.record.parent.mkdir(exist_ok=True)
        self.record.write_text(json.dumps({"project": project, "checkout": str(checkout or self.root),
                                           "run_id": run_id}))
        self.markers[project] = run_id

    def fake_run(self, args, **kwargs):
        args = [str(arg) for arg in args]
        script = Path(args[1]).name if len(args) > 1 else ""
        if script == "verify_stack.py":
            self.calls.append(("verify_stack", args[2:]))
            action = args[2]
            if action == "start":
                self.write_record()
                if self.codes["start"] == 0:
                    self.serving = {PROJECT}
                return self.codes["start"]
            if self.codes["stop"] == 0:
                self.record.unlink()
                self.markers.pop(PROJECT)
                self.serving = set()
            return self.codes["stop"]
        if args[0] == "pnpm":
            self.calls.append(("pnpm", args[1:], kwargs["env"]))
            if self.during_playwright:
                self.during_playwright()
            return self.codes["playwright"]
        if script == "test_migrations.py":
            self.calls.append(("harness", args[2:]))
            return self.codes["harness"]
        self.calls.append((script if script.endswith(".py") else args[0], args[1:], kwargs.get("env")))
        return 0

    def main(self, *argv):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = commands.main(list(argv))
        return code, out.getvalue(), err.getvalue()

    def kinds(self):
        return [call[0] for call in self.calls]


class BrowserCommands(CommandTest):
    def test_a_pass_deletes_the_project_this_run_started(self):
        code, out, _ = self.main("test:smoke")
        self.assertEqual(code, 0)
        self.assertEqual(self.calls[0], ("verify_stack", ["start"]))
        _, args, env = self.calls[1]
        self.assertEqual(args, ["run", "e2e", "e2e/smoke/"])
        self.assertEqual((env["SUPABASE_PROJECT_ID"], env["PLAYWRIGHT_HTML_OPEN"]), (PROJECT, "never"))
        self.assertEqual(self.calls[2], ("verify_stack", ["stop", "--run-id", RUN]))
        self.assertFalse(self.record.exists())
        self.assertIn("next dev", out)

    def test_arguments_reach_playwright_and_production_runs_its_own_script(self):
        # The root npm script's event, as Windows Python reports it.
        with mock.patch.dict("os.environ", {"NPM_LIFECYCLE_EVENT": "test:e2e:prod", "npm_lifecycle_script": "x"}):
            self.main("test:e2e:prod", "e2e/hygiene/", "-g", "a b", "--keep")
        _, args, env = self.calls[1]
        self.assertEqual(args, ["run", "e2e:prod", "e2e/hygiene/", "-g", "a b"])
        self.assertFalse([key for key in env if key.upper().startswith("NPM_LIFECYCLE_")])
        self.assertEqual(env["E2E_REQUIRE_PRODUCTION"], "1")
        self.write_record()
        self.main("test:e2e", "--headed")
        self.assertEqual(self.calls[-1][1], ["run", "e2e", "--headed"])
        self.assertNotIn("E2E_REQUIRE_PRODUCTION", self.calls[-1][2])

    def test_a_failure_keeps_the_project_and_says_how_to_remove_it(self):
        self.codes["playwright"] = 1
        code, _, err = self.main("test:e2e", "e2e/betting/")
        self.assertEqual(code, 1)
        self.assertEqual(self.kinds(), ["verify_stack", "pnpm"])
        self.assertTrue(self.record.exists())
        self.assertIn(f"Kept {PROJECT}", err)
        self.assertIn("verify_stack.py stop", err)

    def test_keep_retains_a_passing_project(self):
        code, out, _ = self.main("test:smoke", "--keep")
        self.assertEqual(code, 0)
        self.assertEqual(self.kinds(), ["verify_stack", "pnpm"])
        self.assertTrue(self.record.exists())
        self.assertIn("--keep", out)

    def test_an_existing_project_is_reused_and_left_running(self):
        self.write_record()
        self.serving = {PROJECT}
        code, out, _ = self.main("test:smoke")
        self.assertEqual(code, 0)
        self.assertEqual(self.kinds(), ["pnpm"])
        self.assertTrue(self.record.exists())
        self.assertIn("stays", out)

    def test_a_stale_record_is_refused_before_anything_runs(self):
        self.write_record()
        del self.markers[PROJECT]
        code, _, err = self.main("test:smoke")
        self.assertEqual(code, stack_lock.FAILED)
        self.assertEqual(self.calls, [])
        self.assertIn("Cannot confirm Docker ownership", err)
        self.assertTrue(self.record.exists())

    def test_another_checkouts_record_is_refused(self):
        self.write_record(checkout=self.root / "elsewhere")
        code, _, err = self.main("test:smoke")
        self.assertEqual(code, stack_lock.FAILED)
        self.assertEqual(self.calls, [])
        self.assertIn("another checkout", err)

    def test_a_project_of_another_checkout_on_the_api_port_is_left_alone(self):
        self.serving = {"pheme-verify-other"}
        self.claim_owner = "exited: the browser suite (pid 7, checkout /elsewhere)"
        code, _, err = self.main("test:smoke")
        self.assertEqual(code, stack_lock.BUSY)
        self.assertEqual(self.calls, [])
        self.assertIn("pheme-verify-other (last claim exited: the browser suite (pid 7, checkout /elsewhere))", err)

    def test_a_port_held_outside_docker_is_refused(self):
        self.busy_ports = {commands.API_PORT}
        self.assertEqual(self.main("test:e2e")[0], stack_lock.BUSY)
        self.assertEqual(self.calls, [])

    def test_without_docker_nothing_runs(self):
        self.docker_down = "Cannot connect to the Docker daemon"
        code, _, err = self.main("test:smoke")
        self.assertEqual(code, 1)
        self.assertEqual(self.calls, [])
        self.assertIn("did not run", err)

    def test_an_interrupted_start_keeps_its_record_and_runs_no_tests(self):
        self.codes["start"] = commands.INTERRUPTED
        code, _, err = self.main("test:smoke")
        self.assertEqual(code, commands.INTERRUPTED)
        self.assertEqual(self.kinds(), ["verify_stack"])
        self.assertTrue(self.record.exists())
        self.assertIn("interrupted", err)
        self.assertIn("claim recovery", err)

    def test_a_failed_teardown_fails_the_run(self):
        self.codes["stop"] = stack_lock.FAILED
        code, _, err = self.main("test:smoke")
        self.assertEqual(code, stack_lock.FAILED)
        self.assertIn("incomplete", err)
        self.assertTrue(self.record.exists())

    def test_teardown_leaves_a_project_that_a_later_run_recorded(self):
        def replace():
            self.markers.pop(PROJECT)
            self.write_record("pheme-verify-later", "b" * 32)

        self.during_playwright = replace
        self.codes["stop"] = stack_lock.FAILED
        code, out, _ = self.main("test:smoke")
        self.assertEqual(code, 0)
        self.assertEqual(self.calls[-1], ("verify_stack", ["stop", "--run-id", RUN]))
        self.assertEqual(json.loads(self.record.read_text())["project"], "pheme-verify-later")
        self.assertIn("already removed", out)

    def test_a_project_behind_the_migrations_is_kept_untested(self):
        self.gap = (["20991231000000"], [])
        code, _, err = self.main("test:smoke")
        self.assertEqual(code, 1)
        self.assertEqual(self.kinds(), ["verify_stack"])
        self.assertIn("1 migrations missing", err)
        self.assertIn(f"Kept {PROJECT}", err)

    def test_settings_that_disable_managed_servers_are_refused(self):
        for name in ("CI", "PLAYWRIGHT_BASE_URL"):
            with self.subTest(name=name), mock.patch.dict("os.environ", {name: "1"}):
                self.assertEqual(self.main("test:smoke")[0], 1)
        self.assertEqual(self.calls, [])

    def test_shell_settings_cannot_redirect_the_run(self):
        shell = {"SUPABASE_PROJECT_ID": "pheme", "E2E_SUPABASE_URL": "http://127.0.0.1:55321",
                 "PHEME_VERIFY_STACK_CHECKOUT": "/elsewhere"}
        with mock.patch.dict("os.environ", shell):
            self.main("test:smoke")
        env = self.calls[1][2]
        self.assertEqual(env["SUPABASE_PROJECT_ID"], PROJECT)
        self.assertNotIn("E2E_SUPABASE_URL", env)
        self.assertNotIn("PHEME_VERIFY_STACK_CHECKOUT", env)


class DatabaseCommand(CommandTest):
    def test_a_pass_deletes_the_project_inside_the_harness_claim(self):
        self.assertEqual(self.main("test:db")[0], 0)
        self.assertEqual(self.calls, [("harness", ["--cleanup"])])
        # CI's database job installs no frontend dependencies.
        commands.require_checkout.assert_called_once_with(frontend=False)

    def test_keep_skips_the_deletion(self):
        code, out, _ = self.main("test:db", "--keep")
        self.assertEqual(code, 0)
        self.assertEqual(self.calls, [("harness", [])])
        self.assertIn("Kept pheme-migrations", out)

    def test_a_failure_leaves_the_delete_command_to_the_harness(self):
        # The harness may have been refused the claim, leaving another run's project.
        self.codes["harness"] = 1
        code, _, err = self.main("test:db")
        self.assertEqual(code, 1)
        self.assertNotIn("--no-backup", err)
        self.assertIn("messages above say whether it kept pheme-migrations", err)

    def test_other_arguments_and_missing_docker_run_nothing(self):
        self.assertEqual(self.main("test:db", "-k", "x")[0], 2)
        self.docker_down = "daemon down"
        self.assertEqual(self.main("test:db")[0], 1)
        self.assertEqual(self.calls, [])


class DevCommands(CommandTest):
    def write_dev_record(self, container="c1", checkout=None):
        self.dev_record.parent.mkdir(exist_ok=True)
        self.dev_record.write_text(json.dumps({"checkout": str(checkout or self.root), "container": container}))

    def test_dev_local_starts_pheme_under_its_claim_and_records_it(self):
        self.assertEqual(self.main("dev:local")[0], 0)
        self.assertEqual(self.leases, [("pheme", ["start"], subprocess.DEVNULL)])
        self.assertEqual(json.loads(self.dev_record.read_text())["container"], "c1")
        configure = next(call for call in self.calls if call[0] == "configure_local_env.py")
        self.assertEqual(configure[2]["SUPABASE_PROJECT_ID"], "pheme")
        self.assertEqual(self.calls[-1], ("serve", ("dev:local", 8000, 3000)))

    def test_dev_local_uses_a_running_pheme_it_did_not_start_without_claiming_it(self):
        self.serving = {"pheme"}
        self.db = "theirs"
        code, out, _ = self.main("dev:local")
        self.assertEqual(code, 0)
        self.assertEqual(self.claims, [])
        self.assertFalse(self.dev_record.exists())
        self.assertIn("did not start it", out)

    def test_dev_local_refuses_busy_ports_before_starting_anything(self):
        for busy, serving in (({3000}, set()), (set(), {"pheme-verify-other"})):
            with self.subTest(busy=busy, serving=serving):
                self.busy_ports, self.serving = busy, serving
                self.assertEqual(self.main("dev:local")[0], stack_lock.BUSY)
        self.assertEqual((self.claims, self.calls), ([], []))

    def test_dev_local_refuses_a_record_written_from_another_path(self):
        self.write_dev_record(checkout=self.root / "elsewhere")
        code, _, err = self.main("dev:local")
        self.assertNotEqual(code, 0)
        self.assertEqual(self.claims, [])
        self.assertIn("npm run dev:stop there", err)

    def test_dev_stop_stops_the_pheme_this_checkout_started_and_keeps_its_data(self):
        self.write_dev_record()
        self.db = "c1"
        code, out, _ = self.main("dev:stop")
        self.assertEqual(code, 0)
        self.assertEqual(self.calls[0][0], "bash")
        self.assertEqual(self.leases, [("pheme", ["stop"], None)])
        self.assertFalse(self.dev_record.exists())
        self.assertIn("kept", out)

    def test_dev_stop_leaves_a_restarted_or_stopped_pheme_alone(self):
        for current in ("c2", None):
            with self.subTest(current=current):
                self.write_dev_record()
                self.db = current
                self.assertEqual(self.main("dev:stop")[0], 0)
                self.assertFalse(self.dev_record.exists())
        self.assertEqual(self.claims, [])

    def test_dev_stop_refuses_a_record_written_from_another_path(self):
        self.write_dev_record(checkout=self.root / "elsewhere")
        self.db = "c1"
        self.assertEqual(self.main("dev:stop")[0], stack_lock.FAILED)
        self.assertTrue(self.dev_record.exists())
        self.assertEqual(self.claims, [])

    def test_a_failed_stop_keeps_the_record(self):
        self.write_dev_record()
        self.db = "c1"
        self.lease_code = 1
        self.assertEqual(self.main("dev:stop")[0], stack_lock.FAILED)
        self.assertTrue(self.dev_record.exists())

    def test_without_a_record_dev_stop_stops_only_npm_run_dev_servers(self):
        code, out, _ = self.main("dev:stop")
        self.assertEqual(code, 0)
        self.assertEqual(self.kinds(), ["bash"])
        self.assertEqual(self.claims, [])
        self.assertIn("nothing to stop", out)

    def test_windows_leaves_servers_recorded_by_wsl(self):
        (self.root / ".dev").mkdir()
        (self.root / ".dev" / "backend.state").write_text("root=/mnt/c/pheme\n")
        with mock.patch.object(commands, "WINDOWS", True):
            code, out, _ = self.main("dev:stop")
        self.assertEqual(code, 0)
        self.assertEqual(self.calls, [])
        self.assertIn("stop them there", out)


class Children(unittest.TestCase):
    def test_exit_status_passes_through(self):
        self.assertEqual(commands.run([sys.executable, "-c", "raise SystemExit(5)"]), 5)


@unittest.skipUnless(shutil.which("node"), "needs Node.js")
class Launcher(unittest.TestCase):
    FAKE = (
        "import json, os, sys\n"
        "print(json.dumps({'argv': sys.argv[1:], 'python': sys.executable}))\n"
        "sys.exit(int(os.environ.get('FAKE_EXIT', '0')))\n"
    )

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        (self.root / "scripts").mkdir()
        shutil.copy(Path(commands.__file__).with_suffix(".mjs"), self.root / "scripts")
        (self.root / "scripts" / "commands.py").write_text(self.FAKE, encoding="utf-8")

    def launch(self, *args, **env):
        return subprocess.run(["node", str(self.root / "scripts" / "commands.mjs"), *args],
                              capture_output=True, text=True, timeout=120, check=False,
                              env={**os.environ, **env})

    def test_without_a_venv_only_setup_runs(self):
        result = self.launch("test:db")
        self.assertEqual(result.returncode, 1)
        self.assertIn("npm run setup", result.stderr)
        self.assertEqual(result.stdout, "")

    def test_arguments_and_exit_status_pass_through_the_root_venv(self):
        subprocess.run([sys.executable, "-m", "venv", "--without-pip", str(self.root / ".venv")], check=True)
        result = self.launch("test:e2e", "-g", "a b", "--keep", FAKE_EXIT="3")
        self.assertEqual(result.returncode, 3, result.stderr)
        seen = json.loads(result.stdout)
        self.assertEqual(seen["argv"], ["test:e2e", "-g", "a b", "--keep"])
        # A POSIX venv's bin/python is a symlink to the base interpreter.
        self.assertEqual(Path(seen["python"]).parent.parent.resolve(), (self.root / ".venv").resolve())


if __name__ == "__main__":
    unittest.main()

"""Tests for the root npm commands in scripts/commands.py and commands.mjs. Needs no Docker.

    python scripts/test_commands.py

Docker and Supabase are fakes. Records live in a temporary checkout. With
frontend dependencies installed, two tests use Next.js and Playwright against
temporary files. No app servers or database are needed.
"""

import contextlib
import io
import json
import os
import shutil
import socket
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
NODE = shutil.which("node")
PORT_IN_USE = commands.port_in_use
# Windows sockets need it, and CommandTest clears the environment.
SYSTEM_ROOT = {key: value for key, value in os.environ.items() if key.upper() == "SYSTEMROOT"}


class FakeLease:
    def __init__(self, test, project):
        self.test, self.project = test, project
        self.reservation = {"project": project, "port": 7341, "token": "t" * 64, "container": "holder"}

    def __enter__(self):
        return self

    def __exit__(self, *_exc):
        self.test.held.discard(self.project)
        self.test.events.append(("released", self.project))
        return False

    def run(self, args, **kwargs):
        self.test.leases.append((self.project, args[1:], kwargs.get("stdout")))
        self.test.events.append(("lease", self.project, args[1]))
        if args[1:3] == ["volume", "create"]:
            self.test.markers[self.project] = args[4].split("=")[1]
        if args[1] == "start" and self.project == PROJECT:
            self.test.calls.append(("start", self.project))
            if self.test.codes["start"] == commands.INTERRUPTED:
                raise KeyboardInterrupt
            self.test.serving = {self.project}
            self.test.resources[self.project] = ["db", "volume", "network"]
        if self.test.lease_code == 0:
            if args[1] == "start":
                self.test.db = "c1"
            elif args[1] == "stop":
                self.test.db = None
                self.test.resources.pop(self.project, None)
            elif args[1:3] == ["volume", "rm"]:
                self.test.markers.pop(self.project, None)
        return subprocess.CompletedProcess(args, self.test.lease_code)


class CommandTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.record = self.root / ".dev" / "verify-stack.json"
        self.dev_record = self.root / ".dev" / "dev-stack.json"
        self.calls = []
        self.events = []
        self.leases = []
        self.claims = []
        self.held = set()
        self.on_claim = None
        self.serving = set()
        self.busy_ports = set()
        self.markers = {}
        self.resources = {}
        self.gap = ([], [])
        self.docker_down = None
        self.claim_owner = ""
        self.db = None
        self.codes = {"start": 0, "playwright": 0, "harness": 0}
        self.stats = {"passed": 5, "skipped": 0}
        self.during_playwright = None
        self.lease_code = 0

        def claim(project, purpose):
            if project in self.held:
                raise stack_lock.StackBusy(f"Supabase project '{project}' is in use by another run.")
            self.claims.append(project)
            self.held.add(project)
            self.events.append(("claimed", project))
            if self.on_claim:
                self.on_claim()
            return FakeLease(self, project)

        patches = [
            mock.patch.object(commands, "ROOT", self.root),
            mock.patch.object(commands, "DEV_RECORD", self.dev_record),
            mock.patch.object(commands, "WINDOWS", False),
            mock.patch.object(commands, "run", side_effect=self.fake_run),
            mock.patch.object(commands, "serve", side_effect=lambda *a: self.calls.append(("serve", a)) or 0),
            mock.patch.object(commands, "require_checkout", return_value=None),
            mock.patch.object(commands, "pnpm", return_value="pnpm"),
            mock.patch.object(commands, "tool", side_effect=lambda name, _hint: name),
            mock.patch.object(commands.secrets, "token_hex", side_effect=lambda n: "run1" if n == 3 else RUN),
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
        self.resources[project] = ["db", "volume", "network"]

    def fake_run(self, args, **kwargs):
        args = [str(arg) for arg in args]
        script = Path(args[1]).name if len(args) > 1 else ""
        if args[0] == "node":
            self.assertEqual((Path(args[1]), args[2]), (commands.PLAYWRIGHT, "test"))
            env = kwargs["env"]
            self.assertEqual(args[-2:], ["--add-reporter", str(commands.COUNTS_REPORTER)])
            self.calls.append(("playwright", args[3:-2], env))
            self.events.append(("playwright", set(self.held)))
            if self.during_playwright:
                self.during_playwright()
            if self.stats is not None:
                Path(env["E2E_RESULTS_FILE"]).write_text(json.dumps(self.stats), encoding="utf-8")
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
    def test_a_pass_deletes_the_project_this_run_started_under_one_claim(self):
        code, out, _ = self.main("test:smoke")
        self.assertEqual(code, 0)
        self.assertEqual(self.calls[0], ("start", PROJECT))
        _, args, env = self.calls[1]
        self.assertEqual(args, ["e2e/smoke/"])
        self.assertEqual((env["SUPABASE_PROJECT_ID"], env["PLAYWRIGHT_HTML_OPEN"], env["npm_lifecycle_event"]),
                         (PROJECT, "never", "e2e"))
        self.assertEqual(json.loads(env["PHEME_BROWSER_CLAIM"]),
                         {**FakeLease(self, PROJECT).reservation, "apiUrl": "http://127.0.0.1:45321"})
        self.assertEqual(self.events, [
            ("claimed", PROJECT), ("lease", PROJECT, "volume"), ("lease", PROJECT, "start"),
            ("playwright", {PROJECT}), ("lease", PROJECT, "stop"),
            ("lease", PROJECT, "volume"), ("released", PROJECT),
        ])
        self.assertFalse(self.record.exists())
        self.assertIn("next dev): 5 passed, 0 skipped", out)

    def test_arguments_reach_playwright_and_production_runs_its_own_script(self):
        # The root npm script's event, as Windows Python reports it.
        with mock.patch.dict("os.environ", {"NPM_LIFECYCLE_EVENT": "test:e2e:prod", "npm_lifecycle_script": "x"}):
            self.main("test:e2e:prod", "e2e/hygiene/", "-g", "a b", "--keep")
        _, args, env = self.calls[1]
        self.assertEqual(args, ["e2e/hygiene/", "-g", "a b"])
        self.assertEqual([key for key in env if key.upper().startswith("NPM_LIFECYCLE_")], ["npm_lifecycle_event"])
        self.assertEqual((env["npm_lifecycle_event"], env["E2E_REQUIRE_PRODUCTION"]), ("e2e:prod", "1"))
        self.main("test:e2e", "--headed")
        self.assertEqual(self.calls[-1][1], ["--headed"])
        self.assertEqual(self.calls[-1][2]["npm_lifecycle_event"], "e2e")
        self.assertNotIn("E2E_REQUIRE_PRODUCTION", self.calls[-1][2])

    def test_a_failure_keeps_the_project_and_says_how_to_remove_this_run(self):
        self.codes["playwright"] = 1
        code, _, err = self.main("test:e2e", "e2e/betting/")
        self.assertEqual(code, 1)
        self.assertEqual(self.kinds(), ["start", "playwright"])
        self.assertEqual(len(self.leases), 2)
        self.assertTrue(self.record.exists())
        self.assertIn(f"Kept {PROJECT}", err)
        self.assertIn(f"verify_stack.py stop --run-id {RUN}", err)

    def test_keep_retains_a_passing_project(self):
        code, out, _ = self.main("test:smoke", "--keep")
        self.assertEqual(code, 0)
        self.assertEqual(self.kinds(), ["start", "playwright"])
        self.assertTrue(self.record.exists())
        self.assertIn("--keep", out)

    def test_an_existing_project_is_reused_under_its_claim_and_left_running(self):
        self.write_record()
        self.serving = {PROJECT}
        code, out, _ = self.main("test:smoke")
        self.assertEqual(code, 0)
        self.assertEqual((self.kinds(), self.claims, self.leases), (["playwright"], [PROJECT], []))
        self.assertTrue(self.record.exists())
        self.assertIn("stays", out)

    def test_another_run_cannot_reuse_the_project_before_teardown(self):
        later = []

        def second_run():
            self.during_playwright = None
            for argv in (("test:e2e",), ("test:smoke", "--keep")):
                later.append(self.main(*argv))

        self.during_playwright = second_run
        code, _, _ = self.main("test:smoke")
        self.assertEqual(code, 0)
        self.assertEqual([result[0] for result in later], [stack_lock.BUSY] * 2)
        self.assertTrue(all("in use by another run" in result[2] for result in later))
        self.assertEqual(self.kinds(), ["start", "playwright"])
        self.assertFalse(self.record.exists())

    def test_startup_claim_stays_held_before_readiness(self):
        results = []
        say = commands.say

        def after_start(command, message):
            if message.startswith("Started "):
                self.codes["playwright"] = 1
                results.append(self.main("test:e2e"))
                self.codes["playwright"] = 0
                results.append(self.main("test:smoke", "--keep"))
            say(command, message)

        with mock.patch.object(commands, "say", after_start):
            self.assertEqual(self.main("test:smoke")[0], 0)
        self.assertEqual([code for code, _, _ in results], [stack_lock.BUSY] * 2)
        self.assertTrue(all("stop --run-id" not in err for _, _, err in results))
        self.assertEqual(self.kinds(), ["start", "playwright"])

    def test_same_name_replacement_after_start_is_not_adopted(self):
        create = verify_stack.create

        def replace(*args):
            create(*args)
            self.write_record(run_id="b" * 32)

        with mock.patch.object(verify_stack, "create", replace):
            code, _, err = self.main("test:smoke")
        self.assertEqual(code, 1)
        self.assertEqual(self.kinds(), ["start"])
        self.assertEqual(verify_stack.read_record(), (PROJECT, "b" * 32))
        self.assertIn(f"record no longer names {PROJECT}", err)
        self.assertNotIn("stop --run-id", err)

    def test_a_record_created_before_startup_is_not_overwritten(self):
        self.on_claim = lambda: self.write_record("pheme-verify-other")
        code, _, err = self.main("test:smoke")
        self.assertEqual(code, stack_lock.FAILED)
        self.assertEqual(self.leases, [])
        self.assertEqual(verify_stack.read_record()[0], "pheme-verify-other")
        self.assertNotIn("stop --run-id", err)

    def test_a_stale_record_is_refused_before_anything_runs(self):
        self.write_record()
        del self.markers[PROJECT]
        code, _, err = self.main("test:smoke")
        self.assertEqual(code, stack_lock.FAILED)
        self.assertEqual((self.calls, self.claims), ([], []))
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
        self.assertEqual((self.kinds(), self.claims), (["start"], [PROJECT]))
        self.assertTrue(self.record.exists())
        self.assertIn("Interrupted", err)
        self.assertIn("claim recovery", err)
        self.assertIn(f"stop --run-id {RUN}", err)

    def test_a_failed_teardown_fails_the_run(self):
        self.during_playwright = lambda: setattr(self, "lease_code", 1)
        code, _, err = self.main("test:smoke")
        self.assertEqual(code, stack_lock.FAILED)
        self.assertIn("incomplete", err)
        self.assertIn(f"stop --run-id {RUN}", err)
        self.assertTrue(self.record.exists())

    def test_teardown_deletes_nothing_once_the_record_names_another_project(self):
        self.during_playwright = lambda: self.write_record("pheme-verify-later", "b" * 32)
        code, _, err = self.main("test:smoke")
        self.assertEqual(code, stack_lock.FAILED)
        self.assertEqual(len(self.leases), 2)
        self.assertEqual(json.loads(self.record.read_text())["project"], "pheme-verify-later")
        self.assertIn(f"record no longer names {PROJECT}", err)

    def test_a_project_behind_the_migrations_is_kept_untested(self):
        self.gap = (["20991231000000"], [])
        code, _, err = self.main("test:smoke")
        self.assertEqual(code, 1)
        self.assertEqual(self.kinds(), ["start"])
        self.assertIn("1 migrations missing", err)
        self.assertIn(f"Kept {PROJECT}", err)

    def test_a_selection_that_only_skipped_is_not_a_pass(self):
        self.stats = {"passed": 0, "skipped": 4}
        code, out, err = self.main("test:e2e", "e2e/hygiene/")
        self.assertEqual(code, 1)
        self.assertIn("No test ran", err)
        self.assertIn("4 skipped, and a skip is not a pass", err)
        self.assertNotIn("passed", out)
        # Nothing failed, so there is nothing to inspect.
        self.assertFalse(self.record.exists())

    def test_some_skips_still_pass_and_say_so(self):
        self.stats = {"passed": 3, "skipped": 2}
        code, out, _ = self.main("test:e2e", "e2e/hygiene/")
        self.assertEqual(code, 0)
        self.assertIn("3 passed, 2 skipped", out)
        self.assertIn("npm run test:e2e:prod runs them", out)

    def test_missing_results_are_inconclusive_and_keep_the_project(self):
        self.stats = None
        code, out, err = self.main("test:smoke")
        self.assertNotEqual(code, 0)
        self.assertIn("inconclusive", err)
        self.assertNotIn("passed", out)
        self.assertTrue(self.record.exists())

    def test_listing_is_successful_discovery_even_when_every_result_is_skipped(self):
        self.stats = {"passed": 0, "skipped": 1}
        code, out, err = self.main("test:e2e", "--list", "-g", "betting")
        self.assertEqual(code, 0)
        self.assertIn("Listed", out)
        self.assertNotIn("passed", out)
        self.assertNotIn("skip", out + err)
        self.assertFalse(self.record.exists())

    @unittest.skipUnless(commands.PLAYWRIGHT.exists() and NODE, "needs the frontend dependencies")
    def test_custom_reporter_preserves_real_playwright_outcomes(self):
        package = json.dumps(str(commands.PLAYWRIGHT.parent))
        (self.root / "sample.spec.js").write_text(
            f"const {{test}} = require({package});\n"
            "test('skips', () => test.skip(true, 'production only'));\n"
            "test('passes', () => {});\n")

        def playwright(args, *, env, cwd):
            env.update(SYSTEM_ROOT, USERPROFILE=str(self.root), HOME=str(self.root), TEMP=str(self.root))
            result = subprocess.run([NODE, *args[1:]], cwd=self.root, env=env,
                                    text=True, capture_output=True, check=False)
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
            return result.returncode

        self.write_record()
        self.serving = {PROJECT}
        with mock.patch.object(commands, "run", playwright):
            code, _, err = self.main("test:e2e", "--reporter=dot", "-g", "skips")
            self.assertEqual(code, 1)
            self.assertIn("1 skipped", err)
            code, out, _ = self.main("test:e2e", "--reporter", "dot")
            self.assertEqual(code, 0)
            self.assertIn("1 passed, 1 skipped", out)

    def test_settings_that_disable_managed_servers_are_refused(self):
        for name in ("CI", "PLAYWRIGHT_BASE_URL"):
            with self.subTest(name=name), mock.patch.dict("os.environ", {name: "1"}):
                self.assertEqual(self.main("test:smoke")[0], 1)
        self.assertEqual(self.calls, [])

    def test_shell_settings_cannot_redirect_the_run(self):
        shell = {"SUPABASE_PROJECT_ID": "pheme", "E2E_SUPABASE_URL": "http://127.0.0.1:55321",
                 "PHEME_VERIFY_STACK_CHECKOUT": "/elsewhere", "PHEME_BROWSER_CLAIM": '{"token": "theirs"}'}
        with mock.patch.dict("os.environ", shell):
            self.main("test:smoke")
        env = self.calls[1][2]
        self.assertEqual(env["SUPABASE_PROJECT_ID"], PROJECT)
        self.assertNotIn("E2E_SUPABASE_URL", env)
        self.assertNotIn("PHEME_VERIFY_STACK_CHECKOUT", env)
        self.assertEqual(json.loads(env["PHEME_BROWSER_CLAIM"])["token"], "t" * 64)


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

    def test_dev_local_does_not_record_a_pheme_another_checkout_started_meanwhile(self):
        def started_elsewhere():
            self.serving, self.db = {"pheme"}, "theirs"

        self.on_claim = started_elsewhere
        code, out, _ = self.main("dev:local")
        self.assertEqual(code, 0)
        self.assertEqual(self.leases, [])
        self.assertFalse(self.dev_record.exists())
        self.assertIn("did not start it", out)

    def test_dev_local_refuses_a_partly_running_pheme(self):
        for record, advice in ((False, "This checkout did not start it"), (True, "npm run dev:stop stops it")):
            with self.subTest(record=record):
                self.db = "c1"
                if record:
                    self.write_dev_record()
                code, _, err = self.main("dev:local")
                self.assertEqual(code, stack_lock.BUSY)
                self.assertIn("only partly running", err)
                self.assertIn(advice, err)
                self.assertEqual(self.dev_record.exists(), record)
        self.assertEqual((self.leases, self.kinds()), ([], []))

    def test_dev_local_refuses_busy_ports_before_starting_anything(self):
        for busy, serving in (({3000}, set()), (set(), {"pheme-verify-other"})):
            with self.subTest(busy=busy, serving=serving):
                self.busy_ports, self.serving = busy, serving
                self.assertEqual(self.main("dev:local")[0], stack_lock.BUSY)
        self.assertEqual((self.claims, self.calls), ([], []))

    def test_dev_local_refuses_a_port_held_on_either_loopback_address(self):
        for family, host in ((socket.AF_INET, "127.0.0.1"), (socket.AF_INET6, "::1")):
            with self.subTest(host=host), mock.patch.dict("os.environ", SYSTEM_ROOT):
                try:
                    listener = socket.socket(family)
                    listener.bind((host, 0))
                except OSError:
                    self.skipTest(f"{host} is unavailable")
                self.addCleanup(listener.close)
                listener.listen()
                port = listener.getsockname()[1]
                with mock.patch.object(commands, "port_in_use", lambda p, port=port: p == port and PORT_IN_USE(p)), \
                        mock.patch.dict("os.environ", {"PHEME_DEV_FRONTEND_PORT": str(port)}):
                    code, _, err = self.main("dev:local")
                self.assertEqual(code, stack_lock.BUSY)
                self.assertIn(f"Port {port} is already in use", err)
        self.assertEqual((self.claims, self.calls), ([], []))

    def test_servers_ignore_shell_settings_that_point_elsewhere(self):
        (self.root / "frontend").mkdir()
        (self.root / "frontend/.env.local").write_text(
            f"NEXT_PUBLIC_SUPABASE_URL={commands.API_URL}\nNEXT_PUBLIC_SUPABASE_ANON_KEY=local\n")
        hosted = "https://abcdefghijklmnopqrst.supabase.co"
        shell = {"supabase_url": hosted, "SUPABASE_KEY": "hosted", "Supabase_Service_Role_Key": "hosted",
                 "NEXT_PUBLIC_SUPABASE_URL": hosted, "NEXT_PUBLIC_SUPABASE_ANON_KEY": "hosted",
                 "NEXT_PUBLIC_API_URL": "https://api.example.com", "CONTACT_SMTP_HOST": "smtp.example.com"}
        with mock.patch.dict("os.environ", shell), contextlib.redirect_stdout(io.StringIO()) as out:
            backend, frontend = commands.server_envs("dev:local", 8200, 3200)
        targets = commands.DATABASE_SETTINGS | {name.lower() for name in commands.FRONTEND_TARGETS}
        self.assertFalse([key for key in backend if key.lower() in targets])
        self.assertEqual(frontend["NEXT_PUBLIC_SUPABASE_URL"], commands.API_URL)
        self.assertEqual(frontend["NEXT_PUBLIC_SUPABASE_ANON_KEY"], "local")
        self.assertFalse([key for key in frontend if key.lower() in commands.DATABASE_SETTINGS])
        self.assertEqual(frontend["NEXT_PUBLIC_API_URL"], "http://localhost:8200")
        self.assertEqual(json.loads(backend["CORS_ORIGINS"]), ["http://localhost:3200"])
        self.assertEqual({backend.get("CONTACT_SMTP_HOST"), frontend.get("CONTACT_SMTP_HOST")}, {"smtp.example.com"})
        self.assertIn("Ignoring NEXT_PUBLIC_SUPABASE_URL", out.getvalue())

    @unittest.skipUnless((commands.FRONTEND / "node_modules/next").is_dir() and NODE,
                         "needs the frontend dependencies")
    def test_next_development_file_cannot_redirect_dev_local(self):
        folder = self.root / "frontend"
        folder.mkdir()
        (folder / ".env.local").write_text(
            f"NEXT_PUBLIC_SUPABASE_URL={commands.API_URL}\nNEXT_PUBLIC_SUPABASE_ANON_KEY=local\n")
        (folder / ".env.development.local").write_text(
            "NEXT_PUBLIC_SUPABASE_URL=https://example.invalid\nNEXT_PUBLIC_SUPABASE_ANON_KEY=other\n")
        _, env = commands.server_envs("dev:local", 8000, 3000)
        probe = """
const load = require('node:module').createRequire(require.resolve('next/package.json'));
const { combinedEnv: env } = load('@next/env').loadEnvConfig(process.argv[1], true);
console.log(JSON.stringify([env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY]));
"""
        result = subprocess.check_output([NODE, "-e", probe, folder], cwd=commands.FRONTEND,
                                         env={**SYSTEM_ROOT, **env}, text=True)
        self.assertEqual(json.loads(result), [commands.API_URL, "local"])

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
    def test_playwright_receives_filters_unchanged(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        cli, seen = Path(tmp.name) / "cli.js", Path(tmp.name) / "argv.json"
        cli.write_text("require('fs').writeFileSync(process.env.SEEN, JSON.stringify(process.argv.slice(2)))")
        # Characters a Windows batch launcher would read as shell syntax.
        filters = ["-g", "betting|governance", "a (b) & c", "100%", "%PATH%", "^x", 'say "hi"', "<in>"]
        with mock.patch.object(commands, "PLAYWRIGHT", cli):
            argv = commands.playwright_command(shutil.which("node"), ["e2e/smoke/"], filters)
        self.assertEqual(commands.run(argv, env={**os.environ, "SEEN": str(seen)}), 0)
        self.assertEqual(json.loads(seen.read_text())[:-2], ["test", "e2e/smoke/", *filters])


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

    def test_diagnostics_run_without_a_venv_and_write_no_bytecode(self):
        (self.root / "scripts" / "diagnostics.py").write_text(
            "import json, sys\n"
            "print(json.dumps([sys.argv[1:], sys.flags.dont_write_bytecode]))\n", encoding="utf-8")
        (self.root / "sitecustomize.py").write_text("pass", encoding="utf-8")
        for command in ("doctor", "docker:status"):
            result = self.launch(command, PYTHONPATH=str(self.root), PYTHONDONTWRITEBYTECODE="")
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(json.loads(result.stdout), [[command], 1])
            self.assertFalse((self.root / "__pycache__").exists())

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

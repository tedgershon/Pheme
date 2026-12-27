"""Tests for npm run doctor and docker:status. Needs no Docker.

    python scripts/test_diagnostics.py

The fake Docker answers only listings and reads, so any other call fails the
test. Checkouts are temporary, and each run must leave theirs unchanged.
"""

import contextlib
import io
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))

import commands  # noqa: E402
import diagnostics  # noqa: E402
from commands import stack_lock, verify_stack  # noqa: E402

RUN = "a" * 32
MINE = "pheme-verify-mine"
SECRET = "SENTINEL-do-not-print"


class Docker:
    def __init__(self):
        self.containers = []
        self.volumes = []
        self.markers = {}
        self.databases = {}
        self.migrations = []
        self.error = None
        self.error_on = ()

    def add(self, name, state="running", status="Up 2 minutes (healthy)", ports="", project="", owner=""):
        ident = f"id{len(self.containers)}"
        self.containers.append([ident, name, state, status, ports, project, owner])
        return ident

    def stack(self, project, port=None, **services):
        for service in ("db", "kong", "auth", "rest", "storage", "inbucket"):
            ports = f"0.0.0.0:{port}->8000/tcp, [::]:{port}->8000/tcp" if service == "kong" and port else ""
            self.add(f"supabase_{service}_{project}", project=project, ports=ports, **services.get(service, {}))
        self.volumes.append(project)

    def claim(self, project, checkout, state="running", status="Up 1 minute", purpose="the browser suite"):
        return self.add(f"pheme-verification-{project}", state, status,
                        owner=f"{purpose} (pid 4242, checkout {checkout})")

    def __call__(self, *args):
        def done(out="", code=0, err=""):
            return subprocess.CompletedProcess(args, code, out, err)

        if self.error and args[:len(self.error_on)] == self.error_on:
            return done(code=1, err=self.error)
        if args[0] == "info":
            return done("29.0.0")
        if args[:2] == ("ps", "--all"):
            return done("".join("\t".join(row) + "\n" for row in self.containers))
        if args[:3] == ("volume", "ls", "--filter"):
            return done("".join(f"{project}\n" for project in self.volumes))
        if args[:3] == ("volume", "ls", "--quiet"):
            run = args[-1].rsplit("=", 1)[1] if "--filter" in args else None
            return done("".join(f"pheme-verify-owner-{name}\n" for name, owner in self.markers.items()
                                if run in (None, owner)))
        if args[0] == "exec" and args[-1].startswith("select "):
            return done("\n".join(self.migrations))
        if args[:2] == ("container", "inspect") and args[3] == "{{.Id}}":
            found = self.databases.get(args[-1])
            return done(found) if found else done(code=1, err="Error: No such container")
        raise AssertionError(f"not a read: docker {' '.join(args)}")


class DiagnosticTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.docker = Docker()
        self.busy_ports = set()
        self.installed = {"docker"}
        self.write("supabase/migrations/20260101000000_first.sql", "")
        self.docker.migrations = ["20260101000000"]
        patches = [
            mock.patch.object(commands, "ROOT", self.root),
            mock.patch.object(commands, "FRONTEND", self.root / "frontend"),
            mock.patch.object(commands, "PLAYWRIGHT", self.root / "frontend/node_modules/@playwright/test/cli.js"),
            mock.patch.object(commands, "DEV_RECORD", self.root / ".dev/dev-stack.json"),
            mock.patch.object(commands, "docker", side_effect=self.docker),
            mock.patch.object(commands, "port_in_use", side_effect=lambda port: port in self.busy_ports),
            mock.patch.object(verify_stack, "ROOT", self.root),
            mock.patch.object(verify_stack, "RECORD", self.root / ".dev/verify-stack.json"),
            mock.patch.object(stack_lock, "docker", side_effect=self.docker),
            mock.patch.object(diagnostics.shutil, "which",
                              side_effect=lambda name: name if name in self.installed else None),
            mock.patch.dict("os.environ", {}, clear=True),
        ]
        for patch in patches:
            patch.start()
            self.addCleanup(patch.stop)

    def write(self, path, text):
        target = self.root / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(text, encoding="utf-8")

    def files(self):
        return {path.relative_to(self.root).as_posix(): path.read_bytes()
                for path in self.root.rglob("*") if path.is_file()}

    def run_command(self, command):
        before = self.files()
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = diagnostics.main([command])
        self.assertEqual(self.files(), before)
        return code, out.getvalue() + err.getvalue()

    def local_settings(self, port=45321):
        url = f"http://127.0.0.1:{port}"
        self.write("backend/.env", f"supabase_url={url}\nsupabase_key=anon\nsupabase_service_role_key=role\n")
        self.write("frontend/.env.local", f"NEXT_PUBLIC_SUPABASE_URL={url}\nNEXT_PUBLIC_SUPABASE_ANON_KEY=anon\n")

    def record(self, project=MINE):
        self.write(".dev/verify-stack.json",
                   json.dumps({"project": project, "checkout": str(self.root), "run_id": RUN}))


class DockerStatus(DiagnosticTest):
    def test_a_healthy_project_of_this_checkout_needs_no_action(self):
        self.local_settings()
        self.record()
        self.docker.markers[MINE] = RUN
        self.docker.stack(MINE, 45321)
        code, out = self.run_command("docker:status")
        self.assertEqual(code, 0, out)
        self.assertIn(f"{MINE}: browser verification", out)
        self.assertIn("state: running, API on port 45321; ready", out)
        self.assertIn("migrations: match this checkout", out)
        self.assertIn("owner: this checkout", out)
        self.assertIn(f"stop --run-id {RUN}", out)
        self.assertIn("Nothing needs action.", out)

    def test_the_harness_does_not_stand_in_for_the_app_database(self):
        self.local_settings()
        self.docker.stack("pheme-migrations", 55321)
        code, out = self.run_command("docker:status")
        self.assertEqual(code, 1, out)
        self.assertIn("expect the local API on port 45321, but nothing serves it", out)
        self.assertIn("pheme-migrations is running on port 55321: that is the SQL harness", out)
        self.assertIn("npm run dev:local", out)
        self.assertIn("owner: unknown", out)

    def test_an_unrelated_project_on_the_api_port_is_left_to_its_owner(self):
        self.docker.stack("other-app", 45321)
        self.docker.migrations = []
        code, out = self.run_command("docker:status")
        self.assertEqual(code, 0, out)
        self.assertIn("45321  local API: apps and browser tests  served by Docker project other-app", out)
        self.assertIn("other-app: not one of this repository's project names", out)
        self.assertIn("Leave it to whoever started it.", out)
        self.assertNotIn("migrations:", out)

    def test_only_a_harness_project_is_identified_as_the_sql_harness(self):
        self.local_settings()
        self.docker.stack("other-app", 55321)
        _, out = self.run_command("docker:status")
        self.assertIn("served by Docker project other-app", out)
        self.assertNotIn("that is the SQL harness", out)

    def test_the_api_port_and_required_services_must_be_present(self):
        self.docker.stack("pheme")
        self.docker.containers = [row for row in self.docker.containers if row[1] != "supabase_auth_pheme"]
        code, out = self.run_command("docker:status")
        self.assertEqual(code, 1, out)
        self.assertIn("not ready", out)
        self.assertIn("auth is missing", out)
        self.assertIn("API port 45321 is not published", out)

    def test_an_unreadable_migration_history_leaves_readiness_unknown(self):
        self.docker.stack("pheme", 45321)
        with mock.patch.object(commands, "migration_gap", side_effect=commands.CommandError(SECRET)):
            code, out = self.run_command("docker:status")
        self.assertEqual(code, 2, out)
        self.assertIn("readiness unknown", out)
        self.assertNotIn(SECRET, out)
        self.assertNotIn("Nothing needs action", out)

    def test_busy_ports_name_what_can_be_verified(self):
        self.busy_ports = {45321, 3000, 8000}
        self.write(".dev/backend.state", f"root={self.root}\nport=8000\n")
        self.write(".dev/frontend.state", "root=/another/checkout\nport=3000\n")
        code, out = self.run_command("docker:status")
        self.assertEqual(code, 1, out)
        self.assertIn("Port 45321 is held outside Docker", out)
        self.assertRegex(out, r"3000 +development frontend +in use by a process outside Docker; owner unknown")
        self.assertRegex(out, r"8000 +development backend +in use; npm run dev recorded this port here")
        self.assertRegex(out, r"3100 +browser-test frontend +free")

    def test_a_clean_exit_is_released_and_an_interrupted_writer_is_uncertain(self):
        self.docker.claim("test-old", self.root, "exited", "Exited (42) 3 days ago")
        code, out = self.run_command("docker:status")
        self.assertEqual(code, 0, out)
        self.assertIn("Claims released cleanly, with no project (no action needed): test-old", out)

        self.docker.stack("pheme-migrations", 55321)
        ident = self.docker.claim("pheme-migrations", "/elsewhere", "exited", "Exited (1) 1 hour ago")
        code, out = self.run_command("docker:status")
        self.assertEqual(code, 1, out)
        self.assertIn("claim: UNCERTAIN (Exited (1) 1 hour ago)", out)
        self.assertIn("next:  Settle its claim first", out)
        self.assertIn("Another checkout held it: ask its owner first.", out)
        self.assertIn(f"remove only container {ident} as docs/MIGRATIONS.md#reproducible-verification", out)

    def test_an_active_claim_means_waiting(self):
        self.docker.stack("pheme-verify-theirs", 45321, auth={"status": "Up 1 second (health: starting)"})
        self.docker.claim("pheme-verify-theirs", "C:\\Users\\someone\\p1",
                          purpose="C:\\Users\\someone\\python.exe")
        code, out = self.run_command("docker:status")
        self.assertEqual(code, 0, out)
        self.assertIn("claim: active, held by python.exe (pid 4242), checkout ~\\p1", out)
        self.assertIn("Wait for that run to finish, or contact its owner.", out)
        self.assertIn("not ready: auth is still starting", out)
        self.assertNotIn("someone", out)

    def test_a_claim_takes_precedence_over_record_and_migration_recovery(self):
        self.record()
        self.docker.markers[MINE] = RUN
        self.docker.claim(MINE, self.root)
        code, out = self.run_command("docker:status")
        self.assertEqual(code, 0, out)
        self.assertNotIn("stale", out)
        self.assertNotIn("stop --run-id", out)

        self.docker.stack(MINE, 45321)
        self.docker.migrations = []
        for state, status in (("running", "Up"), ("created", "Created"), ("exited", "Exited (1)")):
            with self.subTest(state=state):
                self.docker.containers[0][2:4] = [state, status]
                code, out = self.run_command("docker:status")
                self.assertEqual(code, 1 if state == "exited" else 0, out)
                self.assertIn("not ready", out)
                self.assertNotIn("stop --run-id", out)

    def test_a_foreign_record_cannot_identify_a_replacement_database(self):
        self.write(".dev/dev-stack.json", json.dumps({"checkout": "/elsewhere", "container": "old"}))
        self.docker.databases["supabase_db_pheme"] = "replacement"
        self.docker.stack("pheme", 45321)
        _, out = self.run_command("docker:status")
        self.assertIn("owner: unknown", out)
        self.assertNotIn("Run npm run dev:stop", out)

    def test_stale_records_are_reported_with_their_recovery(self):
        self.record("pheme-verify-gone")
        self.write(".dev/dev-stack.json", json.dumps({"checkout": str(self.root), "container": "old"}))
        code, out = self.run_command("docker:status")
        self.assertEqual(code, 1, out)
        self.assertIn(".dev/verify-stack.json is stale: pheme-verify-gone no longer exists", out)
        self.assertIn("section 9", out)
        self.assertIn(".dev/dev-stack.json is stale", out)

    def test_a_dev_project_behind_the_checkout_says_how_to_keep_its_data(self):
        self.write(".dev/dev-stack.json", json.dumps({"checkout": str(self.root), "container": "db1"}))
        self.docker.databases["supabase_db_pheme"] = "db1"
        self.docker.stack("pheme", 45321)
        self.docker.migrations = []
        code, out = self.run_command("docker:status")
        self.assertEqual(code, 1, out)
        self.assertIn("started by npm run dev:local in this checkout", out)
        self.assertIn("1 of this checkout's are not applied, from 20260101000000", out)
        self.assertIn("keeps the data", out)

    def test_an_unreachable_engine_still_reports_files_and_ports(self):
        self.local_settings()
        self.busy_ports = {8000}
        self.docker.error = f"permission denied connecting to ssh://{SECRET}@host"
        code, out = self.run_command("docker:status")
        self.assertEqual(code, 2, out)
        self.assertIn("backend (backend/.env): local Docker stack (port 45321)", out)
        self.assertRegex(out, r"8000 +development backend +in use; owner unknown")
        self.assertIn("this user may not use the Docker engine", out)
        self.assertNotIn(SECRET, out)

    def test_late_docker_failures_do_not_print_engine_errors(self):
        self.record()
        self.write(".dev/dev-stack.json", json.dumps({"checkout": str(self.root), "container": "db1"}))
        self.docker.error = f"permission denied ssh://{SECRET}@host"
        for operation in (("volume", "ls", "--quiet"), ("container", "inspect")):
            with self.subTest(operation=operation):
                self.docker.error_on = operation
                code, out = self.run_command("docker:status")
                self.assertNotIn(SECRET, out)
                self.assertEqual(code, 2, out)

    def test_secrets_in_files_and_the_shell_are_never_printed(self):
        hosted = "https://abcdefghijklmnopqrst.supabase.co"
        self.write("backend/.env", "".join(f"{key}={SECRET}\n" for key in (
            "supabase_key", "supabase_service_role_key", "contact_recipient", "contact_sender",
            "contact_smtp_host", "contact_smtp_username", "contact_smtp_password")) + f"supabase_url={hosted}\n")
        self.write("frontend/.env.local", f"NEXT_PUBLIC_SUPABASE_URL=https://{SECRET}.example\n"
                                          f"NEXT_PUBLIC_SUPABASE_ANON_KEY={SECRET}\n")
        with mock.patch.dict("os.environ", {"SUPABASE_KEY": SECRET, "CONTACT_SMTP_PASSWORD": SECRET,
                                            "E2E_SUPABASE_SERVICE_ROLE_KEY": SECRET}):
            code, out = self.run_command("docker:status")
        self.assertEqual(code, 1, out)
        self.assertIn("hosted project abcdefghijklmnopqrst", out)
        self.assertIn("MISMATCH", out)
        self.assertNotIn(SECRET, out)


class Doctor(DiagnosticTest):
    def setUp(self):
        super().setUp()
        self.answers = {"node": "v20.19.0", "pnpm": "9.15.0"}
        self.installed = {"docker", "node", "pnpm"}
        browser = self.root / "browsers/chromium-1"
        self.listing = f"Chrome (playwright chromium v1)\n  Install location:    {browser}\n"
        patch = mock.patch.object(diagnostics, "probe", side_effect=self.probe)
        patch.start()
        self.addCleanup(patch.stop)

    def probe(self, args, **_kwargs):
        args = [str(arg) for arg in args]
        if args[0].endswith(("python", "python.exe")):
            if not Path(args[0]).exists():
                return None
            return "3.12.4" if "sys.version" in args[-1] else ""
        if "--dry-run" in args:
            return self.listing
        name = "pnpm" if args[0] == "pnpm" else "node"
        return self.answers.get(name)

    def healthy_checkout(self):
        self.write(".venv/Scripts/python.exe" if commands.WINDOWS else ".venv/bin/python", "")
        self.write("package.json", json.dumps({"devDependencies": {"supabase": "1.2.3"}}))
        self.write("node_modules/supabase/package.json", json.dumps({"version": "1.2.3"}))
        self.write("node_modules/supabase/bin/supabase" + (".exe" if commands.WINDOWS else ""), "")
        self.write("frontend/node_modules/@playwright/test/cli.js", "")
        self.write("frontend/node_modules/next/package.json", "{}")
        self.write("browsers/chromium-1/INSTALLATION_COMPLETE", "")

    def test_a_healthy_checkout_is_ready_for_every_task(self):
        self.healthy_checkout()
        code, out = self.run_command("doctor")
        self.assertEqual(code, 0, out)
        self.assertNotIn("MISSING", out)
        self.assertNotIn("blocked", out)

    def test_node_requirements_depend_on_the_task(self):
        self.healthy_checkout()
        for version, frontend, servers in (
            ("v20.1.0", "blocked", "blocked"),
            ("v20.9.0", "blocked", "ready"),
            ("v22.12.0", "ready", "ready"),
            ("v23.0.0", "blocked", "ready"),
            ("v24.0.0", "ready", "ready"),
        ):
            with self.subTest(version=version):
                self.answers["node"] = version
                code, out = self.run_command("doctor")
                self.assertEqual(code, 1 if frontend == "blocked" else 0, out)
                self.assertRegex(out, f"{frontend} +Frontend checks")
                self.assertRegex(out, f"{servers} +Browser tests")
                self.assertRegex(out, f"{servers} +Manual development")
                self.assertRegex(out, "ready +SQL verification")

    def test_a_stopped_engine_blocks_only_the_tasks_that_need_it(self):
        self.healthy_checkout()
        self.docker.error = f"cannot connect to {SECRET}"
        code, out = self.run_command("doctor")
        self.assertEqual(code, 1, out)
        self.assertRegex(out, r"ready +Backend checks")
        self.assertRegex(out, r"ready +Frontend checks")
        self.assertRegex(out, r"blocked +SQL verification \(npm run test:db\): needs Docker\n")
        self.assertNotIn(SECRET, out)

    def test_absent_tools_are_named_for_each_task(self):
        self.write("package.json", json.dumps({"devDependencies": {"supabase": "1.2.3"}}))
        self.installed = set()
        self.answers = {}
        code, out = self.run_command("doctor")
        self.assertEqual(code, 1, out)
        for line in (".venv: missing", "Node.js: missing", "pnpm: missing", "Supabase CLI: not installed",
                     "Frontend dependencies: missing", "Docker: the docker command is not installed"):
            self.assertIn(line, out)
        self.assertIn("needs .venv, Backend dependencies", out)

    def test_a_partial_browser_download_and_another_platforms_venv_are_missing(self):
        self.healthy_checkout()
        (self.root / "browsers/chromium-1/INSTALLATION_COMPLETE").unlink()
        with mock.patch.object(commands, "WINDOWS", not commands.WINDOWS):
            code, out = self.run_command("doctor")
        self.assertEqual(code, 1, out)
        self.assertIn("Playwright Chromium: missing", out)
        self.assertIn(".venv: made on another platform", out)
        self.assertIn("its program for this platform is missing", out)


if __name__ == "__main__":
    unittest.main()

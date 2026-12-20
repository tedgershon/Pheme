"""Tests for the scripts that switch the applications between database targets.

    python scripts/test_configure_env.py

Everything runs in temporary checkouts with fake Supabase CLI output and dummy
credentials; no Docker, network or real environment file is touched.

`ScenarioTests` run the scripts as processes in a temporary tree, so they can
exercise another copy of the scripts: set PHEME_ENV_TEST_SCRIPTS to a directory
holding older `configure_*.py` files to see which scenarios that copy fails.
"""

import contextlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
REPO = HERE.parent
SCRIPTS = Path(os.environ.get("PHEME_ENV_TEST_SCRIPTS", HERE)).resolve()
sys.path.insert(0, str(HERE))

import app_env  # noqa: E402
import configure_hosted_env  # noqa: E402
import configure_local_env  # noqa: E402
import env_status  # noqa: E402

REF = "abcdefghijklmnopqrst"
OTHER_REF = "tsrqponmlkjihgfedcba"
DB_SECRETS = {
    "anon": "dummy-local-anon-key",
    "service": "dummy-local-service-key",
    "jwt": "dummy-local-jwt-secret",
    "hosted_anon": "dummy-hosted-anon-key",
    "hosted_service": "dummy-hosted-service-key",
}
SMTP_PASSWORD = "dummy-smtp-password"
LOCAL_STATUS = {
    "API_URL": "http://127.0.0.1:45321",
    "ANON_KEY": DB_SECRETS["anon"],
    "SERVICE_ROLE_KEY": DB_SECRETS["service"],
    "JWT_SECRET": DB_SECRETS["jwt"],
}
HOSTED_KEYS = [
    {"name": "anon", "api_key": DB_SECRETS["hosted_anon"]},
    {"name": "service_role", "api_key": DB_SECRETS["hosted_service"]},
]
CUSTOM_MAIL = {
    "contact_recipient": "dummy-inbox@dummy.test",
    "contact_sender": "Dummy sender <sender@dummy.test>",
    "contact_smtp_host": "smtp.dummy.test",
    "contact_smtp_port": "465",
    "contact_smtp_username": "dummy-user",
    "contact_smtp_password": SMTP_PASSWORD,
    "contact_smtp_security": "ssl",
    "contact_client_limit_per_hour": "7",
    "contact_overall_limit_per_hour": "70",
}
ALL_PRIVATE = [*DB_SECRETS.values(), SMTP_PASSWORD, "dummy-inbox@dummy.test", "smtp.dummy.test"]

# Runs a script with the Supabase CLI replaced by the output in FAKE_CLI.
RUNNER = """\
import json, os, runpy, subprocess, sys
fake = json.loads(os.environ["FAKE_CLI"])
def fake_run(cmd, **kwargs):
    if fake.get("fail"):
        raise subprocess.CalledProcessError(1, cmd)
    key = "status" if "status" in cmd else "keys"
    return subprocess.CompletedProcess(cmd, 0, stdout=json.dumps(fake[key]), stderr="")
subprocess.run = fake_run
script = sys.argv[1]
sys.argv = sys.argv[1:]
sys.path.insert(0, os.path.dirname(script))
runpy.run_path(script, run_name="__main__")
"""


def make_root(*, backend=None, frontend=None, linked=REF, templates=True) -> Path:
    """A temporary checkout. `backend` and `frontend` are existing file contents."""
    root = Path(tempfile.mkdtemp(prefix="pheme-env-test-"))
    (root / "backend").mkdir()
    (root / "frontend").mkdir()
    if templates:
        shutil.copy(REPO / "backend/.env.example", root / "backend/.env.example")
        shutil.copy(REPO / "frontend/.env.local.example", root / "frontend/.env.local.example")
    if backend is not None:
        (root / "backend/.env").write_bytes(backend)
    if frontend is not None:
        (root / "frontend/.env.local").write_bytes(frontend)
    if linked:
        (root / "supabase/.temp").mkdir(parents=True)
        (root / "supabase/.temp/project-ref").write_text(linked)
    return root


def custom_backend(newline="\n") -> bytes:
    """A developer's backend file: the template plus own SMTP and unrelated settings."""
    text = (REPO / "backend/.env.example").read_text(encoding="utf-8").replace("\r\n", "\n")
    text = re.sub(r"(?m)^SENTRY_DSN=.*$", "SENTRY_DSN=https://dummy@sentry.test/1", text)
    text += "\n# my own notes\ncors_origins=[\"http://localhost:3000\",\"http://localhost:3001\"]\n"
    for key, value in CUSTOM_MAIL.items():
        text = app_env.apply_updates(text, {key: value})
    return text.replace("\n", newline).encode("utf-8")


def files(root: Path) -> dict[str, bytes | None]:
    names = ["backend/.env", "frontend/.env.local"]
    return {n: (root / n).read_bytes() if (root / n).exists() else None for n in names}


def contact(root: Path) -> dict[str, str]:
    values = app_env.load_values(root / "backend/.env")
    return {k: v for k, v in values.items() if k.startswith("contact_")}


def leftovers(root: Path) -> list[str]:
    return sorted(
        p.name for p in root.rglob("*") if p.name.endswith((".next", ".prev"))
    )


class ScenarioTests(unittest.TestCase):
    """Whole-script runs, as a developer switching targets would see them."""

    def setUp(self):
        self.roots = []
        runner_dir = Path(tempfile.mkdtemp(prefix="pheme-env-runner-"))
        self.addCleanup(shutil.rmtree, runner_dir, True)
        self.runner = runner_dir / "runner.py"
        self.runner.write_text(RUNNER)

    def checkout(self, **kwargs) -> Path:
        root = make_root(**kwargs)
        self.roots.append(root)
        self.addCleanup(shutil.rmtree, root, True)
        scripts = root / "scripts"
        scripts.mkdir()
        for source in SCRIPTS.glob("*.py"):
            if not source.name.startswith("test_"):
                shutil.copy(source, scripts / source.name)
        return root

    def run_script(self, root, name, *args, fake=None):
        fake = fake or {"status": LOCAL_STATUS, "keys": HOSTED_KEYS}
        result = subprocess.run(
            [sys.executable, "-I", str(self.runner), str(root / "scripts" / name), *args],
            capture_output=True,
            text=True,
            env={**os.environ, "FAKE_CLI": json.dumps(fake)},
        )
        for private in ALL_PRIVATE:
            self.assertNotIn(private, result.stdout + result.stderr, f"{name} printed a private value")
        return result

    def local(self, root, *args, **kwargs):
        return self.run_script(root, "configure_local_env.py", *args, **kwargs)

    def hosted(self, root, *args, ref=REF, **kwargs):
        return self.run_script(root, "configure_hosted_env.py", "--project-ref", ref, *args, **kwargs)

    def test_round_trip_keeps_the_developers_mail_settings(self):
        root = self.checkout(backend=custom_backend())
        for step in (self.local, self.hosted, self.local):
            result = step(root)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(contact(root), CUSTOM_MAIL)
        values = app_env.load_values(root / "backend/.env")
        self.assertEqual(values["supabase_url"], "http://127.0.0.1:45321")
        self.assertNotIn("supabase_jwt_secret", values)
        self.assertEqual(values["sentry_dsn"], "https://dummy@sentry.test/1")
        text = (root / "backend/.env").read_text()
        self.assertNotIn(DB_SECRETS["jwt"], text)
        self.assertIn("# my own notes", text)
        self.assertIn('http://localhost:3001', text)

    def test_hosted_step_changes_only_the_database_values(self):
        root = self.checkout(backend=custom_backend())
        self.assertEqual(self.local(root).returncode, 0)
        self.assertEqual(self.hosted(root).returncode, 0)
        backend = app_env.load_values(root / "backend/.env")
        frontend = app_env.load_values(root / "frontend/.env.local")
        self.assertEqual(backend["supabase_url"], f"https://{REF}.supabase.co")
        self.assertNotIn("supabase_jwt_secret", backend)
        self.assertEqual(frontend["next_public_supabase_url"], backend["supabase_url"])
        self.assertEqual(frontend["next_public_supabase_anon_key"], DB_SECRETS["hosted_anon"])
        self.assertFalse([k for k in frontend if k.startswith("contact_")])
        self.assertNotIn("supabase_service_role_key", frontend)
        self.assertNotIn(DB_SECRETS["hosted_service"], (root / "frontend/.env.local").read_text())

    def test_repeating_a_selection_changes_nothing(self):
        root = self.checkout(backend=custom_backend())
        for step in (self.local, self.hosted):
            self.assertEqual(step(root).returncode, 0)
            first = files(root)
            self.assertEqual(step(root).returncode, 0)
            self.assertEqual(files(root), first)
        self.assertEqual(leftovers(root), [])

    def test_a_fresh_checkout_gets_mailpit_locally_and_nothing_when_hosted(self):
        local = self.checkout()
        self.assertEqual(self.local(local).returncode, 0)
        self.assertEqual(app_env.mail_mode(contact(local)), "mailpit")
        hosted = self.checkout()
        self.assertEqual(self.hosted(hosted).returncode, 0)
        self.assertEqual(app_env.mail_mode(contact(hosted)), "unconfigured")

    def test_mailpit_mode_is_available_with_a_hosted_database(self):
        root = self.checkout(backend=custom_backend())
        result = self.hosted(root, "--mail", "mailpit")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(app_env.mail_mode(contact(root)), "mailpit")
        self.assertEqual(
            app_env.load_values(root / "backend/.env")["supabase_url"], f"https://{REF}.supabase.co"
        )
        # Mailpit is now the deliberate choice, and later switches keep it.
        for step in (self.local, self.hosted):
            self.assertEqual(step(root).returncode, 0)
            self.assertEqual(app_env.mail_mode(contact(root)), "mailpit")

    def test_local_target_can_replace_custom_settings_on_request(self):
        root = self.checkout(backend=custom_backend())
        self.assertEqual(self.local(root).returncode, 0)
        self.assertEqual(contact(root), CUSTOM_MAIL)
        self.assertEqual(self.local(root, "--mail", "mailpit").returncode, 0)
        self.assertEqual(contact(root), {**CUSTOM_MAIL, **app_env.MAILPIT_SETTINGS})

    def test_the_local_switch_needs_no_jwt_secret(self):
        status = {key: value for key, value in LOCAL_STATUS.items() if key != "JWT_SECRET"}
        root = self.checkout(backend=custom_backend())
        result = self.local(root, fake={"status": status})
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(app_env.load_values(root / "backend/.env")["supabase_key"], DB_SECRETS["anon"])

    def test_a_switch_deletes_the_retired_jwt_secret(self):
        # Earlier versions of the local helper wrote it; the backend ignores it.
        old = custom_backend().replace(
            b"supabase_service_role_key=",
            b"supabase_jwt_secret=dummy-old-jwt-secret\n"
            b"export SUPABASE_JWT_SECRET=duplicate\n"
            b"  export\tSupabase_Jwt_Secret = mixed-case\n"
            b"supabase_service_role_key=",
        )
        for step in (self.local, self.hosted):
            with self.subTest(step.__name__):
                root = self.checkout(backend=old)
                self.assertEqual(step(root).returncode, 0)
                self.assertNotIn("jwt_secret", (root / "backend/.env").read_text().lower())
                self.assertEqual(contact(root), CUSTOM_MAIL)

    def test_missing_configuration_changes_nothing(self):
        cases = {
            "local status lacks a key": lambda r: self.local(
                r, fake={"status": {**LOCAL_STATUS, "SERVICE_ROLE_KEY": ""}}
            ),
            "local API on another port": lambda r: self.local(
                r, fake={"status": {**LOCAL_STATUS, "API_URL": "http://127.0.0.1:54321"}}
            ),
            "the CLI fails": lambda r: self.local(r, fake={"fail": True}),
            "checkout not linked to the project": lambda r: self.hosted(r, ref=OTHER_REF),
            "hosted keys unavailable": lambda r: self.hosted(
                r, fake={"keys": [{"name": "anon", "api_key": "x"}]}
            ),
        }
        for name, run in cases.items():
            with self.subTest(name):
                root = self.checkout(backend=custom_backend(), frontend=b"NEXT_PUBLIC_API_URL=x\n")
                before = files(root)
                self.assertNotEqual(run(root).returncode, 0)
                self.assertEqual(files(root), before)
                self.assertEqual(leftovers(root), [])

    def test_a_missing_frontend_template_leaves_the_backend_untouched(self):
        root = self.checkout(backend=custom_backend(), templates=False)
        before = files(root)
        for script in (self.local, self.hosted):
            self.assertNotEqual(script(root).returncode, 0)
            self.assertEqual(files(root), before)
        self.assertFalse((root / "frontend/.env.local").exists())

    def test_an_unreadable_frontend_file_leaves_the_backend_untouched(self):
        root = self.checkout(backend=custom_backend())
        (root / "frontend/.env.local").mkdir()
        before = (root / "backend/.env").read_bytes()
        self.assertNotEqual(self.local(root).returncode, 0)
        self.assertEqual((root / "backend/.env").read_bytes(), before)

    def test_mail_settings_the_backend_could_not_load_are_refused(self):
        root = self.checkout(backend=custom_backend().replace(b"contact_smtp_port=465", b"contact_smtp_port=abc"))
        before = files(root)
        result = self.hosted(root)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("contact_smtp_port", result.stderr)
        self.assertEqual(files(root), before)

    def test_windows_line_endings_stay_consistent(self):
        root = self.checkout(backend=custom_backend("\r\n"))
        for step in (self.local, self.hosted, self.local):
            self.assertEqual(step(root).returncode, 0)
        data = (root / "backend/.env").read_bytes()
        self.assertEqual(data.count(b"\n"), data.count(b"\r\n"))
        self.assertEqual(contact(root), CUSTOM_MAIL)


class FailedSwitchTests(unittest.TestCase):
    """The pair is replaced together or put back."""

    def setUp(self):
        self.out = io.StringIO()
        self.redirect = contextlib.redirect_stdout(self.out)
        self.redirect.__enter__()
        self.addCleanup(self.redirect.__exit__, None, None, None)

    def root(self, **kwargs):
        root = make_root(**kwargs)
        self.addCleanup(shutil.rmtree, root, True)
        return root

    def local(self, root, replace=os.replace, mail="auto"):
        with mock.patch.object(configure_local_env, "run_cli", return_value=LOCAL_STATUS):
            configure_local_env.configure(root, mail=mail, replace=replace)

    def hosted(self, root, replace=os.replace, mail="auto"):
        with mock.patch.object(configure_hosted_env, "run_cli", return_value=HOSTED_KEYS):
            configure_hosted_env.configure(REF, root, mail=mail, replace=replace)

    @staticmethod
    def fail_from(call_number, error=PermissionError("denied")):
        calls = []

        def replace(source, target):
            calls.append(target)
            if len(calls) >= call_number:
                raise error
            os.replace(source, target)

        return replace

    @staticmethod
    def fail_only(call_number):
        calls = []

        def replace(source, target):
            calls.append(target)
            if len(calls) == call_number:
                raise PermissionError("denied")
            os.replace(source, target)

        return replace

    def test_failure_on_the_second_file_restores_the_first(self):
        root = self.root(backend=custom_backend(), frontend=b"NEXT_PUBLIC_API_URL=http://old\n")
        before = files(root)
        with self.assertRaises(app_env.SwitchError) as caught:
            self.hosted(root, replace=self.fail_only(2))
        self.assertIn("restored", str(caught.exception))
        self.assertEqual(files(root), before)
        self.assertEqual(leftovers(root), [])
        for private in ALL_PRIVATE:
            self.assertNotIn(private, str(caught.exception))
        # Nothing was left half-done: the same switch now succeeds.
        self.hosted(root)
        self.assertEqual(contact(root), CUSTOM_MAIL)

    def test_failure_on_the_second_file_of_a_fresh_checkout_removes_the_first(self):
        root = self.root()
        with self.assertRaises(app_env.SwitchError):
            self.local(root, replace=self.fail_only(2))
        self.assertEqual(files(root), {"backend/.env": None, "frontend/.env.local": None})
        self.assertEqual(leftovers(root), [])

    def test_failure_on_the_first_file_changes_nothing(self):
        root = self.root(backend=custom_backend(), frontend=b"NEXT_PUBLIC_API_URL=x\n")
        before = files(root)
        with self.assertRaises(app_env.SwitchError):
            self.local(root, replace=self.fail_only(1))
        self.assertEqual(files(root), before)
        self.assertEqual(leftovers(root), [])

    def test_a_failed_restore_is_named_and_recoverable(self):
        root = self.root(backend=custom_backend(), frontend=b"NEXT_PUBLIC_API_URL=x\n")
        before = files(root)
        with self.assertRaises(app_env.SwitchError) as caught:
            self.hosted(root, replace=self.fail_from(2))
        message = str(caught.exception)
        self.assertIn("backend/.env.prev", message)
        self.assertIn("move", message)
        self.assertEqual((root / "backend/.env.prev").read_bytes(), before["backend/.env"])
        for private in ALL_PRIVATE:
            self.assertNotIn(private, message)
        # A new switch will not bury the saved copy.
        with self.assertRaises(app_env.SwitchError) as refused:
            self.local(root)
        self.assertIn("did not finish", str(refused.exception))
        self.assertEqual((root / "backend/.env.prev").read_bytes(), before["backend/.env"])
        # Doing what the message says restores the pair, and switching works again.
        os.replace(root / "backend/.env.prev", root / "backend/.env")
        self.assertEqual(files(root), before)
        self.local(root)
        self.assertEqual(contact(root), CUSTOM_MAIL)
        self.assertEqual(leftovers(root), [])

    def test_a_failure_while_staging_changes_nothing(self):
        root = self.root(backend=custom_backend(), frontend=b"NEXT_PUBLIC_API_URL=x\n")
        before = files(root)
        real = app_env._write_durable
        calls = []

        def flaky(path, data):
            calls.append(path)
            if len(calls) == 3:
                raise OSError("disk full")
            real(path, data)

        with mock.patch.object(app_env, "_write_durable", flaky):
            with self.assertRaises(app_env.SwitchError) as caught:
                self.local(root)
        self.assertIn("no files changed", str(caught.exception))
        self.assertEqual(files(root), before)
        self.assertEqual(leftovers(root), [])

    def test_a_backend_only_value_is_never_published_to_the_frontend(self):
        root = self.root()
        backend = app_env.stage(
            root, app_env.BACKEND_ENV, app_env.BACKEND_TEMPLATE,
            {"supabase_url": "u", "supabase_key": "k", "supabase_service_role_key": "svc"},
        )
        leaking = {
            "NEXT_PUBLIC_SUPABASE_URL": "u",
            "NEXT_PUBLIC_SUPABASE_ANON_KEY": "k",
            "NEXT_PUBLIC_API_URL": "http://localhost:8000",
        }
        good = app_env.stage(root, app_env.FRONTEND_ENV, app_env.FRONTEND_TEMPLATE, leaking)
        app_env.validate(backend, good)
        for extra in ({"NEXT_PUBLIC_OTHER": "svc"}, {"supabase_service_role_key": "x"}, {"contact_smtp_host": "h"}):
            bad = app_env.stage(root, app_env.FRONTEND_ENV, app_env.FRONTEND_TEMPLATE, {**leaking, **extra})
            with self.subTest(extra), self.assertRaises(app_env.SwitchError):
                app_env.validate(backend, bad)

    def test_the_frontend_receives_no_mail_or_private_keys_from_the_scripts(self):
        root = self.root(backend=custom_backend())
        self.local(root)
        self.hosted(root)
        text = (root / "frontend/.env.local").read_text()
        for private in (
            DB_SECRETS["service"],
            DB_SECRETS["jwt"],
            DB_SECRETS["hosted_service"],
            SMTP_PASSWORD,
        ):
            self.assertNotIn(private, text)
        self.assertNotIn("contact_", text.lower())

    def test_printed_output_names_no_private_value(self):
        root = self.root(backend=custom_backend())
        self.local(root)
        self.hosted(root, mail="mailpit")
        for private in ALL_PRIVATE:
            self.assertNotIn(private, self.out.getvalue())


class StatusTests(unittest.TestCase):
    def setUp(self):
        self.root = make_root(backend=custom_backend())
        self.addCleanup(shutil.rmtree, self.root, True)

    def switch(self, step, **kwargs):
        with contextlib.redirect_stdout(io.StringIO()):
            if step == "local":
                with mock.patch.object(configure_local_env, "run_cli", return_value=LOCAL_STATUS):
                    configure_local_env.configure(self.root, **kwargs)
            else:
                with mock.patch.object(configure_hosted_env, "run_cli", return_value=HOSTED_KEYS):
                    configure_hosted_env.configure(REF, self.root, **kwargs)

    def report(self):
        with mock.patch.dict(os.environ, {}, clear=False):
            lines, ok = env_status.report(self.root)
        text = "\n".join(lines)
        for private in ALL_PRIVATE:
            self.assertNotIn(private, text)
        return text, ok

    def test_reports_database_and_mail_without_credentials(self):
        self.switch("local")
        text, ok = self.report()
        self.assertTrue(ok)
        self.assertEqual(text.count("local Docker stack (port 45321)"), 2)
        self.assertIn("custom SMTP settings; port 465, ssl, password set", text)
        self.switch("hosted")
        text, ok = self.report()
        self.assertTrue(ok)
        self.assertEqual(text.count(f"hosted project {REF}"), 2)
        self.switch("hosted", mail="mailpit")
        self.assertIn("Mailpit test mailbox", self.report()[0])

    def test_reports_a_pair_that_disagrees(self):
        self.switch("local")
        frontend = self.root / "frontend/.env.local"
        frontend.write_text(
            re.sub(r"(?m)^NEXT_PUBLIC_SUPABASE_URL=.*$", f"NEXT_PUBLIC_SUPABASE_URL=https://{REF}.supabase.co",
                   frontend.read_text())
        )
        text, ok = self.report()
        self.assertFalse(ok)
        self.assertIn("MISMATCH", text)

    def test_names_shell_variables_that_override_the_file(self):
        self.switch("local")
        shell = {"CONTACT_SMTP_HOST": "override.dummy.test", "SUPABASE_JWT_SECRET": "dummy-old-jwt-secret"}
        with mock.patch.dict(os.environ, shell):
            lines, _ = env_status.report(self.root)
        text = "\n".join(lines)
        self.assertIn("CONTACT_SMTP_HOST", text)
        self.assertNotIn("override.dummy.test", text)
        # The backend no longer reads it, so it overrides nothing.
        self.assertNotIn("SUPABASE_JWT_SECRET", text)

    def test_reports_unconfigured_files(self):
        empty = make_root()
        self.addCleanup(shutil.rmtree, empty, True)
        lines, ok = env_status.report(empty)
        self.assertFalse(ok)
        self.assertIn("not configured", "\n".join(lines))


class SharedConstantsTests(unittest.TestCase):
    def test_browser_tests_use_the_same_test_mailbox(self):
        source = (REPO / "frontend/e2e/support/mailbox.ts").read_text(encoding="utf-8")
        inbox = re.search(r'CONTACT_TEST_INBOX\s*=\s*"([^"]+)"', source).group(1)
        sender = re.search(r'CONTACT_TEST_SENDER\s*=\s*\n?\s*"([^"]+)"', source).group(1)
        self.assertEqual(inbox, app_env.CONTACT_TEST_INBOX)
        self.assertEqual(sender, app_env.CONTACT_TEST_SENDER)

    def test_mode_detection(self):
        self.assertEqual(app_env.mail_mode({}), "unconfigured")
        self.assertEqual(app_env.mail_mode(app_env.MAILPIT_SETTINGS), "mailpit")
        self.assertEqual(app_env.mail_mode(CUSTOM_MAIL), "custom")
        self.assertEqual(app_env.mail_mode({"contact_smtp_host": "h"}), "incomplete")
        # A loopback host with another inbox is somebody's own test server.
        self.assertEqual(
            app_env.mail_mode({**app_env.MAILPIT_SETTINGS, "contact_recipient": "me@dummy.test"}),
            "custom",
        )


if __name__ == "__main__":
    unittest.main()

"""Shared helpers for pointing both application servers at one Supabase target.

`configure_local_env.py` and `configure_hosted_env.py` choose the database
target. This module owns everything they share: reading and merging the ignored
environment files, deciding what happens to the contact-form mail settings, and
publishing the backend and frontend files as one switch. No function here
prints a credential, and errors name keys and files, never values.
"""

import argparse
import json
import os
import re
import subprocess
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

BACKEND_ENV = "backend/.env"
BACKEND_TEMPLATE = "backend/.env.example"
FRONTEND_ENV = "frontend/.env.local"
FRONTEND_TEMPLATE = "frontend/.env.local.example"

# The local Supabase stack's test mailbox (Mailpit). The browser tests use the
# same inbox and sender (frontend/e2e/support/mailbox.ts).
CONTACT_TEST_INBOX = "contact-inbox@example.test"
CONTACT_TEST_SENDER = "Pheme contact form <contact-form@example.test>"
MAILPIT_SETTINGS = {
    "contact_recipient": CONTACT_TEST_INBOX,
    "contact_sender": CONTACT_TEST_SENDER,
    "contact_smtp_host": "127.0.0.1",
    "contact_smtp_port": "45325",
    "contact_smtp_security": "none",
    "contact_smtp_username": "",
    "contact_smtp_password": "",
    "contact_client_limit_per_hour": "1000",
    "contact_overall_limit_per_hour": "1000",
}

# The backend settings that choose the database target.
DATABASE_SETTINGS = {
    "supabase_url",
    "supabase_key",
    "supabase_service_role_key",
}
# Backend settings that no longer exist. A switch deletes them from backend/.env.
RETIRED_SETTINGS = {"supabase_jwt_secret"}
LOOPBACK_HOSTS = {"127.0.0.1", "localhost", "::1"}
SMTP_SECURITY = {"starttls", "ssl", "none"}
MAIL_CHOICES = ("auto", "mailpit")
MAIL_LABELS = {
    "mailpit": "Mailpit test mailbox",
    "custom": "custom SMTP settings",
    "incomplete": "incomplete SMTP settings",
    "unconfigured": "not configured (the contact form answers 503)",
}


class SwitchError(Exception):
    """A refusal or failure whose message is safe to print."""


def add_mail_argument(parser: argparse.ArgumentParser) -> None:
    parser.add_argument(
        "--mail",
        choices=MAIL_CHOICES,
        default="auto",
        help=(
            "Contact-form delivery. 'auto' (default) keeps the settings already in "
            "backend/.env; the local target fills in the Mailpit test mailbox only "
            "when no SMTP host is set. 'mailpit' points delivery at the local "
            "Mailpit test mailbox for either database target, replacing any "
            "settings already there."
        ),
    )


def run_cli(root: Path, args: list[str]):
    """Run the repository's Supabase CLI and parse its JSON output."""
    cli = root / "node_modules/supabase/bin/supabase"
    if not cli.exists():
        cli = cli.with_suffix(".exe")
    try:
        result = subprocess.run(
            [str(cli), *args],
            cwd=root,
            capture_output=True,
            text=True,
            check=True,
        )
        return json.loads(result.stdout)
    except (OSError, subprocess.CalledProcessError, ValueError) as error:
        raise SwitchError(
            f"The Supabase CLI could not answer ({type(error).__name__}); no files changed."
        ) from error


# --- reading and merging environment text -----------------------------------


def read_env(path: Path) -> tuple[str, str]:
    """Return the file's text with "\\n" line endings, and its original ending."""
    raw = path.read_bytes().decode("utf-8")
    eol = "\r\n" if "\r\n" in raw else "\n"
    return raw.replace("\r\n", "\n"), eol


_ASSIGNMENT = r"(?im)^[ \t]*{key}[ \t]*=.*$"


def apply_updates(text: str, updates: dict[str, str | None]) -> str:
    """Set each key, replacing its line (any case) or appending it; keep the rest.

    A value of None deletes the key's lines instead.
    """
    for key, value in updates.items():
        if value is None:
            pattern = _ASSIGNMENT.format(key=r"(?:export[ \t]+)?" + re.escape(key))
            text = re.sub(pattern + r"\n?", "", text)
            continue
        pattern = _ASSIGNMENT.format(key=re.escape(key))
        line = f"{key}={value}"
        if re.search(pattern, text):
            text = re.sub(pattern, lambda _, replacement=line: replacement, text)
        else:
            text += ("" if text.endswith("\n") or not text else "\n") + f"{line}\n"
    return text


def parse_env(text: str) -> dict[str, str]:
    """Lower-cased key to value; a later assignment wins, as in a dotenv file."""
    values: dict[str, str] = {}
    for line in text.splitlines():
        match = re.match(r"^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$", line)
        if not match:
            continue
        value = match.group(2)
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        else:
            value = re.split(r"\s+#", value, maxsplit=1)[0]
        values[match.group(1).lower()] = value
    return values


def load_values(path: Path) -> dict[str, str]:
    """Settings in an environment file, or none when it does not exist yet."""
    return parse_env(read_env(path)[0]) if path.exists() else {}


# --- contact delivery -------------------------------------------------------


def mail_mode(values: dict[str, str]) -> str:
    """Classify contact delivery settings as mailpit, custom, incomplete or unconfigured."""
    host = values.get("contact_smtp_host", "").strip()
    if not host:
        return "unconfigured"
    if (
        host.lower() in LOOPBACK_HOSTS
        and values.get("contact_smtp_security", "starttls").lower() == "none"
        and values.get("contact_recipient") == CONTACT_TEST_INBOX
        and values.get("contact_sender") == CONTACT_TEST_SENDER
    ):
        return "mailpit"
    if not values.get("contact_recipient") or not values.get("contact_sender"):
        return "incomplete"
    return "custom"


def mail_updates(local: bool, requested: str, current: dict[str, str]) -> dict[str, str]:
    """The contact settings this switch writes. Empty means leave them alone."""
    if requested == "mailpit":
        return dict(MAILPIT_SETTINGS)
    if local and mail_mode(current) == "unconfigured":
        return dict(MAILPIT_SETTINGS)
    return {}


# --- staging and validation -------------------------------------------------


@dataclass
class Staged:
    path: Path
    new: bytes
    original: bytes | None
    values: dict[str, str]

    @property
    def pending(self) -> Path:
        return self.path.with_name(self.path.name + ".next")

    @property
    def previous(self) -> Path:
        return self.path.with_name(self.path.name + ".prev")


def stage(root: Path, env: str, template: str, updates: dict[str, str | None]) -> Staged:
    """Merge updates into the current file, or its template, without writing."""
    path = root / env
    source = path if path.exists() else root / template
    try:
        text, eol = read_env(source)
    except (OSError, UnicodeDecodeError) as error:
        raise SwitchError(
            f"Cannot read {source.relative_to(root).as_posix()} ({type(error).__name__}); "
            "no files changed."
        ) from error
    merged = apply_updates(text, updates)
    original = path.read_bytes() if path.exists() else None
    return Staged(path, merged.replace("\n", eol).encode("utf-8"), original, parse_env(merged))


def validate(backend: Staged, frontend: Staged) -> None:
    """Refuse a pair the applications could not start with, or that leaks a secret."""
    problems = []
    b, f = backend.values, frontend.values
    required = ["supabase_url", "supabase_key", "supabase_service_role_key"]
    problems += [f"backend {key} is empty" for key in required if not b.get(key)]
    if f.get("next_public_supabase_url") != b.get("supabase_url"):
        problems.append("the frontend and backend Supabase URLs differ")
    if f.get("next_public_supabase_anon_key") != b.get("supabase_key"):
        problems.append("the frontend and backend anon keys differ")
    if not f.get("next_public_api_url"):
        problems.append("frontend NEXT_PUBLIC_API_URL is empty")

    service_key = b.get("supabase_service_role_key")
    frontend_text = frontend.new.decode("utf-8")
    if (service_key and service_key in frontend_text) or any(
        key.startswith("contact_") or key == "supabase_service_role_key" for key in f
    ):
        problems.append("a backend-only value would reach the frontend settings")

    for key in ("contact_smtp_port", "contact_client_limit_per_hour", "contact_overall_limit_per_hour"):
        if key in b and not re.fullmatch(r"\d+", b[key]):
            problems.append(f"backend {key} is not a whole number")
    security = b.get("contact_smtp_security", "starttls").lower()
    if security not in SMTP_SECURITY:
        problems.append("backend contact_smtp_security must be starttls, ssl or none")
    elif (
        security == "none"
        and b.get("contact_smtp_host")
        and b["contact_smtp_host"].lower() not in LOOPBACK_HOSTS
    ):
        problems.append("backend contact_smtp_security none is allowed only for a loopback host")
    if problems:
        raise SwitchError("Refusing to switch; no files changed: " + "; ".join(problems) + ".")


def refuse_unfinished_switch(root: Path) -> None:
    for env in (BACKEND_ENV, FRONTEND_ENV):
        previous = (root / env).with_name(Path(env).name + ".prev")
        if previous.exists():
            raise SwitchError(
                f"An earlier switch did not finish: {previous.relative_to(root).as_posix()} "
                f"holds the settings from before it. Check {env}, move that file back over "
                f"it if {env} is wrong, delete it, then rerun. No files changed."
            )


# --- publishing -------------------------------------------------------------


def _write_durable(path: Path, data: bytes) -> None:
    with open(path, "wb") as handle:
        handle.write(data)
        handle.flush()
        os.fsync(handle.fileno())


def _discard(*paths: Path) -> None:
    for path in paths:
        try:
            path.unlink(missing_ok=True)
        except OSError:
            pass


def publish(staged: list[Staged], root: Path, replace=os.replace) -> None:
    """Replace every file or none.

    New contents and a copy of the old are written beside each file first. The
    new files are then renamed into place in order; if one rename fails, those
    already renamed are put back. When even that fails, the old copy stays
    behind, and the error names it so the pair can be restored by hand.
    """

    def rel(path: Path) -> str:
        return path.relative_to(root).as_posix()

    try:
        for item in staged:
            _write_durable(item.pending, item.new)
            if item.original is not None:
                _write_durable(item.previous, item.original)
    except OSError as error:
        for item in staged:
            _discard(item.pending, item.previous)
        raise SwitchError(
            f"Could not stage the new settings ({type(error).__name__}); no files changed."
        ) from error

    done: list[Staged] = []
    try:
        for item in staged:
            replace(item.pending, item.path)
            done.append(item)
    except OSError as error:
        stuck = []
        for item in done:
            try:
                if item.original is None:
                    item.path.unlink(missing_ok=True)
                else:
                    replace(item.previous, item.path)
            except OSError:
                stuck.append(item)
        for item in staged:
            _discard(item.pending)
            if item not in stuck:
                _discard(item.previous)
        if stuck:
            steps = "; ".join(
                f"move {rel(item.previous)} back over {rel(item.path)}"
                if item.original is not None
                else f"delete {rel(item.path)}"
                for item in stuck
            )
            raise SwitchError(
                f"Could not publish every file ({type(error).__name__}) and could not undo "
                f"the partial switch. To restore the previous pair: {steps}."
            ) from error
        raise SwitchError(
            f"Could not publish every file ({type(error).__name__}); "
            "the previous files were restored."
        ) from error

    for item in staged:
        _discard(item.previous)
        print(f"Configured {rel(item.path)} (credentials hidden).")


def switch(
    root: Path,
    *,
    local: bool,
    backend_updates: dict[str, str],
    frontend_updates: dict[str, str],
    mail: str,
    replace=os.replace,
) -> str:
    """Stage, validate and publish both files; return the resulting mail mode."""
    refuse_unfinished_switch(root)
    current = load_values(root / BACKEND_ENV)
    before = mail_mode(current)
    mail_changes = mail_updates(local, mail, current)
    updates = {**dict.fromkeys(RETIRED_SETTINGS), **backend_updates, **mail_changes}
    backend = stage(root, BACKEND_ENV, BACKEND_TEMPLATE, updates)
    frontend = stage(root, FRONTEND_ENV, FRONTEND_TEMPLATE, frontend_updates)
    validate(backend, frontend)
    publish([backend, frontend], root, replace)
    after = mail_mode(backend.values)
    if mail_changes:
        print(f"Contact delivery set to: {MAIL_LABELS[after]} (was {MAIL_LABELS[before]}).")
    else:
        print(f"Contact delivery unchanged: {MAIL_LABELS[after]}.")
    return after

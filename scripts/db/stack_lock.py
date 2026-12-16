"""Reserve a local Supabase project on its Docker engine before verification writes."""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import re
import secrets
import select
import shutil
import socket
import subprocess
import sys
import time
from urllib.parse import urlsplit

import stack_holder

ROOT = Path(__file__).resolve().parents[2]
PROJECT_LABEL = "com.supabase.cli.project"
LOOPBACK_HOSTS = {"127.0.0.1", "localhost", "::1"}
OWNER_LABEL = "org.pheme.verification.owner"
IMAGE = "python:3.12-alpine"
BUSY = 3
FAILED = 2


class ClaimError(RuntimeError):
    """The claim could not be attempted; nothing was changed."""


class StackBusy(ClaimError):
    """Another live run holds the project; nothing was changed."""


def check_project(name: str) -> str:
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]*", name or ""):
        raise ClaimError(f"Not a Supabase project name: {name!r}.")
    return name


def project_for_api_url(url: str, docker: tuple[str, ...] = ("docker",)) -> str:
    """The Docker project whose API gateway publishes this loopback URL's port."""
    parts = urlsplit(url)
    try:
        port = parts.port
    except ValueError:
        port = None
    if parts.hostname not in LOOPBACK_HOSTS or port is None:
        raise ClaimError(
            f"Stack claims are only for a local stack on a loopback port; got {url!r}."
        )
    try:
        result = subprocess.run(
            [*docker, "ps", "--filter", f"publish={port}",
             "--format", f'{{{{.Label "{PROJECT_LABEL}"}}}}'],
            capture_output=True,
            text=True,
            check=False,
        )
    except OSError as error:
        raise ClaimError(f"Could not run docker to find the project on port {port}: {error}") from error
    if result.returncode:
        raise ClaimError(
            f"docker ps failed while finding the project on port {port}: "
            f"{(result.stderr or result.stdout).strip()}"
        )
    projects = sorted({line.strip() for line in result.stdout.splitlines() if line.strip()})
    if len(projects) != 1:
        raise ClaimError(
            f"Expected one running Supabase project to publish port {port}; "
            f"found {', '.join(projects) or 'none'}."
        )
    return check_project(projects[0])


def docker(*args):
    try:
        return subprocess.run(["docker", *args], capture_output=True, text=True)
    except OSError as error:
        raise ClaimError(f"Cannot contact Docker: {error}") from error


def check_existing(name, project):
    existing = docker("container", "inspect", name)
    if existing.returncode:
        if "no such" in existing.stderr.lower():
            return
        raise ClaimError(f"Could not inspect {project}: {existing.stderr.strip()}")
    info = json.loads(existing.stdout)[0]
    owner = (info["Config"].get("Labels") or {}).get(OWNER_LABEL)
    state = info["State"]
    if owner and state["Status"] == "exited" and state["ExitCode"] == stack_holder.DRAINED:
        # Another claimant can remove this ID at the same time. Its replacement
        # will have a different ID and will still win the atomic rename below.
        docker("rm", info["Id"])
        return
    if not owner or state["Status"] != "running":
        raise ClaimError(f"Cannot confirm the end of the claim for {project} "
                         f"(container {info['Id']}); see docs/MIGRATIONS.md.")
    raise StackBusy(f"Supabase project '{project}' is in use by {owner}. Nothing was changed.")


def reserve(project, purpose, *, owner_pid=None):
    """Reserve the engine-local container name before exposing the token to writers."""
    name = "pheme-verification-" + check_project(project)
    check_existing(name, project)
    token = secrets.token_hex(32)
    owner = f"{purpose} (pid {owner_pid or os.getpid()}, checkout {ROOT})"
    source = Path(stack_holder.__file__).read_text(encoding="utf-8")
    # Start under a disposable name: interruption between Docker's create and
    # start must never strand an unstarted container at the project's lock name.
    started = docker("run", "--detach", "--label", f"{OWNER_LABEL}={owner}",
                     "--publish", f"127.0.0.1::{stack_holder.PORT}/tcp",
                     "--env", f"PHEME_CLAIM_TOKEN={token}", IMAGE, "python", "-c", source)
    if started.returncode:
        raise ClaimError(f"Could not start the claim for {project}: {started.stderr.strip()}")
    container = started.stdout.strip()
    try:
        port = docker("port", container, f"{stack_holder.PORT}/tcp")
        if port.returncode or not port.stdout.strip().startswith("127.0.0.1:"):
            raise ClaimError(f"Could not find the loopback claim port for {project}.")
        reservation = {"port": int(port.stdout.strip().split(":")[-1]), "token": token,
                       "container": container}
        for _ in range(3):
            renamed = docker("rename", container, name)
            if not renamed.returncode:
                return reservation
            if "already in use" not in renamed.stderr:
                raise ClaimError(f"Could not reserve {project}: {renamed.stderr.strip()}")
            check_existing(name, project)
        raise ClaimError(f"Ownership of {project} changed during acquisition; retry.")
    except BaseException:
        # No writer has received this token. Only dispose of our own immutable ID.
        docker("rm", "--force", container)
        raise


def connect(reservation):
    deadline = time.monotonic() + 15
    while True:
        try:
            conn = socket.create_connection(("127.0.0.1", reservation["port"]), timeout=3)
            try:
                conn.sendall(reservation["token"].encode("ascii") + b"\n")
                with conn.makefile("rb") as stream:
                    if stream.readline(16) != b"claimed\n":
                        raise ConnectionError("claim handshake was refused")
                conn.settimeout(None)
                return conn
            except BaseException:
                conn.close()
                raise
        except OSError as error:
            if time.monotonic() >= deadline:
                raise ClaimError(f"Could not connect to the project's claim: {error}") from error
            time.sleep(0.1)


class StackLease:
    def __init__(self, reservation):
        self.container = reservation["container"]
        self.connection = connect(reservation)

    def run(self, args, **kwargs):
        # Give the actual CLI its own OS reference before it can run. A killed
        # parent cannot drop the last reference while a reset or stop is alive.
        if select.select([self.connection], [], [], 0)[0]:
            raise ClaimError("Lost ownership of the local Supabase project.")
        with self.connection.dup() as child:
            fd = child.fileno()
            if os.name == "nt":
                child.set_inheritable(True)
                startup = subprocess.STARTUPINFO()
                startup.lpAttributeList = {"handle_list": [fd]}
                kwargs["startupinfo"] = startup
            else:
                kwargs["pass_fds"] = (fd,)
            return subprocess.run(args, **kwargs)

    def __enter__(self):
        return self

    def __exit__(self, *_exc):
        self.connection.close()
        # On a normal return the command has finished. Wait for the engine to
        # observe EOF before reporting success to a caller that may immediately retry.
        result = docker("wait", self.container)
        if result.stdout.strip() == str(stack_holder.DRAINED):
            docker("rm", self.container)
        elif "no such" not in result.stderr.lower():
            raise ClaimError(f"Could not confirm clean release of {self.container}: "
                             f"{result.stderr.strip() or result.stdout.strip()}")


def claim(project, purpose):
    return StackLease(reserve(project, purpose))


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="action", required=True)
    browser = sub.add_parser("reserve", help="reserve a project for the Playwright runner")
    browser.add_argument("--api-url", required=True)
    run = sub.add_parser("run", help="run a command under project ownership")
    run.add_argument("--project", required=True)
    run.add_argument("command", nargs=argparse.REMAINDER)
    args = parser.parse_args(argv)
    try:
        if args.action == "reserve":
            project = project_for_api_url(args.api_url)
            print(json.dumps(reserve(project, "the browser suite", owner_pid=os.getppid())))
            return 0
        command = args.command[1:] if args.command[:1] == ["--"] else args.command
        if not command:
            parser.error("run needs a command after --")
        with claim(args.project, command[0]) as lease:
            return lease.run([shutil.which(command[0]) or command[0], *command[1:]]).returncode
    except StackBusy as error:
        print(error, file=sys.stderr)
        return BUSY
    except (ClaimError, OSError) as error:
        print(error, file=sys.stderr)
        return FAILED


if __name__ == "__main__":
    sys.exit(main())

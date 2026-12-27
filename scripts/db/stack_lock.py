"""Reserve a local Supabase project on its Docker engine before verification writes."""
from __future__ import annotations

import argparse
from datetime import datetime
import json
import os
from pathlib import Path
import re
import secrets
import select
import shutil
import signal
import socket
import subprocess
import sys
import threading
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
    if owner and state["Status"] == "created":
        # The creator may have died between Docker's create and start. Start
        # this exact holder so its unclaimed-startup timer can expire.
        if time.time() - datetime.fromisoformat(info["Created"]).timestamp() >= 60:
            started = docker("start", info["Id"])
            if started.returncode and "no such" not in started.stderr.lower():
                raise ClaimError(f"Could not start the pending claim: {started.stderr.strip()}")
        raise StackBusy(f"Supabase project '{project}' has a pending claim by {owner}; retry.")
    if owner and state["Status"] == "exited" and state["ExitCode"] == stack_holder.DRAINED:
        # Another claimant can remove this ID at the same time. Its replacement
        # will have a different ID and must claim the same unique name.
        docker("rm", info["Id"])
        return
    if not owner or state["Status"] != "running":
        raise ClaimError(f"Cannot confirm the end of the claim for {project} "
                         f"(container {info['Id']}); see docs/MIGRATIONS.md.")
    raise StackBusy(f"Supabase project '{project}' is in use by {owner}. Nothing was changed.")


def reserve(project, purpose, *, owner_pid=None):
    """Reserve the engine-local container name before exposing the token to writers."""
    name = "pheme-verification-" + check_project(project)
    token = secrets.token_hex(32)
    owner = f"{purpose} (pid {owner_pid or os.getpid()}, checkout {ROOT})"
    source = Path(stack_holder.__file__).read_text(encoding="utf-8")
    for _ in range(3):
        check_existing(name, project)
        started = docker("run", "--detach", "--name", name, "--label", f"{OWNER_LABEL}={owner}",
                         "--publish", f"127.0.0.1::{stack_holder.PORT}/tcp",
                         "--env", f"PHEME_CLAIM_TOKEN={token}", IMAGE, "python", "-c", source)
        if not started.returncode:
            break
        error = started.stderr.strip()
        if "container name" in error.lower() and "already in use" in error.lower():
            continue
        raise ClaimError(f"Could not start the claim for {project}: {error}")
    else:
        # Docker can reserve the name before inspect sees the container.
        raise StackBusy(f"Supabase project '{project}' has a pending claim; retry.")
    container = started.stdout.strip()
    try:
        port = docker("port", container, f"{stack_holder.PORT}/tcp")
        if port.returncode or not port.stdout.strip().startswith("127.0.0.1:"):
            raise ClaimError(f"Could not find the loopback claim port for {project}.")
        return {"project": project, "port": int(port.stdout.strip().split(":")[-1]), "token": token,
                "container": container}
    except BaseException:
        # No writer has received this token. Only dispose of our own immutable ID.
        docker("rm", "--force", container)
        raise


UNCERTAIN = ("A writer under this claim stopped before confirming completion. "
             "See docs/MIGRATIONS.md before reusing the project.")


def connect(reservation, *, command=False):
    # Retry only while the holder may still be starting. Its final answers
    # mean that no later connection can succeed.
    deadline = time.monotonic() + 15
    while True:
        try:
            conn = socket.create_connection(("127.0.0.1", reservation["port"]), timeout=3)
            try:
                greeting = reservation["token"] + (" command" if command else "")
                conn.sendall(greeting.encode("ascii") + b"\n")
                # Do not read ahead into a notice following the handshake.
                with conn.makefile("rb", buffering=0) as stream:
                    reply = stream.readline(16)
                if reply == b"uncertain\n":
                    raise ClaimError(UNCERTAIN)
                if reply == b"released\n":
                    raise ClaimError("This claim has already been released.")
                if reply != b"claimed\n":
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


def supervise(args):
    """A failed Docker client can leave work running on the engine."""
    reservation = json.loads(os.environ.pop("PHEME_COMMAND_CLAIM"))
    interrupted = False

    def interrupt(*_):
        nonlocal interrupted
        interrupted = True

    signal.signal(signal.SIGINT, interrupt)
    with connect(reservation, command=True) as conn:
        if interrupted:
            conn.sendall(b"done\n")
            return 130
        try:
            child = subprocess.Popen(args)
        except OSError:
            conn.sendall(b"done\n")  # Could not start a writer.
            raise
        code = child.wait()
        # Docker stop/restart can continue after the CLI has exited. Even a
        # plain exit 1 can be cancellation or a lost daemon response. Only the
        # read-only status probe can fail without leaving engine work behind.
        tool = Path(args[0]).stem.lower()
        engine_client = tool == "docker" or (tool == "supabase" and args[1:2] != ["status"])
        if not interrupted and (code == 0 or (not engine_client and 0 < code < 128)):
            conn.sendall(b"done\n")
        else:
            print("Cannot confirm that the interrupted or failed command finished. "
                  "See docs/MIGRATIONS.md before retrying.", file=sys.stderr)
            if code == 0:
                return 130
        return code


def run_supervisor(args, **kwargs):
    # subprocess.run kills its child on KeyboardInterrupt. Let the supervisor
    # reap the interrupted CLI and report its exit before propagating Ctrl+C.
    command = [sys.executable, str(Path(__file__).resolve()), "_supervise", *args]
    if (threading.current_thread() is not threading.main_thread()
            or signal.getsignal(signal.SIGINT) != signal.default_int_handler):
        return subprocess.run(command, **kwargs)

    interrupted = False

    def defer_interrupt(*_):
        nonlocal interrupted
        interrupted = True
        signal.signal(signal.SIGINT, signal.default_int_handler)

    signal.signal(signal.SIGINT, defer_interrupt)
    try:
        result = subprocess.run(command, **kwargs)
    finally:
        signal.signal(signal.SIGINT, signal.default_int_handler)
    if interrupted:
        raise KeyboardInterrupt
    return result


class StackLease:
    def __init__(self, reservation):
        self.reservation = reservation
        self.container = reservation["container"]
        self.token = reservation["token"]
        self.connection = connect(reservation)
        self.exec_hosts = {}
        self.joined = set()
        self.network_lock = threading.Lock()

    def exec_host(self, target):
        def networks(container):
            result = docker("inspect", "--type", "container", "--format",
                            "{{json .NetworkSettings.Networks}}", container)
            if result.returncode:
                raise ClaimError(f"Could not inspect the command's network: {result.stderr.strip()}")
            return json.loads(result.stdout)

        with self.network_lock:
            if target not in self.exec_hosts:
                peers = networks(target)
                holder = networks(self.container)
                shared = next((net for net in peers if net in holder), None)
                if shared is None:
                    shared = next((net for net in peers if net not in {"none", "host"}), None)
                    if not shared:
                        raise ClaimError(f"No network for a guarded Docker command in {target}.")
                    joined = docker("network", "connect", shared, self.container)
                    if joined.returncode:
                        raise ClaimError(f"Could not join {shared}: {joined.stderr.strip()}")
                    self.joined.add(shared)
                    holder = networks(self.container)
                self.exec_hosts[target] = holder[shared]["IPAddress"]
            return self.exec_hosts[target]

    def leave_networks(self):
        """Detach the holder from the networks guarded commands joined.

        The Supabase CLI's stop removes a project's network only when no
        container uses it. Call this after the last guarded command.
        """
        with self.network_lock:
            for network in sorted(self.joined):
                left = docker("network", "disconnect", network, self.container)
                if left.returncode:
                    raise ClaimError(f"Could not leave {network}: {left.stderr.strip()}")
                self.joined.discard(network)
            self.exec_hosts.clear()

    def guarded_exec(self, args):
        # Keep Docker's exec options intact and insert the guard immediately
        # before the container command. Short boolean options can be combined.
        index = 2
        while index < len(args) and args[index].startswith("-"):
            option = args[index]
            index += 1
            if option == "--":
                break
            if (option in {"--env", "--env-file", "--user", "--workdir", "--detach-keys"}
                    or re.fullmatch("-[dit]*[euw]", option)):
                index += 1
        if index + 1 >= len(args):
            return args  # Let Docker report a missing target/command.
        host = self.exec_host(args[index])
        # The shell in the target container confirms exit independently of
        # the host Docker client, including expected psql error returns.
        guard = r"""
set -e
exec 3<>"/dev/tcp/$1/$2"
printf '%s command\n' "$3" >&3
IFS= read -r -t 5 reply <&3
[[ $reply == claimed ]]
shift 3
status=0
"$@" || status=$?
printf 'done\n' >&3
exit "$status"
"""
        return [*args[:index + 1], "bash", "-c", guard, "verification",
                host, str(stack_holder.PORT), self.token, *args[index + 1:]]

    def run(self, args, **kwargs):
        if select.select([self.connection], [], [], 0)[0]:
            # The only message after "claimed" is terminal. Leave it visible
            # to every SQL thread, including peers already past select().
            if self.connection.recv(1, socket.MSG_PEEK):
                raise ClaimError(UNCERTAIN)
            raise ClaimError("Lost ownership of the local Supabase project.")
        if len(args) > 1 and Path(args[0]).stem.lower() == "docker" and args[1] == "exec":
            return subprocess.run(self.guarded_exec(args), **kwargs)
        env = dict(kwargs.pop("env", os.environ))
        if Path(args[0]).stem.lower() == "supabase":
            # CLI 2.84.5 lets environment variables override config.toml.
            # Keep the CI image registry, but take project and ports only
            # from the claim and generated configuration.
            env = {k: v for k, v in env.items() if not k.upper().startswith("SUPABASE_")
                   or k.upper() == "SUPABASE_INTERNAL_IMAGE_REGISTRY"}
            env["SUPABASE_PROJECT_ID"] = self.reservation["project"]
            if any(a.split("=")[0] in {"--all", "--project-id"} for a in args):
                raise ClaimError("Use the claimed --project as the only Supabase target.")
            if args[1:2] == ["stop"]:
                args = [*args, "--project-id", self.reservation["project"]]
        env["PHEME_COMMAND_CLAIM"] = json.dumps(self.reservation)
        return run_supervisor(args, env=env, **kwargs)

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
                             f"{result.stderr.strip() or result.stdout.strip()}. See docs/MIGRATIONS.md.")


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
            from verify_stack import VerifyStackError, validate_browser_target

            project = project_for_api_url(args.api_url)
            reservation = reserve(project, "the browser suite", owner_pid=os.getppid())
            try:
                if project_for_api_url(args.api_url) != project:
                    raise ClaimError("The project serving the API port changed during startup; retry.")
                try:
                    validate_browser_target(project)
                except VerifyStackError as error:
                    raise ClaimError(str(error)) from error
            except BaseException:
                # The browser has not received the token, so there are no writers.
                docker("rm", "--force", reservation["container"])
                raise
            print(json.dumps(reservation))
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
    if sys.argv[1:2] == ["_supervise"]:
        try:
            sys.exit(supervise(sys.argv[2:]))
        except ClaimError as error:
            # Refused before launching the command, so nothing was changed.
            print(error, file=sys.stderr)
            sys.exit(FAILED)
    sys.exit(main())

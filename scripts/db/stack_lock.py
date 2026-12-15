"""Exclusive ownership of a local Supabase project for one verification run.

The browser suite and the migration harness write to Docker projects that
every worktree of this clone can reach: fixture accounts, balances and markets,
or a whole `db reset`. Each run claims the project it targets before its first
write and keeps the claim until it ends. A second run against the same
project, from any worktree, stops with a message naming the owner and changes
nothing. Runs against other projects, and CI runners, are unaffected.

A claim is an operating-system lock on `<git common dir>/pheme-stack-locks/
<project>.lock`, which all worktrees of the clone share. The kernel drops it
when the holder exits, however it exits, so a crashed run leaves no owner to
clean up, and nothing here signals or waits for another run. Never delete a
lock file: a run holding the old file would not notice. Separate clones keep
separate claims.

  python scripts/db/stack_lock.py hold (--project NAME | --api-url URL) --purpose TEXT
      Claim, print "claimed NAME", and keep the claim until stdin closes. The
      browser suite runs this from its global setup.
  python scripts/db/stack_lock.py run (--project NAME | --api-url URL) -- COMMAND...
      Run COMMAND while holding the claim, for manual resets and cleanup.

Exit status 3 means another run holds the project; 2 means the claim could not
be attempted.
"""

from __future__ import annotations

import argparse
import errno
import json
import os
import re
import shutil
import signal
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit

if os.name == "nt":
    import msvcrt
else:
    import fcntl

ROOT = Path(__file__).resolve().parents[2]
PROJECT_LABEL = "com.supabase.cli.project"
LOOPBACK_HOSTS = {"127.0.0.1", "localhost", "::1"}
BUSY = 3
FAILED = 2
# Windows locks byte ranges and refuses reads inside a locked range, so the
# lock covers one byte far past the owner record, which others can still read.
WINDOWS_LOCK_OFFSET = 1 << 20


class ClaimError(RuntimeError):
    """The claim could not be attempted; nothing was changed."""


class StackBusy(ClaimError):
    """Another live run holds the project; nothing was changed."""


def check_project(name: str) -> str:
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]*", name or ""):
        raise ClaimError(f"Not a Supabase project name: {name!r}.")
    return name


def default_lock_dir() -> Path:
    """The directory every worktree of this clone shares."""
    try:
        common = subprocess.run(
            ["git", "rev-parse", "--path-format=absolute", "--git-common-dir"],
            cwd=ROOT,
            capture_output=True,
            text=True,
            check=True,
        ).stdout.strip()
    except (OSError, subprocess.CalledProcessError) as error:
        raise ClaimError(
            "Could not find the git directory this checkout shares with its "
            "worktrees, where stack claims are kept. Run from a git checkout."
        ) from error
    return Path(common) / "pheme-stack-locks"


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


def _try_lock(fd: int) -> bool:
    try:
        if os.name == "nt":
            os.lseek(fd, WINDOWS_LOCK_OFFSET, os.SEEK_SET)
            msvcrt.locking(fd, msvcrt.LK_NBLCK, 1)
        else:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError as error:
        if error.errno in (errno.EACCES, errno.EAGAIN, errno.EWOULDBLOCK, errno.EDEADLK):
            return False
        raise
    return True


def _unlock(fd: int) -> None:
    if os.name == "nt":
        os.lseek(fd, WINDOWS_LOCK_OFFSET, os.SEEK_SET)
        msvcrt.locking(fd, msvcrt.LK_UNLCK, 1)
    else:
        fcntl.flock(fd, fcntl.LOCK_UN)


def _parse_owner(text: str) -> dict | None:
    try:
        owner = json.loads(text)
    except ValueError:
        return None
    return owner if isinstance(owner, dict) else None


def _describe(owner: dict | None) -> str:
    if not owner:
        return "another verification run"
    return (
        f"{owner.get('purpose', 'another verification run')} "
        f"(pid {owner.get('pid', '?')}, since {owner.get('since', '?')}, "
        f"checkout {owner.get('checkout', '?')})"
    )


class StackLease:
    """A held claim. Release it, or leave a `with` block, when the run ends."""

    def __init__(self, project: str, path: Path, fd: int):
        self.project = project
        self.path = path
        self._fd: int | None = fd

    def release(self) -> None:
        if self._fd is None:
            return
        fd, self._fd = self._fd, None
        try:
            # Clear the record while still holding, so it never names a past run.
            os.ftruncate(fd, 0)
            _unlock(fd)
        finally:
            os.close(fd)

    def __enter__(self) -> StackLease:
        return self

    def __exit__(self, *_exc) -> None:
        self.release()


def claim(project: str, purpose: str, *, lock_dir: Path | str | None = None) -> StackLease:
    """Claim `project` for this process, or raise StackBusy without waiting."""
    check_project(project)
    directory = Path(lock_dir) if lock_dir else default_lock_dir()
    try:
        directory.mkdir(parents=True, exist_ok=True)
        path = directory / f"{project}.lock"
        # Opened without truncating; the file is never deleted (see the module notes).
        fd = os.open(path, os.O_RDWR | os.O_CREAT | getattr(os, "O_BINARY", 0), 0o644)
    except OSError as error:
        raise ClaimError(f"Could not open the claim file in {directory}: {error}") from error
    try:
        if not _try_lock(fd):
            try:
                owner = _parse_owner(path.read_text(encoding="utf-8"))
            except OSError:
                owner = None
            raise StackBusy(
                f"Supabase project '{project}' is in use by {_describe(owner)}. "
                "Nothing was changed. Wait for that run to finish, or point this "
                "run at another stack."
            )
        os.lseek(fd, 0, os.SEEK_SET)
        previous = _parse_owner(os.read(fd, 65536).decode("utf-8", "replace"))
        record = {
            "purpose": purpose,
            "pid": os.getpid(),
            "since": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC"),
            "checkout": str(ROOT),
        }
        os.ftruncate(fd, 0)
        os.lseek(fd, 0, os.SEEK_SET)
        os.write(fd, (json.dumps(record) + "\n").encode("utf-8"))
    except BaseException:
        os.close(fd)
        raise
    if previous:
        # Its claim lapsed when it exited; only the record was left behind.
        print(
            f"Note: {_describe(previous)} ended without releasing Supabase "
            f"project '{project}'; its claim lapsed when it exited.",
            file=sys.stderr,
            flush=True,
        )
    return StackLease(project, path, fd)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Claim a local Supabase project for one verification run."
    )
    actions = parser.add_subparsers(dest="action", required=True)
    hold_parser = actions.add_parser("hold", help="claim until stdin closes")
    run_parser = actions.add_parser("run", help="run a command while holding the claim")
    for sub in (hold_parser, run_parser):
        target = sub.add_mutually_exclusive_group(required=True)
        target.add_argument("--project", help="Docker project name")
        target.add_argument("--api-url", help="loopback API URL of the stack")
        sub.add_argument("--lock-dir", help="claim directory (tests only)")
    hold_parser.add_argument("--purpose", required=True, help="named to a refused run")
    run_parser.add_argument("--purpose", help="named to a refused run")
    run_parser.add_argument("command", nargs=argparse.REMAINDER)
    args = parser.parse_args(argv)

    command = getattr(args, "command", None) or []
    if command[:1] == ["--"]:
        command = command[1:]
    if args.action == "run" and not command:
        parser.error("run needs a command after --")
    try:
        project = args.project or project_for_api_url(args.api_url)
        purpose = args.purpose or f"`{' '.join(command)}`"
        if args.action == "hold":
            # Ctrl+C reaches the whole terminal group, but the runner that
            # started this helper may still be cleaning up; it ends the claim by
            # closing stdin, which also happens when it exits.
            signal.signal(signal.SIGINT, signal.SIG_IGN)
        lease = claim(check_project(project), purpose, lock_dir=args.lock_dir)
    except StackBusy as error:
        print(error, file=sys.stderr)
        return BUSY
    except ClaimError as error:
        print(error, file=sys.stderr)
        return FAILED
    with lease:
        if args.action == "hold":
            print(f"claimed {project}", flush=True)
            sys.stdin.buffer.read()
            return 0
        executable = shutil.which(command[0]) or command[0]
        try:
            return subprocess.call([executable, *command[1:]])
        except OSError as error:
            print(f"Could not run {command[0]}: {error}", file=sys.stderr)
            return FAILED


if __name__ == "__main__":
    sys.exit(main())

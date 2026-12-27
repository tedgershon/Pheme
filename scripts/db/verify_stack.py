"""Start and stop one checkout's disposable Supabase project for verification.

`start` creates a project named pheme-verify-<suffix> on the repository's
ports, under the same Docker ownership claim as the browser suite and the
migration harness. It refuses a name that already has containers or volumes,
and records a run ID in .dev/verify-stack.json before creating an ownership
volume on that engine. `name` prints the recorded name for SUPABASE_PROJECT_ID.
`stop` verifies the ownership volume under the project claim before deleting
Supabase resources, then removes the ownership volume and record. With
--run-id, it also refuses a record that names a different run.
"""

import argparse
import json
import os
import re
import secrets
import subprocess
import sys
import tempfile
from contextlib import contextmanager
from pathlib import Path

import stack_lock

ROOT = Path(__file__).resolve().parents[2]
RECORD = ROOT / ".dev" / "verify-stack.json"
OWNER_LABEL = "org.pheme.verify-stack.run"
NAME = re.compile(r"pheme-verify-[a-z0-9]+(?:-[a-z0-9]+)*")
# As in CI: services the app and its tests do not use.
EXCLUDE = "studio,postgres-meta,edge-runtime,logflare,vector,realtime,imgproxy"


class VerifyStackError(Exception):
    pass


def check_name(name):
    if not isinstance(name, str) or not NAME.fullmatch(name):
        raise VerifyStackError(
            f"{name!r} is not a verification project name: use pheme-verify-<lowercase letters, digits, hyphens>."
        )
    return name


def same_checkout(path, root):
    return os.path.normcase(os.path.realpath(path)) == os.path.normcase(os.path.realpath(root))


def cli():
    binary = ROOT / "node_modules" / "supabase" / "bin" / "supabase"
    for candidate in (binary, binary.with_suffix(".exe")):
        if candidate.exists():
            return str(candidate)
    raise VerifyStackError("The pinned Supabase CLI is missing: run `npm ci` from the repository root.")


def project_resources(project):
    """IDs of every container, volume and network the Supabase CLI labeled for this project."""
    found = []
    for listing in (("ps", "--all"), ("volume", "ls"), ("network", "ls")):
        try:
            result = subprocess.run(
                ["docker", *listing, "--quiet", "--filter", f"label={stack_lock.PROJECT_LABEL}={project}"],
                capture_output=True,
                text=True,
                check=False,
            )
        except OSError as error:
            raise VerifyStackError(f"Cannot run docker: {error}") from error
        if result.returncode:
            raise VerifyStackError(f"docker {' '.join(listing)} failed: {result.stderr.strip()}")
        found += result.stdout.split()
    return found


@contextmanager
def checkout_lock():
    """Serialize record changes across processes, including different project names."""
    RECORD.parent.mkdir(exist_ok=True)
    # Keep this file: unlinking it could let contenders lock different inodes.
    with RECORD.with_suffix(".lock").open("a+b") as lock:
        try:
            if os.name == "nt":
                import msvcrt

                lock.seek(0)
                msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl

                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as error:
            raise stack_lock.StackBusy("Cannot lock this checkout's verification record. Retry after the other operation finishes.") from error
        yield


def read_record(root=None):
    path = RECORD if root is None else root / ".dev" / RECORD.name
    root = ROOT if root is None else root
    if not path.exists():
        raise VerifyStackError(
            f"No verification project is recorded for this checkout ({path} is missing). Nothing was changed."
        )
    try:
        record = json.loads(path.read_text(encoding="utf-8"))
    except ValueError as error:
        raise VerifyStackError(f"Cannot read {path}. See the skill's teardown recovery instructions.") from error
    if not isinstance(record, dict) or not isinstance(record.get("checkout"), str) or not record["checkout"]:
        raise VerifyStackError(f"{path} has no valid checkout. See the skill's teardown recovery instructions.")
    if not same_checkout(record["checkout"], root):
        raise VerifyStackError(
            f"{path} was written by another checkout ({record['checkout']}). Nothing was changed."
        )
    name = check_name(record.get("project"))
    run_id = record.get("run_id")
    if not isinstance(run_id, str) or not re.fullmatch(r"[0-9a-f]{32}", run_id):
        raise VerifyStackError(f"{path} has no valid run ID. See the skill's teardown recovery instructions.")
    return name, run_id


def write_record(name, run_id):
    draft = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w", encoding="utf-8", dir=RECORD.parent, delete=False
        ) as temp:
            draft = Path(temp.name)
            json.dump({"project": name, "checkout": str(ROOT), "run_id": run_id}, temp)
            temp.write("\n")
        draft.replace(RECORD)
    finally:
        if draft is not None:
            draft.unlink(missing_ok=True)


def owner_volume(name):
    # Separate from Supabase's labeled volumes, so its stop leaves this intact.
    return f"pheme-verify-owner-{name}"


def marker_exists(name, run_id=None):
    args = ["volume", "ls", "--quiet"]
    if run_id is not None:
        args.extend(["--filter", f"label={OWNER_LABEL}={run_id}"])
    result = stack_lock.docker(*args)
    if result.returncode:
        raise VerifyStackError(f"Could not list Docker ownership volumes: {result.stderr.strip()}")
    return owner_volume(name) in result.stdout.splitlines()


def require_owner(name, run_id):
    if not marker_exists(name, run_id):
        raise VerifyStackError(
            f"Cannot confirm Docker ownership of {name}. See the skill's teardown recovery instructions."
        )


def validate_browser_target(project):
    """Called under the Docker claim, before handing it to Playwright."""
    expected = os.environ.get("SUPABASE_PROJECT_ID")
    owner_checkout = os.environ.get("PHEME_VERIFY_STACK_CHECKOUT")
    if expected is not None and expected != project:
        raise VerifyStackError(f"Expected Supabase project {expected!r}, but the API port serves {project!r}.")
    if owner_checkout or NAME.fullmatch(project) or (expected is None and RECORD.exists()):
        root = Path(owner_checkout).resolve() if owner_checkout else None
        name, run_id = read_record(root)
        if name != project:
            raise VerifyStackError(f"Recorded verification project {name!r} does not match {project!r} on the API port.")
        require_owner(name, run_id)


def change_marker(lease, *args):
    if lease.run(["docker", "volume", *args], cwd=ROOT).returncode:
        raise VerifyStackError("Could not update the Docker ownership volume. See the skill's teardown recovery instructions.")


def require_empty_checkout():
    if RECORD.exists():
        existing, _ = read_record()
        raise VerifyStackError(
            f"This checkout already has a verification project, {existing}. "
            "Wait for the current run to finish before reusing it. Nothing was changed."
        )


def create(lease, name, run_id):
    """Create the recorded project under the checkout lock and the project's claim."""
    binary = cli()
    if project_resources(name) or marker_exists(name):
        raise VerifyStackError(
            f"Docker already has resources or an ownership volume for {name}; they are not this run's. "
            "Choose another name. Nothing was changed."
        )
    write_record(name, run_id)
    change_marker(lease, "create", "--label", f"{OWNER_LABEL}={run_id}", owner_volume(name))
    if not marker_exists(name, run_id):
        raise VerifyStackError(f"Could not confirm ownership of {name}. See the skill's teardown recovery instructions.")
    # The CLI prints progress on stderr and the stack's keys on stdout.
    if lease.run([binary, "start", "--exclude", EXCLUDE], cwd=ROOT, stdout=subprocess.DEVNULL).returncode:
        raise VerifyStackError(
            f"supabase start failed for {name}. The record stays; see the skill's teardown recovery instructions."
        )


def start(name):
    with checkout_lock():
        require_empty_checkout()
        check_name(name)
        with stack_lock.claim(name, "verification stack start") as lease:
            create(lease, name, secrets.token_hex(16))
    print(f"Started {name}. Set SUPABASE_PROJECT_ID to the output of `verify_stack.py name`.")


def stop(expected_run=None):
    with checkout_lock():
        name, run_id = read_record()
        if expected_run is not None and run_id != expected_run:
            raise VerifyStackError(
                f"This checkout's record now names {name} from another run, not run {expected_run}. Nothing was changed."
            )
        with stack_lock.claim(name, "verification stack stop") as lease:
            delete(lease, name, run_id)
    print(f"Stopped {name} and deleted its data.")


def delete(lease, name, run_id):
    """Delete the recorded project. The caller holds the checkout lock and the project's claim."""
    require_owner(name, run_id)
    if lease.run([cli(), "stop", "--no-backup"], cwd=ROOT).returncode:
        raise VerifyStackError(f"supabase stop failed for {name}; the record stays for recovery.")
    if project_resources(name):
        raise VerifyStackError(f"Docker still has resources for {name}; the record stays for recovery.")
    change_marker(lease, "rm", owner_volume(name))
    RECORD.unlink()


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="action", required=True)
    begin = sub.add_parser("start", help="create and start this checkout's verification project")
    begin.add_argument("--name", default=f"pheme-verify-{secrets.token_hex(3)}")
    sub.add_parser("name", help="print the recorded project name")
    end = sub.add_parser("stop", help="stop the recorded project and delete its data")
    end.add_argument("--run-id", help="refuse unless the record names this run")
    args = parser.parse_args(argv)
    try:
        if args.action == "start":
            start(args.name)
        elif args.action == "name":
            name, run_id = read_record()
            require_owner(name, run_id)
            print(name)
        else:
            stop(args.run_id)
    except stack_lock.StackBusy as error:
        print(error, file=sys.stderr)
        return stack_lock.BUSY
    except (VerifyStackError, stack_lock.ClaimError, OSError) as error:
        print(error, file=sys.stderr)
        return stack_lock.FAILED
    return 0


if __name__ == "__main__":
    sys.exit(main())

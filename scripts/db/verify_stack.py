"""Start and stop one checkout's disposable Supabase project for verification.

`start` creates a project named pheme-verify-<suffix> on the repository's
ports, under the same Docker ownership claim as the browser suite and the
migration harness. It refuses a name that already has containers or volumes,
because those belong to someone else, and records the name in
.dev/verify-stack.json before creating anything. `name` prints the recorded
name for SUPABASE_PROJECT_ID. `stop` deletes only the recorded project's
containers and volumes, under its claim, and then removes the record.
"""

import argparse
import json
import os
import re
import secrets
import subprocess
import sys
from pathlib import Path

import stack_lock

ROOT = Path(__file__).resolve().parents[2]
RECORD = ROOT / ".dev" / "verify-stack.json"
NAME = re.compile(r"pheme-verify-[a-z0-9]+(?:-[a-z0-9]+)*")
# As in CI: services the app and its tests do not use.
EXCLUDE = "studio,postgres-meta,edge-runtime,logflare,vector,realtime,imgproxy"


class VerifyStackError(Exception):
    pass


def check_name(name):
    if not NAME.fullmatch(name or ""):
        raise VerifyStackError(
            f"{name!r} is not a verification project name: use pheme-verify-<lowercase letters, digits, hyphens>."
        )
    return name


def same_checkout(path):
    return os.path.normcase(os.path.realpath(path)) == os.path.normcase(os.path.realpath(ROOT))


def cli():
    binary = ROOT / "node_modules" / "supabase" / "bin" / "supabase"
    for candidate in (binary, binary.with_suffix(".exe")):
        if candidate.exists():
            return str(candidate)
    raise VerifyStackError("The pinned Supabase CLI is missing: run `npm ci` from the repository root.")


def project_resources(project):
    """IDs of every container and volume the Supabase CLI labeled for this project."""
    found = []
    for listing in (("ps", "--all"), ("volume", "ls")):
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


def read_record():
    if not RECORD.exists():
        raise VerifyStackError(
            f"No verification project is recorded for this checkout ({RECORD} is missing). Nothing was changed."
        )
    record = json.loads(RECORD.read_text(encoding="utf-8"))
    if not same_checkout(record.get("checkout", "")):
        raise VerifyStackError(
            f"{RECORD} was written by another checkout ({record.get('checkout')}). Nothing was changed."
        )
    return check_name(record.get("project"))


def start(name):
    if RECORD.exists():
        raise VerifyStackError(
            f"This checkout already has a verification project, {read_record()}. "
            "Use it, or remove it with `stop` first. Nothing was changed."
        )
    check_name(name)
    binary = cli()
    with stack_lock.claim(name, "verification stack start") as lease:
        if project_resources(name):
            raise VerifyStackError(
                f"Docker already has containers or volumes for {name}; they are not this run's. "
                "Choose another name. Nothing was changed."
            )
        # Recorded first, so that `stop` can remove whatever a failed start leaves behind.
        RECORD.parent.mkdir(exist_ok=True)
        RECORD.write_text(json.dumps({"project": name, "checkout": str(ROOT)}) + "\n", encoding="utf-8")
        if lease.run([binary, "start", "--exclude", EXCLUDE], cwd=ROOT).returncode:
            raise VerifyStackError(
                f"supabase start failed for {name}. The record stays; run `stop` to remove what was created."
            )
    print(f"Started {name}. Set SUPABASE_PROJECT_ID to the output of `verify_stack.py name`.")


def stop():
    name = read_record()
    binary = cli()
    with stack_lock.claim(name, "verification stack stop") as lease:
        if lease.run([binary, "stop", "--no-backup"], cwd=ROOT).returncode:
            raise VerifyStackError(f"supabase stop failed for {name}; the record stays so you can retry.")
    RECORD.unlink()
    print(f"Stopped {name} and deleted its data.")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="action", required=True)
    begin = sub.add_parser("start", help="create and start this checkout's verification project")
    begin.add_argument("--name", default=f"pheme-verify-{secrets.token_hex(3)}")
    sub.add_parser("name", help="print the recorded project name")
    sub.add_parser("stop", help="stop the recorded project and delete its data")
    args = parser.parse_args(argv)
    try:
        if args.action == "start":
            start(args.name)
        elif args.action == "name":
            print(read_record())
        else:
            stop()
    except stack_lock.StackBusy as error:
        print(error, file=sys.stderr)
        return stack_lock.BUSY
    except (VerifyStackError, stack_lock.ClaimError, OSError) as error:
        print(error, file=sys.stderr)
        return stack_lock.FAILED
    return 0


if __name__ == "__main__":
    sys.exit(main())

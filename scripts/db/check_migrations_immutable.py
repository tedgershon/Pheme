"""Fail when a branch changes a migration that is already on its base branch.

Compares the head commit with its merge base, and refuses to see a migration
merged to the base branch modified, deleted, renamed or replaced. Migrations the
branch itself adds may still be revised. Reads Git history only: no Docker, no
database and no credentials. Uncommitted changes are not checked.

    python scripts/db/check_migrations_immutable.py --base origin/main
"""

import argparse
import subprocess
import sys

MIGRATIONS = "supabase/migrations"


def git(repo, *args):
    result = subprocess.run(["git", "-C", str(repo), *args], capture_output=True, check=False)
    if result.returncode:
        error = result.stderr.decode(errors="replace").strip() or "no common ancestor"
        raise SystemExit(f"git {' '.join(args)} failed: {error}")
    return result.stdout.decode()


def migrations_at(repo, commit):
    """{path: blob} for each migration SQL file in the commit."""
    entries = git(repo, "ls-tree", "-r", "-z", commit, "--", MIGRATIONS).split("\0")
    found = {}
    for entry in filter(None, entries):
        details, path = entry.split("\t", 1)
        if path.endswith(".sql"):
            found[path] = details
    return found


def violations(repo, base, head):
    """(path, what happened) for each base migration the head would change."""
    merge_base = git(repo, "merge-base", base, head).strip()
    before = migrations_at(repo, merge_base)
    after = migrations_at(repo, head)
    on_base = migrations_at(repo, base)

    found = {}
    # Every migration the branch started from must still be there, unchanged.
    # A rename leaves its old path missing, however Git would describe it.
    for path, blob in before.items():
        if path not in after:
            found[path] = "deleted or renamed"
        elif after[path] != blob:
            found[path] = "modified"
    # A path merged to the base branch since then is immutable too.
    for path, blob in after.items():
        if path not in before and on_base.get(path, blob) != blob:
            found[path] = "replaced"
    return sorted(found.items())


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--base", required=True, help="base branch, such as origin/main")
    parser.add_argument("--head", default="HEAD", help="commit to check (default: HEAD)")
    parser.add_argument("--repo", default=".", help="repository to check (default: .)")
    args = parser.parse_args(argv)

    found = violations(args.repo, args.base, args.head)
    if not found:
        print(f"No migration on {args.base} is changed.")
        return 0
    for path, what in found:
        print(f"{path}: {what}, but it is already on {args.base}.", file=sys.stderr)
    print(
        "Merged migrations are immutable. Restore each file and add a new "
        f"timestamped migration under {MIGRATIONS}/ instead.",
        file=sys.stderr,
    )
    return 1


if __name__ == "__main__":
    sys.exit(main())

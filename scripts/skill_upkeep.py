"""Keep the verification skills true to the code they describe. Needs only Git.

    python scripts/skill_upkeep.py check [--base origin/main]
    python scripts/skill_upkeep.py changes [--base origin/main] [--diff]

check fails when a skill no longer describes the code: a cited file or folder
is gone (it names the rename Git recorded), a tracked Python function is
missing, a later migration replaced or dropped a tracked SQL function, or a
sync record is malformed or names a revision that is not on the base branch.

changes reports what changed since each sync record's revision (a catch-up
pass), or with --base since the merge base with that branch (the change in
hand), and which feature or property each change affects. It always exits 0.

The procedures that use them: .claude/skills/verify-pheme/UPKEEP.md and
.claude/skills/verify-settlement/UPKEEP.md.
"""

from __future__ import annotations

import argparse
import ast
import difflib
import fnmatch
import re
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path, PurePosixPath

PHEME = ".claude/skills/verify-pheme"
SETTLEMENT = ".claude/skills/verify-settlement"
MODEL = "scripts/formal/settlement_model.py"
MIGRATIONS = "supabase/migrations/"
STATUSES = ("in-sync", "updated", "bug", "blocked")
# Citations that do not start at a top-level folder are read from these.
SUB_ROOTS = ("frontend/", "backend/", "frontend/e2e/")
# A file added here is a user-facing surface that some feature should cite.
SURFACES = ("frontend/src/app/", "frontend/src/features/", "frontend/src/components/",
            "backend/routers/", "frontend/e2e/")
NOT_SURFACES = ("frontend/src/components/ui/", "frontend/e2e/support/")
# Tables whose triggers or columns settlement reads or writes.
SETTLEMENT_TABLES = ("markets", "bets", "transactions", "profiles", "disputes",
                     "community_votes", "resolution_votes")

FENCE = re.compile(r"^(```|~~~)[^\n]*\n(.*?)^\1[ \t]*$", re.MULTILINE | re.DOTALL)
INLINE = re.compile(r"`([^`\n]+(?:\n[^`\n]+)*)`")
LINK = re.compile(r"\[[^\]\n]*\]\(([^)\s]+)\)")
LINE_REF = re.compile(r"(.+?):(\d+)(?:-\d+)?")
NAME = r'"?(\w+)"?'
CREATE_FUNCTION = re.compile(
    rf"^[ \t]*CREATE[ \t]+(?:OR[ \t]+REPLACE[ \t]+)?FUNCTION[ \t]+(?:{NAME}[ \t]*\.[ \t]*)?{NAME}[ \t]*\(",
    re.IGNORECASE | re.MULTILINE)
DROP_FUNCTION = re.compile(
    rf"^[ \t]*DROP[ \t]+FUNCTION[ \t]+(?:IF[ \t]+EXISTS[ \t]+)?(?:{NAME}[ \t]*\.[ \t]*)?{NAME}\b", re.IGNORECASE | re.MULTILINE)
DECLARATION = re.compile(r"^\s*(--|CREATE|ALTER|DROP|GRANT|REVOKE|COMMENT)\b", re.IGNORECASE)


# ── Repository access ─────────────────────────────────────────────────────────


class Repo:
    def __init__(self, root: Path):
        self.root = root
        self._files = None
        self._at = {}
        self._commits = {}
        self._ancestors = {}

    def git(self, *args, check=True) -> str:
        result = subprocess.run(["git", "-C", str(self.root), *args], capture_output=True, check=False)
        if check and result.returncode:
            raise SystemExit(f"git {' '.join(args)} failed: {result.stderr.decode(errors='replace').strip()}")
        return result.stdout.decode(errors="replace")

    def files(self) -> set[str]:
        """Paths in the working tree that Git tracks or would track, and that exist."""
        if self._files is None:
            listed = self.git("ls-files", "-z", "--cached", "--others", "--exclude-standard").split("\0")
            self._files = {p for p in listed if p and (self.root / p).is_file()}
        return self._files

    def files_at(self, rev: str) -> set[str]:
        if rev not in self._at:
            self._at[rev] = set(filter(None, self.git("ls-tree", "-r", "-z", "--name-only", rev).split("\0")))
        return self._at[rev]

    def read(self, path: str) -> str:
        return (self.root / path).read_text(encoding="utf-8")

    def show(self, rev: str, path: str) -> str | None:
        result = subprocess.run(["git", "-C", str(self.root), "show", f"{rev}:{path}"],
                                capture_output=True, check=False)
        return result.stdout.decode("utf-8", errors="replace") if result.returncode == 0 else None

    def ignored(self, paths) -> set[str]:
        paths = list(paths)
        if not paths:
            return set()
        result = subprocess.run(["git", "-C", str(self.root), "check-ignore", "--no-index", "--stdin"],
                                input="\n".join(paths).encode(), capture_output=True, check=False)
        return set(result.stdout.decode().splitlines())

    def commit(self, rev: str) -> str | None:
        if rev not in self._commits:
            out = self.git("rev-parse", "--verify", "--quiet", f"{rev}^{{commit}}", check=False).strip()
            self._commits[rev] = out or None
        return self._commits[rev]

    def is_ancestor(self, rev: str, of: str) -> bool:
        if (rev, of) not in self._ancestors:
            self._ancestors[rev, of] = subprocess.run(
                ["git", "-C", str(self.root), "merge-base", "--is-ancestor", rev, of],
                capture_output=True, check=False).returncode == 0
        return self._ancestors[rev, of]

    def short(self, rev: str) -> str:
        return self.git("rev-parse", "--short", rev).strip()


# ── Citations ─────────────────────────────────────────────────────────────────


# A cited path is a pattern from the repository root: a file, a folder ending
# in "/", or a glob.
def covers(pattern: str, path: str) -> bool:
    if "*" in pattern:
        return fnmatch.fnmatchcase(path, pattern)
    return path.startswith(pattern) if pattern.endswith("/") else path == pattern


def exists(pattern: str, files: set[str]) -> bool:
    return pattern in files or ("*" in pattern or pattern.endswith("/")) and any(covers(pattern, f) for f in files)


def code_words(text: str):
    """(line, word) for each word in fenced blocks and inline code spans."""
    spans = []
    for fence in FENCE.finditer(text):
        spans.append((fence.start(2), fence.group(2)))
    unfenced = FENCE.sub(lambda m: "\n" * m.group(0).count("\n"), text)
    for span in INLINE.finditer(unfenced):
        spans.append((span.start(1), span.group(1)))
    for start, chunk in spans:
        for word in re.finditer(r"\S+", chunk):
            yield text.count("\n", 0, start + word.start()) + 1, word.group(0)


def path_like(word: str) -> tuple[str, int | None] | None:
    word = word.lstrip("(").rstrip(",;)")
    # Git refs such as origin/main are not paths.
    if "/" not in word or word.startswith(("/", "-", "~", "./", "../", "http", "origin/", "upstream/")):
        return None
    if any(c in word for c in "<>\"'(){}$|&=\\@`"):
        return None
    line = None
    if match := LINE_REF.fullmatch(word):
        word, line = match.group(1), int(match.group(2))
    if any(not part for part in word.rstrip("/").split("/")):
        return None
    return word, line


def candidates(word: str, top_level: set[str]) -> list[str]:
    if word.split("/", 1)[0] in top_level:
        return [word]
    return [word, *(root + word for root in SUB_ROOTS)]


def as_pattern(candidate: str, files: set[str]) -> str:
    """A folder cited without its trailing slash is still a folder."""
    if candidate.endswith("/") or "*" in candidate or candidate in files:
        return candidate
    return candidate + "/" if exists(candidate + "/", files) else candidate


def markdown_files(repo: Repo, skill_dir: str) -> list[str]:
    return sorted(p for p in repo.files() if p.startswith(skill_dir + "/") and p.endswith(".md"))


def citations(repo: Repo, source: str, extra_files: set[str] = frozenset()):
    """Resolve each cited path. Returns (patterns, unresolved, broken links).

    A path is resolved if it exists now or in ``extra_files`` (a revision's files);
    a path Git ignores, such as node_modules/ or .venv/, is runtime state, not a citation.
    """
    text = repo.read(source)
    files = repo.files()
    known = files | set(extra_files)
    top_level = {f.split("/", 1)[0] for f in known if "/" in f}
    found, pending = [], []
    for line, word in code_words(text):
        parsed = path_like(word)
        if parsed is None:
            continue
        written = parsed[0]
        options = candidates(written, top_level)
        match = next((c for c in options if exists(c, known) or exists(c + "/", known)), None)
        if match is None:
            pending.append((line, written, options))
        elif (pattern := as_pattern(match, known)).count("/") > 1 or not pattern.endswith("/"):
            # A bare top-level folder ("From `frontend/`:") says where a command runs, not what it covers.
            found.append(pattern)
    ignored = repo.ignored({form for _, _, options in pending for o in options for form in ignore_forms(o)})
    unresolved = [(line, written) for line, written, options in pending
                  if not any(form in ignored for o in options for form in ignore_forms(o))]
    broken = []
    base = PurePosixPath(source).parent
    for link in LINK.finditer(FENCE.sub("", text)):
        target = link.group(1).split("#", 1)[0]
        if not target or re.match(r"^[a-z]+:", target):
            continue
        resolved = normalize(base / target)
        if resolved is None or not (resolved in files or exists(resolved.rstrip("/") + "/", files)):
            broken.append((text.count("\n", 0, link.start()) + 1, link.group(1)))
    return found, unresolved, broken


def ignore_forms(path: str) -> tuple[str, str]:
    """The path, and a file inside it so that folder-only rules (".next-e2e/") apply.

    Never a form ending in "/": Git reports those as matching a blank .gitignore line.
    """
    path = path.rstrip("/")
    return path, f"{path}/.skill-upkeep-probe"


def normalize(path: PurePosixPath) -> str | None:
    parts = []
    for part in path.parts:
        if part == "..":
            if not parts:
                return None
            parts.pop()
        elif part != ".":
            parts.append(part)
    return "/".join(parts)


def moved_to(pattern: str, entries) -> tuple[set[str], bool]:
    """Where renames in ``entries`` took ``pattern`` (a file or folder), and whether it was deleted."""
    targets, deleted = set(), False
    for status, old, new in entries:
        if old == pattern:
            if status == "R":
                targets.add(new)
            deleted |= status == "D"
        elif old.startswith(pattern + "/"):
            suffix = old[len(pattern):]
            if status == "R":
                targets.add(new[: -len(suffix)] + "/" if new.endswith(suffix) else new)
            deleted |= status == "D"
    return targets, deleted


def where_now(repo: Repo, path: str) -> str:
    """Where a cited path went: the rename Git recorded, else a file of the same name."""
    pattern = path.rstrip("/")
    working = list(name_status(repo.git("diff", "-M", "--name-status", "-z", "HEAD", check=False)))
    targets, deleted = moved_to(pattern, working)
    if targets or deleted:
        return f"{'renamed to ' + ', '.join(sorted(targets)) if targets else 'deleted'} in the working tree"
    commit = repo.git("log", "-1", "--format=%H", "--", pattern, check=False).strip()
    if commit:
        targets, deleted = moved_to(pattern, name_status(
            repo.git("show", "-M", "--name-status", "-z", "--format=", commit)))
        if targets:
            return f"renamed to {', '.join(sorted(targets))} in {repo.short(commit)}"
        if deleted:
            return f"deleted in {repo.short(commit)}"
    name = PurePosixPath(pattern).name
    same = sorted(f for f in repo.files() if PurePosixPath(f).name == name)
    if same:
        return f"a file of the same name is at {', '.join(same[:3])}"
    return "not found in this checkout's history"


def name_status(output: str):
    """(status letter, old path, new path) from ``git diff --name-status -z``."""
    tokens = output.split("\0")
    i = 0
    while i < len(tokens) and tokens[i]:
        status = tokens[i][0]
        if status in "RC":
            yield status, tokens[i + 1], tokens[i + 2]
            i += 3
        else:
            yield status, tokens[i + 1], tokens[i + 1]
            i += 2


# ── Tables ────────────────────────────────────────────────────────────────────


def table_after(text: str, heading: str):
    """(line number, cells) for each body row of the first table under ``heading``."""
    lines = text.splitlines()
    try:
        start = next(i for i, line in enumerate(lines) if line.strip() == heading)
    except StopIteration:
        return None
    level = len(heading) - len(heading.lstrip("#"))
    rows, seen_table = [], False
    for number, line in enumerate(lines[start + 1:], start + 2):
        stripped = line.strip()
        marks = len(stripped) - len(stripped.lstrip("#"))
        if marks and stripped[marks:marks + 1] == " " and marks <= level:
            break
        if stripped.startswith("|"):
            seen_table = True
            rows.append((number, [c.strip() for c in stripped.strip("|").split("|")]))
        elif seen_table:
            break
    if len(rows) < 2:
        return []
    header = [h.lower() for h in rows[0][1]]
    return [(n, dict(zip(header, cells, strict=False)) | {"_first": cells[0]}) for n, cells in rows[2:]]


def unquote(cell: str) -> str:
    if link := re.fullmatch(r"\[[^\]]*\]\(([^)]+)\)", cell):
        return link.group(1)
    return cell.strip("`").strip()


@dataclass
class Row:
    key: str
    status: str
    revision: str
    evidence: str
    line: int


def sync_record(repo: Repo, skill: str):
    path = f"{skill}/UPKEEP.md"
    if path not in repo.files():
        return path, None
    rows = table_after(repo.read(path), "## Sync record")
    if rows is None:
        return path, None
    return path, [Row(unquote(r["_first"]), r.get("status", "").strip("`"), unquote(r.get("revision", "")),
                      r.get("evidence", ""), n) for n, r in rows]


def model_properties(repo: Repo) -> list[str]:
    tree = ast.parse(repo.read(MODEL))
    for node in tree.body:
        if (isinstance(node, ast.Assign) and any(isinstance(t, ast.Name) and t.id == "PROPERTIES" for t in node.targets)
                and isinstance(node.value, ast.Dict)):
            return [k.value for k in node.value.keys if isinstance(k, ast.Constant)]
    raise SystemExit(f"{MODEL} defines no PROPERTIES dictionary.")


# ── Tracked settlement code ───────────────────────────────────────────────────


@dataclass(frozen=True)
class Tracked:
    symbol: str      # schema.name for SQL, a function name for Python
    path: str
    line: int | None
    row: int

    @property
    def sql(self) -> bool:
        return self.path.endswith(".sql")

    @property
    def bare(self) -> str:
        return self.symbol.rsplit(".", 1)[-1]


def tracked_code(repo: Repo) -> list[Tracked]:
    rows = table_after(repo.read(f"{SETTLEMENT}/SKILL.md"), "### Tracked code") or []
    out = []
    for number, row in rows:
        parsed = path_like(unquote(row.get("defined in", "")))
        if parsed is None:
            raise SystemExit(f"{SETTLEMENT}/SKILL.md:{number}: 'Defined in' must be a path, optionally with :line.")
        out.append(Tracked(unquote(row["_first"]), parsed[0], parsed[1], number))
    return out


def qualified(schema: str | None, name: str) -> str:
    return f"{(schema or 'public').lower()}.{name.lower()}"


def definitions(sources) -> dict[str, list[tuple[str, str, int]]]:
    """{schema.name: [(CREATE or DROP, path, line), ...]} across migrations in file-name order."""
    found: dict[str, list] = {}
    for path, text in sorted(sources):
        events = [(m.start(), "CREATE", qualified(m.group(1), m.group(2))) for m in CREATE_FUNCTION.finditer(text)]
        events += [(m.start(), "DROP", qualified(m.group(1), m.group(2))) for m in DROP_FUNCTION.finditer(text)]
        for offset, kind, name in sorted(events):
            found.setdefault(name, []).append((kind, path, text.count("\n", 0, offset) + 1))
    return found


def migrations_now(repo: Repo):
    return [(p, repo.read(p)) for p in repo.files() if p.startswith(MIGRATIONS) and p.endswith(".sql")]


def definitions_at(repo: Repo, rev: str):
    """definitions() for the migrations at ``rev``, from one ``git grep`` instead of reading each file."""
    pattern = r"^[[:space:]]*(CREATE|DROP)[[:space:]].*FUNCTION[[:space:]]"
    found = repo.git("grep", "-n", "-I", "-i", "-E", pattern, rev, "--", f"{MIGRATIONS}*.sql", check=False)
    by_file: dict[str, list[str]] = {}
    for hit in found.splitlines():
        _, path, line, content = hit.split(":", 3)
        # Blank lines keep each statement on its own line number for definitions().
        lines = by_file.setdefault(path, [])
        lines += [""] * (int(line) - 1 - len(lines)) + [content]
    return definitions((path, "\n".join(lines)) for path, lines in by_file.items())


def definition_text(text: str, line: int) -> str:
    lines = text.splitlines(keepends=True)
    body = "".join(lines[line - 1:])
    if quote := re.search(r"\$(\w*)\$", body):
        close = body.find(quote.group(0), quote.end())
        if close != -1:
            end = body.find(";", close)
            return body[: end + 1 if end != -1 else close + len(quote.group(0))]
    return "".join(lines[line - 1: line + 60])


def python_function(source: str, name: str):
    try:
        tree = ast.parse(source)
    except SyntaxError:
        return None
    return next((node for node in ast.walk(tree)
                 if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name == name), None)


def python_functions(source: str | None) -> dict[str, ast.AST]:
    if source is None:
        return {}
    try:
        tree = ast.parse(source)
    except SyntaxError:
        return {}
    return {node.name: node for node in ast.walk(tree) if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))}


# ── check ─────────────────────────────────────────────────────────────────────


def check(repo: Repo, base: str) -> list[str]:
    errors: list[str] = []
    base_commit = repo.commit(base)
    if base_commit is None:
        raise SystemExit(f"Unknown base {base!r}; fetch it or pass --base.")

    for skill in (PHEME, SETTLEMENT):
        for source in markdown_files(repo, skill):
            _, unresolved, broken = citations(repo, source)
            for line, written in unresolved:
                errors.append(f"{source}:{line}: cites {written}, which does not exist "
                              f"({where_now(repo, cited_path(repo, written))}). Update the citation, then rerun "
                              f"what it describes ({skill}/UPKEEP.md).")
            for line, target in broken:
                errors.append(f"{source}:{line}: links to {target}, which does not exist.")
        errors += check_record(repo, skill, base, base_commit)

    feature_files = {p[len(PHEME) + 1:] for p in markdown_files(repo, f"{PHEME}/features")} - {"features/README.md"}
    index = table_after(repo.read(f"{PHEME}/features/README.md"), "## Features") or []
    indexed = {"features/" + unquote(r.get("file", "")) for _, r in index}
    for missing in sorted(feature_files - indexed):
        errors.append(f"{PHEME}/features/README.md: the Features table does not list {missing}.")
    for extra in sorted(indexed - feature_files):
        errors.append(f"{PHEME}/features/README.md: the Features table lists {extra}, which does not exist.")
    errors += check_rows(repo, PHEME, {"SKILL.md", *feature_files}, "file")
    errors += check_rows(repo, SETTLEMENT, set(model_properties(repo)), "property")
    errors += check_tracked(repo)
    return errors


def cited_path(repo: Repo, written: str) -> str:
    """The most likely root-relative path of a citation that no longer resolves."""
    top_level = {f.split("/", 1)[0] for f in repo.files() if "/" in f}
    options = candidates(written, top_level)
    if len(options) == 1:
        return written
    for option in options:
        if repo.git("log", "-1", "--format=%H", "--", option.rstrip("/"), check=False).strip():
            return option
    return written


def check_record(repo: Repo, skill: str, base: str, base_commit: str) -> list[str]:
    path, rows = sync_record(repo, skill)
    if rows is None:
        return [f"{path}: no '## Sync record' table."]
    errors = []
    for row in rows:
        where = f"{path}:{row.line}"
        if row.status not in STATUSES:
            errors.append(f"{where}: status {row.status!r} for {row.key} is not one of {', '.join(STATUSES)}.")
        commit = repo.commit(row.revision) if row.revision else None
        if commit is None:
            errors.append(f"{where}: revision {row.revision!r} for {row.key} is not a commit in this repository.")
        elif not repo.is_ancestor(commit, base_commit):
            errors.append(f"{where}: revision {row.revision} for {row.key} is not on {base}. Record the merge "
                          f"base of the verified checkout with {base} (git merge-base {base} HEAD).")
        if not row.evidence.strip():
            errors.append(f"{where}: {row.key} has no evidence.")
    return errors


def check_rows(repo: Repo, skill: str, expected: set[str], kind: str) -> list[str]:
    path, rows = sync_record(repo, skill)
    if rows is None:
        return []
    keys = [r.key for r in rows]
    errors = [f"{path}: the sync record lists {k} twice." for k in sorted({k for k in keys if keys.count(k) > 1})]
    errors += [f"{path}: the sync record has no row for {kind} {k}." for k in sorted(expected - set(keys))]
    errors += [f"{path}: the sync record lists {k}, which is not a {kind} of {skill}." for k in sorted(set(keys) - expected)]
    return errors


def check_tracked(repo: Repo) -> list[str]:
    source = f"{SETTLEMENT}/SKILL.md"
    tracked = tracked_code(repo)
    if not tracked:
        return [f"{source}: no '### Tracked code' table."]
    errors = []
    defs = definitions(migrations_now(repo))
    upkeep = f"follow {SETTLEMENT}/UPKEEP.md"
    for t in tracked:
        where = f"{source}:{t.row}"
        if t.path not in repo.files():
            errors.append(f"{where}: {t.symbol} is cited in {t.path}, which does not exist "
                          f"({where_now(repo, t.path)}); {upkeep}.")
            continue
        if t.sql:
            events = defs.get(t.symbol.lower())
            if not events:
                errors.append(f"{where}: no migration defines {t.symbol}; {upkeep}.")
                continue
            kind, path, line = events[-1]
            if kind == "DROP":
                errors.append(f"{where}: {path}:{line} drops {t.symbol}, which the model describes; {upkeep}.")
            elif (path, line) != (t.path, t.line):
                errors.append(f"{where}: the skill cites {t.path}:{t.line} for {t.symbol}, but its effective "
                              f"definition is {path}:{line}. A later migration replaced a modeled function: "
                              f"{upkeep}.")
        elif python_function(repo.read(t.path), t.symbol) is None:
            moved = [p for p in sorted(repo.files()) if p.endswith(".py") and p.startswith("backend/")
                     and python_function(repo.read(p), t.symbol) is not None]
            hint = f"it is now defined in {', '.join(moved)}" if moved else "no backend module defines it"
            errors.append(f"{where}: {t.path} no longer defines {t.symbol} ({hint}); {upkeep}.")
    return errors


# ── changes ───────────────────────────────────────────────────────────────────


@dataclass
class Change:
    status: str
    old: str
    new: str

    def paths(self):
        return {self.old, self.new}

    def describe(self) -> str:
        return f"{self.status}  {self.old} -> {self.new}" if self.old != self.new else f"{self.status}  {self.new}"


def changes_since(repo: Repo, rev: str) -> list[Change]:
    out = [Change(s, o, n) for s, o, n in name_status(repo.git("diff", "-M", "--name-status", "-z", rev))]
    tracked = {c.new for c in out}
    out += [Change("A", p, p) for p in sorted(repo.files() - repo.files_at(rev) - tracked)]
    return sorted(out, key=lambda c: c.new)


def commits_touching(repo: Repo, rev: str, paths) -> list[str]:
    specs = sorted({p.rstrip("/") if "*" not in p else f":(glob){p}" for p in paths})
    if not specs:
        return []
    return repo.git("log", "--format=%h %s", f"{rev}..HEAD", "--", *specs).splitlines()


@dataclass
class Report:
    lines: list[str] = field(default_factory=list)

    def add(self, text: str = "", indent: int = 0):
        self.lines.append("  " * indent + text if text else "")


def revision_groups(repo: Repo, skill: str, base: str | None):
    _, rows = sync_record(repo, skill)
    rows = rows or []
    if base is not None:
        merge_base = repo.git("merge-base", base, "HEAD").strip()
        yield f"merge base {repo.short(merge_base)} with {base}", merge_base, rows
        return
    by_rev: dict[str, list[Row]] = {}
    for row in rows:
        if commit := repo.commit(row.revision):
            by_rev.setdefault(commit, []).append(row)
    for commit, group in by_rev.items():
        yield f"revision {repo.short(commit)}", commit, group


def pheme_changes(repo: Repo, base: str | None, report: Report):
    for label, rev, rows in revision_groups(repo, PHEME, base):
        diff = changes_since(repo, rev)
        report.add(f"verify-pheme: changes since {label}")
        covered_new = set()
        any_listed = False
        # Paths cited now or as they were at the revision, so a moved file still maps to its feature.
        cited_by = {row.key: citations(repo, f"{PHEME}/{row.key}", repo.files_at(rev))[0]
                    for row in rows if f"{PHEME}/{row.key}" in repo.files()}
        for row in rows:
            cited = cited_by.get(row.key)
            if cited is None:
                continue
            hits = [c for c in diff if any(covers(ct, p) for ct in cited for p in c.paths())]
            if not hits:
                continue
            any_listed = True
            report.add(f"{row.key} ({row.status} at {row.revision}):", 1)
            for change in hits:
                note = ""
                if change.status == "R" and any(covers(ct, change.old) for ct in cited):
                    note = "  [cited path moved: update the citation]"
                    covered_new.add(change.new)
                elif change.status == "D" and change.old in cited:
                    note = "  [cited file deleted]"
                report.add(change.describe() + note, 2)
            for commit in commits_touching(repo, rev, set(cited)):
                report.add(f"commit {commit}", 2)
        all_cited = [ct for cited in cited_by.values() for ct in cited]
        uncovered = [c for c in diff if c.status in "AR" and c.new.startswith(SURFACES)
                     and not c.new.startswith(NOT_SURFACES) and c.new not in covered_new
                     and not any(covers(ct, c.new) for ct in all_cited)]
        if uncovered:
            any_listed = True
            report.add("Added user-facing files no feature cites (add each to the feature that owns it):", 1)
            for change in uncovered:
                report.add(change.describe(), 2)
        if not any_listed:
            report.add("No change to a cited path.", 1)
        report.add()


def settlement_changes(repo: Repo, base: str | None, show_diff: bool, report: Report):
    tracked = tracked_code(repo)
    sql_names = {t.symbol.lower() for t in tracked if t.sql}
    bare_names = {t.bare for t in tracked if t.sql}
    python_tracked = [t for t in tracked if not t.sql]
    for label, rev, rows in revision_groups(repo, SETTLEMENT, base):
        diff = changes_since(repo, rev)
        report.add(f"verify-settlement: changes since {label} "
                   f"({', '.join(f'{r.key} {r.status}' for r in rows)})")
        listed = False
        now_files = repo.files()
        migration_changes = [c for c in diff if c.new.startswith(MIGRATIONS) and c.new.endswith(".sql")
                             and c.new in now_files]
        before = definitions_at(repo, rev) if migration_changes else {}
        for change in migration_changes:
            if change.status != "A":
                report.add(f"{change.describe()}  [an existing migration changed]", 1)
                listed = True
                continue
            text = repo.read(change.new)
            notes, diffs = [], []
            for name, events in sorted(definitions([(change.new, text)]).items()):
                if name not in sql_names:
                    continue
                old = before.get(name, [])
                was = f"{old[-1][1]}:{old[-1][2]}" if old else "nothing"
                for kind, _, line in events:
                    verb = "replaces" if kind == "CREATE" else "drops"
                    notes.append(f"{verb} {name} at line {line} (effective definition was {was})")
                    if show_diff and kind == "CREATE" and old:
                        old_text = definition_text(repo.show(rev, old[-1][1]) or "", old[-1][2])
                        diffs += difflib.unified_diff(old_text.splitlines(), definition_text(text, line).splitlines(),
                                                      was, f"{change.new}:{line}", lineterm="")
            # A call inside a function body, not the name in a declaration or comment.
            body = [ln for ln in text.splitlines() if not DECLARATION.match(ln)]
            notes += [f"calls {name}" for name in sorted(bare_names)
                      if any(re.search(rf"\b{name}\b", ln) for ln in body)]
            for table in SETTLEMENT_TABLES:
                if re.search(rf"^\s*(CREATE\s+(OR\s+REPLACE\s+)?TRIGGER\b[^;]*\bON\s+(public\.)?\"?{table}\b|"
                             rf"ALTER\s+TABLE\s+(ONLY\s+)?(public\.)?\"?{table}\b)", text, re.IGNORECASE | re.MULTILINE | re.DOTALL):
                    notes.append(f"changes table {table} or its triggers")
            summary = "; ".join(notes) or "no tracked function, trigger or settlement table"
            report.add(f"{change.describe()}  [{summary}]", 1)
            for line in diffs:
                report.add(line, 2)
            listed = True

        python_paths = sorted({t.path for t in python_tracked})
        for path in python_paths:
            old_source = repo.show(rev, path)
            new_source = repo.read(path) if path in now_files else None
            old_funcs, new_funcs = python_functions(old_source), python_functions(new_source)
            for t in (t for t in python_tracked if t.path == path):
                old, new = old_funcs.get(t.symbol), new_funcs.get(t.symbol)
                if new is None:
                    report.add(f"{path}: {t.symbol} is gone from this file", 1)
                    listed = True
                elif old is None:
                    report.add(f"{path}: {t.symbol} is new since the revision", 1)
                    listed = True
                elif ast.dump(old) != ast.dump(new):
                    report.add(f"{path}: {t.symbol} changed", 1)
                    listed = True
                    if show_diff:
                        for d in difflib.unified_diff(ast.get_source_segment(old_source, old).splitlines(),
                                                      ast.get_source_segment(new_source, new).splitlines(),
                                                      f"{rev[:8]}:{path}", path, lineterm=""):
                            report.add(d, 2)
        tracked_names = {(t.path, t.symbol) for t in python_tracked}
        for change in diff:
            if not (change.new.startswith("backend/") and change.new.endswith(".py")) or change.new not in now_files:
                continue
            new_source = repo.read(change.new)
            old_funcs = python_functions(repo.show(rev, change.old))
            for name, node in python_functions(new_source).items():
                if (change.new, name) in tracked_names:
                    continue
                strings = {n.value for n in ast.walk(node) if isinstance(n, ast.Constant) and isinstance(n.value, str)}
                calls = sorted(strings & bare_names)
                if calls and (name not in old_funcs or ast.dump(old_funcs[name]) != ast.dump(node)):
                    report.add(f"{change.new}: {name} calls {', '.join(calls)} and is new or changed "
                               "(new code reaching settlement?)", 1)
                    listed = True
        verification = [c for c in diff if c.new.startswith(("scripts/formal/", "scripts/db/settlement_replay.py"))]
        for change in verification:
            report.add(f"{change.describe()}  [the model, checker or replay changed]", 1)
            listed = True
        paths = {MIGRATIONS, *python_paths, "scripts/formal/", "scripts/db/settlement_replay.py"}
        for commit in commits_touching(repo, rev, paths):
            report.add(f"commit {commit}", 1)
        if not listed:
            report.add("No change to tracked settlement code, migrations or the model.", 1)
        report.add()


# ── Entry point ───────────────────────────────────────────────────────────────


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("command", choices=("check", "changes"))
    parser.add_argument("--base", help="base branch, such as origin/main. check: revisions must be on it "
                                       "(default HEAD). changes: report since the merge base with it "
                                       "instead of since each sync record's revision.")
    parser.add_argument("--diff", action="store_true", help="changes: show replaced SQL and changed Python definitions")
    parser.add_argument("--repo", default=Path(__file__).resolve().parents[1], type=Path,
                        help="repository to check (default: this one)")
    args = parser.parse_args(argv)
    repo = Repo(args.repo.resolve())

    if args.command == "check":
        errors = check(repo, args.base or "HEAD")
        if errors:
            for error in errors:
                print(error, file=sys.stderr)
            print(f"{len(errors)} problem(s): the verification skills no longer describe this code.",
                  file=sys.stderr)
            return 1
        print("The verification skills' citations, tracked code and sync records match this checkout.")
        return 0

    report = Report()
    pheme_changes(repo, args.base, report)
    settlement_changes(repo, args.base, args.diff, report)
    print("\n".join(report.lines).rstrip())
    return 0


if __name__ == "__main__":
    sys.exit(main())

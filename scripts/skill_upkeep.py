"""Keep the verification skills true to the code they describe. Needs only Git.

    python scripts/skill_upkeep.py check [--base origin/main]
    python scripts/skill_upkeep.py changes [--base origin/main] [--diff]

check fails when a skill no longer describes the code: a cited file or folder
is gone (it names the rename Git recorded); a tracked Python name is missing; a
later migration replaced, altered or dropped a tracked SQL function, or touches
one in a statement it cannot classify; a tracked function left the table since
the base without a retirement entry; or a sync record is malformed or names a
revision that is not a full commit ID on the base branch.

changes reports what changed since each sync record's revision (a catch-up
pass), or with --base since the merge base with that branch (the change in
hand), and which feature or property each change affects. Coverage is read from
the skills as they are now and as they were at that revision, so removing a
citation or a tracked function does not hide the change. It always exits 0.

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
# A sync record names a commit, never a branch, tag or expression that can move.
REVISION = re.compile(r"[0-9a-f]{40}(?:[0-9a-f]{24})?")
# Citations that do not start at a top-level folder are read from these.
SUB_ROOTS = ("frontend/", "backend/", "frontend/e2e/")
# A source file added or changed here should be cited by the feature it implements.
SOURCES = ("frontend/src/", "backend/routers/", "backend/services/", "frontend/e2e/")
NOT_SOURCES = ("frontend/src/components/ui/", "frontend/e2e/support/")
# Tables whose triggers or columns settlement reads or writes.
SETTLEMENT_TABLES = ("markets", "bets", "transactions", "profiles", "disputes",
                     "community_votes", "resolution_votes")

FENCE = re.compile(r"^(```|~~~)[^\n]*\n(.*?)^\1[ \t]*$", re.MULTILINE | re.DOTALL)
INLINE = re.compile(r"`([^`\n]+(?:\n[^`\n]+)*)`")
LINK = re.compile(r"\[[^\]\n]*\]\(([^)\s]+)\)")
LINE_REF = re.compile(r"(.+?):(\d+)(?:-\d+)?")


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

    def read_at(self, rev: str, paths) -> dict[str, str]:
        """{path: text} at ``rev`` for each path that exists there, in one ``git cat-file``."""
        paths = [p for p in paths if p in self.files_at(rev)]
        if not paths:
            return {}
        out = subprocess.run(["git", "-C", str(self.root), "cat-file", "--batch"],
                             input="".join(f"{rev}:{p}\n" for p in paths).encode(),
                             capture_output=True, check=True).stdout
        texts, i = {}, 0
        for path in paths:
            end = out.index(b"\n", i)
            size = int(out[i:end].split()[2])
            texts[path] = out[end + 1:end + 1 + size].decode("utf-8", errors="replace").replace("\r\n", "\n")
            i = end + 1 + size + 1
        return texts

    def show(self, rev: str, path: str) -> str | None:
        return self.read_at(rev, [path]).get(path)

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

    def merge_base(self, base: str) -> str:
        return self.git("merge-base", base, "HEAD").strip()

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


def ignore_forms(path: str) -> tuple[str, str]:
    """The path, and a file inside it so that folder-only rules (".next-e2e/") apply.

    Never a form ending in "/": Git reports those as matching a blank .gitignore line.
    """
    path = path.rstrip("/")
    return path, f"{path}/.skill-upkeep-probe"


def citations(repo: Repo, source: str, known: set[str] | None = None, text: str | None = None):
    """Resolve each path a skill file cites. Returns (patterns, unresolved, broken links).

    ``known`` is the set of files a citation may name (default: the working tree);
    ``text`` reads an earlier version of the file instead of the working tree.
    A path Git ignores, such as node_modules/ or .venv/, is runtime state, not a citation.
    """
    current = text is None
    text = repo.read(source) if current else text
    files = repo.files()
    known = files if known is None else known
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
    if not current:
        return found, [], []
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


# ── SQL migrations ────────────────────────────────────────────────────────────
#
# Migrations are split into top-level statements with comments blanked out and
# quoted text kept, so a declaration counts wherever PostgreSQL would read one:
# across lines, with quoted names, and never inside a comment or a string. A
# function is identified by its name and input argument types, as PostgreSQL
# identifies it, so a new overload does not replace the tracked function.


@dataclass(frozen=True)
class Statement:
    start: int   # offset of its first character in the migration
    end: int
    code: str    # the statement with comments blanked, same length as the source
    line: int


DOLLAR_TAG = re.compile(r"\$(?:[A-Za-z_][A-Za-z_0-9]*)?\$")


def sql_statements(text: str) -> list[Statement]:
    code, statements, start, i, n = list(text), [], None, 0, len(text)

    def blank(a, b):
        for k in range(a, b):
            if code[k] != "\n":
                code[k] = " "

    def finish(end):
        nonlocal start
        if start is not None and "".join(code[start:end]).strip(" ;\n\t"):
            statements.append(Statement(start, end, "".join(code[start:end]), text.count("\n", 0, start) + 1))
        start = None

    while i < n:
        c = text[i]
        if text.startswith("--", i):
            j = text.find("\n", i)
            j = n if j == -1 else j
            blank(i, j)
            i = j
            continue
        if text.startswith("/*", i):  # block comments nest
            depth, j = 0, i
            while j < n:
                if text.startswith("/*", j):
                    depth, j = depth + 1, j + 2
                elif text.startswith("*/", j):
                    depth, j = depth - 1, j + 2
                    if depth == 0:
                        break
                else:
                    j += 1
            blank(i, j)
            i = j
            continue
        if c.isspace():
            i += 1
            continue
        if start is None:
            start = i
        if c == ";":
            finish(i + 1)
            i += 1
            continue
        if c in "'\"":
            # E'...' strings take backslash escapes; quotes are doubled in all of them.
            escapes = c == "'" and i > 0 and text[i - 1] in "eE" and not (i > 1 and (text[i - 2].isalnum() or text[i - 2] == "_"))
            j = i + 1
            while j < n:
                if escapes and text[j] == "\\":
                    j += 2
                elif text[j] == c:
                    if not text.startswith(c * 2, j):
                        break
                    j += 2
                else:
                    j += 1
            i = j + 1
            continue
        # $tag$ opens a dollar-quoted string, but not inside a name such as a$b.
        if (c == "$" and not (i > 0 and (text[i - 1].isalnum() or text[i - 1] == "_"))
                and (tag := DOLLAR_TAG.match(text, i))):
            close = text.find(tag.group(0), tag.end())
            i = n if close == -1 else close + len(tag.group(0))
            continue
        i += 1
    finish(n)
    return statements


IDENT = re.compile(r'"((?:[^"]|"")+)"|([A-Za-z_][A-Za-z_0-9$]*)')
SPACE = re.compile(r"\s*")


def identifier(code: str, pos: int):
    """(name, end) for the identifier at ``pos``; quoted names keep their case."""
    pos = SPACE.match(code, pos).end()
    if not (m := IDENT.match(code, pos)):
        return None
    return (m.group(1).replace('""', '"') if m.group(1) is not None else m.group(2).lower()), m.end()


def function_name(code: str, pos: int):
    """(name, end) for a possibly schema-qualified function name at ``pos``."""
    if not (first := identifier(code, pos)):
        return None
    dot = SPACE.match(code, first[1]).end()
    if code.startswith(".", dot) and (second := identifier(code, dot + 1)):
        return f"{first[0]}.{second[0]}", second[1]
    return first


def closing_paren(code: str, open_at: int) -> int | None:
    depth, quote, i = 0, None, open_at
    while i < len(code):
        c = code[i]
        if quote:
            if c == quote:
                quote = None
        elif c in "'\"":
            quote = c
        elif c == "(":
            depth += 1
        elif c == ")":
            depth -= 1
            if depth == 0:
                return i
        i += 1
    return None


def split_top(text: str, sep: str = ",") -> list[str]:
    parts, depth, quote, current = [], 0, None, []
    for c in text:
        if quote:
            quote = None if c == quote else quote
        elif c in "'\"":
            quote = c
        elif c in "([":
            depth += 1
        elif c in ")]":
            depth -= 1
        elif c == sep and depth == 0:
            parts.append("".join(current))
            current = []
            continue
        current.append(c)
    parts.append("".join(current))
    return parts


ARG_MODES = {"in", "out", "inout", "variadic"}
TYPE_STARTS = {"uuid", "text", "integer", "int", "int2", "int4", "int8", "smallint", "bigint", "numeric",
               "decimal", "real", "double", "float", "float4", "float8", "boolean", "bool", "json", "jsonb",
               "timestamp", "timestamptz", "time", "timetz", "date", "interval", "character", "char",
               "varchar", "bpchar", "bytea", "bit", "money", "inet", "cidr", "xml", "oid", "regclass", "void",
               "record", "anyelement", "anyarray", "setof"}
TYPE_ALIASES = {"int": "integer", "int4": "integer", "int2": "smallint", "int8": "bigint", "bool": "boolean",
                "timestamptz": "timestamp with time zone", "timestamp": "timestamp without time zone",
                "timetz": "time with time zone", "time": "time without time zone",
                "varchar": "character varying", "char": "character", "bpchar": "character",
                "float": "double precision", "float8": "double precision", "float4": "real", "decimal": "numeric"}
TYPE_TOKEN = re.compile(r'"(?:[^"]|"")+"|\[[^\]]*\]|\([^)]*\)|[^\s"\[(]+')


def normalize_type(text: str) -> str:
    text = re.sub(r'"((?:[^"]|"")+)"', lambda m: m.group(1).replace('""', '"'), text).lower()
    text = re.sub(r"\([^)]*\)", "", text)                       # length and precision modifiers
    arrays = len(re.findall(r"\[[^\]]*\]", text))
    text = " ".join(re.sub(r"\[[^\]]*\]", " ", text).split())
    text = re.sub(r"^(public|pg_catalog)\s*\.\s*", "", text)
    return TYPE_ALIASES.get(text, text) + "[]" * arrays


def signature(args: str) -> tuple[str, ...]:
    """The input argument types of a function's argument list, as PostgreSQL identifies it."""
    types = []
    for arg in split_top(args):
        arg = re.split(r"\s+DEFAULT\s+|\s*=\s*", arg.strip(), maxsplit=1, flags=re.IGNORECASE)[0]
        tokens = TYPE_TOKEN.findall(arg)
        mode = "in"
        if tokens and tokens[0].lower() in ARG_MODES:
            mode, tokens = tokens[0].lower(), tokens[1:]
        if mode == "out" or not tokens:
            continue
        # "name type": a leading word that is not a type keyword names the argument.
        if len(tokens) > 1 and tokens[0].strip('"').lower() not in TYPE_STARTS and tokens[1][0] not in "[(":
            tokens = tokens[1:]
        types.append(normalize_type(" ".join(tokens)))
    return tuple(types)


@dataclass(frozen=True)
class Event:
    """One statement's effect on a function: CREATE, ALTER, DROP, or UNCLASSIFIED."""
    kind: str
    name: str | None                  # schema.name; None when the statement names no function we can read
    signature: tuple | None           # None: every overload of the name
    path: str
    line: int
    start: int
    end: int
    words: frozenset = frozenset()    # identifiers in an UNCLASSIFIED statement

    @property
    def where(self) -> str:
        return f"{self.path}:{self.line}"

    def touches(self, name: str, sig: tuple) -> bool:
        if self.kind == "UNCLASSIFIED":
            bare = name.rsplit(".", 1)[-1]
            if self.name is None:
                return bare in self.words
            return self.name in (name, bare) and (self.signature is None or self.signature == sig)
        return self.name == name and (self.signature is None or self.signature == sig)


CREATE_HEAD = re.compile(r"CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s", re.IGNORECASE)
DROP_HEAD = re.compile(r"DROP\s+(?:FUNCTION|ROUTINE)\s+(?:IF\s+EXISTS\s+)?", re.IGNORECASE)
ALTER_HEAD = re.compile(r"ALTER\s+(?:FUNCTION|ROUTINE)\s", re.IGNORECASE)
NESTED_DDL = re.compile(r"\b(?:CREATE\s+(?:OR\s+REPLACE\s+)?|ALTER\s+|DROP\s+)(?:FUNCTION|ROUTINE)\b",
                        re.IGNORECASE)
CALL_FREE = re.compile(r"(ALTER|DROP|GRANT|REVOKE|COMMENT)\b", re.IGNORECASE)
# Statements that run code: function DDL in their text may execute.
DYNAMIC = re.compile(r"(DO|CREATE\s+(?:OR\s+REPLACE\s+)?PROCEDURE)\b", re.IGNORECASE)
STRING = re.compile(r"'(?:[^']|'')*'")


def name_and_signature(code: str, pos: int, required: bool):
    """(name, signature or None, end) for ``name(args)`` at ``pos``; None if unreadable."""
    if not (named := function_name(code, pos)):
        return None
    name, end = named
    paren = SPACE.match(code, end).end()
    if code.startswith("(", paren) and (close := closing_paren(code, paren)) is not None:
        return name, signature(code[paren + 1:close]), close + 1
    return None if required else (name, None, end)


def sql_events(path: str, text: str) -> list[Event]:
    events = []
    for s in sql_statements(text):
        def event(kind, name=None, sig=None, words=frozenset(), s=s):
            events.append(Event(kind, name, sig, path, s.line, s.start, s.end, words))

        def unclassified(code, s=s):
            event("UNCLASSIFIED", words=frozenset(re.findall(r"[a-z_][a-z_0-9]*", code.lower())))

        def routine_event(kind, name, sig):
            # Resolving an unqualified name or a column reference needs the
            # database catalog and search path in effect at this statement.
            if sig is not None and any("%" in arg for arg in sig):
                event("UNCLASSIFIED", name)
            elif "." not in name:
                event("UNCLASSIFIED", name, sig)
            else:
                event(kind, name, sig)

        rest = None
        if head := CREATE_HEAD.match(s.code):
            if parsed := name_and_signature(s.code, head.end(), required=True):
                routine_event("CREATE", parsed[0], parsed[1])
                rest = s.code[parsed[2]:]
            else:
                unclassified(s.code)
        elif head := DROP_HEAD.match(s.code):
            items = []
            for item in split_top(s.code[head.end():].rstrip(" ;\n")):
                item = re.sub(r"\s+(CASCADE|RESTRICT)\s*$", "", item.strip(), flags=re.IGNORECASE)
                parsed = name_and_signature(item, 0, required=False)
                if not parsed or item[parsed[2]:].strip():
                    items = None
                    break
                items.append(parsed)
            if items is None:
                unclassified(s.code)
            for name, sig, _ in items or ():
                routine_event("DROP", name, sig)
        elif head := ALTER_HEAD.match(s.code):
            parsed = name_and_signature(s.code, head.end(), required=False)
            action = s.code[parsed[2]:].lstrip() if parsed else ""
            if not parsed:
                unclassified(s.code)
            elif re.match(r"(RENAME\s+TO|SET\s+SCHEMA)\b", action, re.IGNORECASE):
                routine_event("DROP", parsed[0], parsed[1])
            elif not re.match(r"OWNER\s+TO\b", action, re.IGNORECASE):
                routine_event("ALTER", parsed[0], parsed[1])
        elif DYNAMIC.match(s.code):
            rest = s.code
        # Function DDL inside a body or a DO block is dynamic SQL: it cannot be read statically.
        if rest is not None and NESTED_DDL.search(rest):
            unclassified(rest)
    return events


def migration_events(sources: dict[str, str]) -> list[Event]:
    return [e for path in sorted(sources) for e in sql_events(path, sources[path])]


def migrations_now(repo: Repo) -> dict[str, str]:
    return {p: repo.read(p) for p in repo.files() if p.startswith(MIGRATIONS) and p.endswith(".sql")}


def effective(events: list[Event], name: str, sig: tuple, reviewed: frozenset[str] = frozenset()) -> Event | None:
    """The last statement that defines, alters, drops or may redefine the function."""
    current = None
    for e in events:
        if e.touches(name, sig) and (e.kind != "UNCLASSIFIED" or e.where not in reviewed):
            current = e
    return current


# ── Tracked settlement code ───────────────────────────────────────────────────


@dataclass(frozen=True)
class Tracked:
    symbol: str      # schema.name(types) for SQL, a module-level or function name for Python
    path: str
    line: int | None
    row: int
    step: str

    @property
    def sql(self) -> bool:
        return self.path.endswith(".sql")

    @property
    def name(self) -> str:
        return self.symbol.split("(", 1)[0].strip().lower() if self.sql else self.symbol

    @property
    def signature(self) -> tuple | None:
        if not self.sql or "(" not in self.symbol:
            return None
        return tuple(normalize_type(t) for t in split_top(self.symbol.split("(", 1)[1].rsplit(")", 1)[0]) if t.strip())

    @property
    def key(self) -> str:
        return f"{self.name}({', '.join(self.signature)})" if self.sql and self.signature is not None else self.name

    @property
    def bare(self) -> str:
        return self.name.rsplit(".", 1)[-1]


def tracked_code(text: str, source: str = f"{SETTLEMENT}/SKILL.md") -> list[Tracked]:
    out = []
    for number, row in table_after(text, "### Tracked code") or []:
        parsed = path_like(unquote(row.get("defined in", "")))
        if parsed is None:
            raise SystemExit(f"{source}:{number}: 'Defined in' must be a path, optionally with :line.")
        out.append(Tracked(unquote(row["_first"]), parsed[0], parsed[1], number, row.get("model step", "")))
    return out


def retired_code(text: str) -> set[str]:
    return {unquote(row["_first"]) for _, row in table_after(text, "### Retired tracking") or []
            if row.get("reason", "").strip() and re.search(r"#\d+\b|/(?:issues|pull)/\d+\b", row["reason"])}


def reviewed_sql(text: str) -> dict[str, frozenset[str]]:
    """Statements confirmed to leave a particular tracked function unchanged."""
    reviewed: dict[str, set[str]] = {}
    for _, row in table_after(text, "### Reviewed SQL") or []:
        if row.get("reason", "").strip():
            reviewed.setdefault(unquote(row.get("code", "")), set()).add(unquote(row["_first"]))
    return {code: frozenset(statements) for code, statements in reviewed.items()}


def tracked_keys(rows: list[Tracked]) -> set[str]:
    return {t.key for t in rows}


def python_definition(source: str, name: str) -> bool:
    """Whether the name is defined in this module rather than imported."""
    try:
        tree = ast.parse(source)
    except SyntaxError:
        return False
    return any(not isinstance(node, (ast.Import, ast.ImportFrom))
               for _, node in module_definitions(tree).get(name, []))


def module_definitions(tree: ast.Module) -> dict[str, list[tuple[str, ast.AST]]]:
    """{name: [(fingerprint, node)]} for every name bound at module level."""
    found: dict[str, list] = {}
    for stmt in tree.body:
        if isinstance(stmt, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            found.setdefault(stmt.name, []).append((ast.dump(stmt), stmt))
        elif isinstance(stmt, (ast.Assign, ast.AnnAssign, ast.AugAssign)):
            targets = stmt.targets if isinstance(stmt, ast.Assign) else [stmt.target]
            for target in targets:
                for node in ast.walk(target):
                    if isinstance(node, ast.Name):
                        found.setdefault(node.id, []).append((ast.dump(stmt), stmt))
        elif isinstance(stmt, (ast.Import, ast.ImportFrom)):
            # Only the binding itself, so adding an unrelated name to the same import is no change.
            source = f"from {'.' * stmt.level}{stmt.module or ''} " if isinstance(stmt, ast.ImportFrom) else ""
            for alias in stmt.names:
                bound = (alias.asname or alias.name).split(".", 1)[0]
                found.setdefault(bound, []).append((f"{source}import {alias.name} as {bound}", stmt))
    return found


def closure(source: str | None, name: str) -> dict[str, tuple[str, list[ast.AST]]]:
    """{name: (fingerprint, nodes)} for ``name`` and every module-level definition it reaches.

    Fingerprints are syntax-tree dumps: comments and formatting do not count.
    """
    if source is None:
        return {}
    try:
        tree = ast.parse(source)
    except SyntaxError:
        return {}
    definitions = module_definitions(tree)
    if name not in definitions:
        nested = [n for n in ast.walk(tree) if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)) and n.name == name]
        if not nested:
            return {}
        definitions[name] = [(ast.dump(nested[0]), nested[0])]
    reached, queue = {}, [name]
    while queue:
        current = queue.pop()
        if current in reached or current not in definitions:
            continue
        entries = definitions[current]
        reached[current] = ("\n".join(f for f, _ in entries), [n for _, n in entries])
        for _, node in entries:
            if not isinstance(node, (ast.Import, ast.ImportFrom)):
                queue += [n.id for n in ast.walk(node) if isinstance(n, ast.Name)]
    return reached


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
    errors += check_tracked(repo, repo.merge_base(base_commit))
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
        if not REVISION.fullmatch(row.revision):
            errors.append(f"{where}: revision {row.revision!r} for {row.key} must be a full commit ID "
                          f"(git merge-base {base} HEAD prints one). A branch, tag, HEAD or an expression such "
                          "as HEAD~1 moves, and an abbreviated ID can become ambiguous.")
        elif repo.commit(row.revision) != row.revision:
            errors.append(f"{where}: revision {row.revision} for {row.key} is not a commit in this repository.")
        elif not repo.is_ancestor(row.revision, base_commit):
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


def check_tracked(repo: Repo, merge_base: str) -> list[str]:
    source = f"{SETTLEMENT}/SKILL.md"
    text = repo.read(source)
    tracked = tracked_code(text)
    if not tracked:
        return [f"{source}: no '### Tracked code' table."]
    errors = []
    events = migration_events(migrations_now(repo))
    reviewed = reviewed_sql(text)
    upkeep = f"follow {SETTLEMENT}/UPKEEP.md"
    for t in tracked:
        where = f"{source}:{t.row}"
        if t.path not in repo.files():
            errors.append(f"{where}: {t.symbol} is cited in {t.path}, which does not exist "
                          f"({where_now(repo, t.path)}); {upkeep}.")
            continue
        if not t.sql:
            if not python_definition(repo.read(t.path), t.symbol):
                moved = [p for p in sorted(repo.files()) if p.endswith(".py") and p.startswith("backend/")
                         and python_definition(repo.read(p), t.symbol)]
                hint = f"it is now defined in {', '.join(moved)}" if moved else "no backend module defines it"
                errors.append(f"{where}: {t.path} no longer defines {t.symbol} ({hint}); {upkeep}.")
            continue
        if t.signature is None:
            errors.append(f"{where}: give {t.symbol}'s argument types, as in {t.symbol}(uuid, text), "
                          "so that an overload is not mistaken for it.")
            continue
        found = effective(events, t.name, t.signature, reviewed.get(t.key, frozenset()))
        cited = f"{t.path}:{t.line}"
        if found is None:
            others = sorted({e.signature for e in events if e.kind == "CREATE" and e.name == t.name})
            also = f"; migrations define {t.name} with ({'), ('.join(', '.join(s) for s in others)})" if others else ""
            errors.append(f"{where}: no migration defines {t.key}{also}; {upkeep}.")
        elif found.kind == "DROP":
            errors.append(f"{where}: {found.where} drops or renames {t.key}, which the model describes; {upkeep}.")
        elif found.where == cited:
            continue
        elif found.kind == "UNCLASSIFIED":
            errors.append(f"{where}: {found.where} may redefine {t.key} in a statement this check cannot read "
                          "(dynamic SQL or an unresolved function identity). Review it. If it is the effective "
                          f"definition, cite {found.where}; if it leaves this function unchanged, add it to "
                          f"Reviewed SQL with the reason; {upkeep}.")
        else:
            verb = "replaced" if found.kind == "CREATE" else "altered"
            errors.append(f"{where}: the skill cites {cited} for {t.key}, but its effective definition is "
                          f"{found.where}. A later migration {verb} a modeled function: {upkeep}.")

    # A function tracked at the base may leave the table only with a recorded reason.
    before = repo.show(merge_base, source)
    if before is not None:
        gone = tracked_keys(tracked_code(before)) - tracked_keys(tracked) - retired_code(text)
        for key in sorted(gone):
            errors.append(f"{source}: {key} was tracked at {repo.short(merge_base)} and is no longer. Keep tracking "
                          "it under its new definition, or add it to the Retired tracking table with the reason "
                          "it no longer takes part in settlement and the deciding issue or PR.")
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
        merge_base = repo.merge_base(base)
        yield f"merge base {repo.short(merge_base)} with {base}", merge_base, rows
        return
    by_rev: dict[str, list[Row]] = {}
    for row in rows:
        if REVISION.fullmatch(row.revision) and repo.commit(row.revision) == row.revision:
            by_rev.setdefault(row.revision, []).append(row)
    for commit, group in by_rev.items():
        yield f"revision {repo.short(commit)}", commit, group


def rows_touched(cited_by: dict[str, list[str]], diff: list[Change]) -> dict[str, list[Change]]:
    """The changes each skill file's citations cover."""
    touched = {}
    for row, cited in cited_by.items():
        if hits := [c for c in diff if any(covers(p, path) for p in cited for path in c.paths())]:
            touched[row] = hits
    return touched


def is_source(path: str) -> bool:
    return (path.startswith(SOURCES) and not path.startswith(NOT_SOURCES)
            and "/__tests__/" not in path and ".test." not in path)


def pheme_changes(repo: Repo, base: str | None, report: Report):
    prefix = f"{PHEME}/"
    current_keys = {p[len(prefix):] for p in markdown_files(repo, f"{PHEME}/features")}
    current_keys.discard("features/README.md")
    current_keys.add("SKILL.md")
    for label, rev, rows in revision_groups(repo, PHEME, base):
        diff = changes_since(repo, rev)
        report.add(f"verify-pheme: changes since {label}")
        then_files = {p[len(PHEME) + 1:] for p in repo.files_at(rev)
                      if p.startswith(f"{PHEME}/features/") and p.endswith(".md")} - {"features/README.md"}
        status = {row.key: f"{row.status} at {row.revision[:8]}" for row in rows}
        known = repo.files() | repo.files_at(rev)
        cited_now = {key: citations(repo, prefix + key, known)[0]
                     for key in current_keys if prefix + key in repo.files()}
        # Features with sync records in another group have their own range.
        # Include historical features without a current file to show removals.
        keys = set(status) | (then_files - current_keys)
        if base is not None:
            keys |= current_keys
        keys = sorted(keys, key=lambda k: (k != "SKILL.md", k))
        texts_then = repo.read_at(rev, [f"{PHEME}/{k}" for k in keys])
        cited_then = {key: citations(repo, prefix + key, repo.files_at(rev), texts_then[prefix + key])[0]
                      for key in keys if prefix + key in texts_then}
        # Read coverage from both versions: removing a citation must not hide the change it covered.
        union = {k: sorted(set(cited_now.get(k, [])) | set(cited_then.get(k, []))) for k in keys}
        touched = rows_touched(union, diff)
        covered_new, listed = set(), False
        for key in keys:
            now, then = set(cited_now.get(key, [])), set(cited_then.get(key, []))
            removed = sorted(then - now)
            if key not in cited_now and key not in cited_then:
                continue
            if key not in touched and not removed and key in cited_now:
                continue
            listed = True
            state = status.get(key, "no sync record row") if key in cited_now else "removed since the revision"
            report.add(f"{key} ({state}):", 1)
            for change in touched.get(key, []):
                notes = []
                if change.status == "R" and any(covers(p, change.old) for p in union[key]):
                    notes.append("cited path moved: update the citation")
                    covered_new.add(change.new)
                elif change.status == "D" and change.old in union[key]:
                    notes.append("cited file deleted")
                if not any(covers(p, path) for p in now for path in change.paths()):
                    notes.append("covered only by a citation removed since the revision")
                report.add(change.describe() + "".join(f"  [{n}]" for n in notes), 2)
            if removed:
                report.add(f"No longer cites: {', '.join(removed)}", 2)
            for commit in commits_touching(repo, rev, set(union[key])):
                report.add(f"commit {commit}", 2)
        all_cited = [p for cited in (*cited_now.values(), *cited_then.values()) for p in cited]
        uncovered = [c for c in diff if c.status in "AMR" and is_source(c.new) and c.new in repo.files()
                     and c.new not in covered_new and not any(covers(p, c.new) for p in all_cited)]
        if uncovered:
            listed = True
            report.add("Source files no feature cites (cite each in the feature it implements, "
                       "or note why it is shared):", 1)
            for change in uncovered:
                report.add(change.describe(), 2)
        if not listed:
            report.add("No change to a cited path.", 1)
        report.add()


def segments(source: str, nodes: list[ast.AST]) -> list[str]:
    return [line for node in nodes for line in (ast.get_source_segment(source, node) or "").splitlines()]


def settlement_changes(repo: Repo, base: str | None, show_diff: bool, report: Report):
    skill = f"{SETTLEMENT}/SKILL.md"
    skill_text = repo.read(skill)
    tracked_now = tracked_code(skill_text)
    retired = retired_code(skill_text)
    reviewed = reviewed_sql(skill_text)
    now_files = repo.files()
    for label, rev, rows in revision_groups(repo, SETTLEMENT, base):
        diff = changes_since(repo, rev)
        report.add(f"verify-settlement: changes since {label} "
                   f"({', '.join(f'{r.key} {r.status}' for r in rows)})")
        listed = False
        before = repo.show(rev, skill)
        tracked_then = tracked_code(before) if before is not None else []
        # A function removed from the table since the revision is still checked for this range.
        now_keys = tracked_keys(tracked_now)
        tracked = tracked_now + [t for t in tracked_then if t.key not in now_keys]
        for t in tracked_then:
            if t.key not in now_keys:
                why = "retired" if t.key in retired else "with no Retired tracking entry"
                report.add(f"No longer tracked, {why}: {t.key} (was {t.path}"
                           f"{f':{t.line}' if t.line else ''}, model step {t.step or '?'})", 1)
                listed = True
        sql = [t for t in tracked if t.sql]
        bare_names = {t.bare for t in sql}

        migration_changes = [c for c in diff if c.new.startswith(MIGRATIONS) and c.new.endswith(".sql")
                             and c.new in now_files]
        # Migrations are immutable and run in file-name order, so what a new migration
        # replaces is the effective definition among the migrations before it.
        sql_now = migrations_now(repo) if migration_changes else {}
        events_now = migration_events(sql_now)
        for change in migration_changes:
            if change.status != "A":
                report.add(f"{change.describe()}  [an existing migration changed]", 1)
                listed = True
                continue
            text = repo.read(change.new)
            notes, diffs = [], []
            earlier = [e for e in events_now if e.path < change.new]
            for e in sql_events(change.new, text):
                signature_of = f"{e.name}({', '.join(e.signature or ())})"
                if e.kind == "CREATE" and e.name in {t.name for t in sql} and signature_of not in tracked_keys(sql):
                    # Another overload of a tracked name: not the tracked function, but calls may now resolve to it.
                    verb = "replaces an untracked overload" if effective(earlier, e.name, e.signature) else "adds an overload"
                    notes.append(f"{verb} {signature_of} beside tracked "
                                 f"{', '.join(t.key for t in sql if t.name == e.name)} at line {e.line}")
                    continue
                for t in (t for t in sql if e.touches(t.name, t.signature)):
                    reviewed_statements = reviewed.get(t.key, frozenset())
                    if e.kind == "UNCLASSIFIED" and e.where in reviewed_statements:
                        notes.append(f"reviewed SQL at line {e.line} leaves {t.key} unchanged")
                        continue
                    old = effective(earlier, t.name, t.signature, reviewed_statements)
                    verb = {"CREATE": "replaces" if old else "defines", "ALTER": "alters",
                            "DROP": "drops or renames", "UNCLASSIFIED": "may redefine (cannot be read; review it)"}[e.kind]
                    notes.append(f"{verb} {t.key} at line {e.line} (effective definition was "
                                 f"{old.where if old else 'nothing'})")
                    if show_diff and e.kind in ("CREATE", "ALTER") and old is not None:
                        diffs += difflib.unified_diff(sql_now[old.path][old.start:old.end].splitlines(),
                                                      text[e.start:e.end].splitlines(), old.where, e.where,
                                                      lineterm="")
            # Calls from function bodies and other statements, not declarations or comments.
            statements = sql_statements(text)
            for s in statements:
                if CALL_FREE.match(s.code):
                    continue
                head = CREATE_HEAD.match(s.code)
                own = head and name_and_signature(s.code, head.end(), required=True)
                # A name only in a plain string literal outside a function body is not a call.
                body = s.code[own[2]:] if own else STRING.sub("''", s.code)
                for name in sorted(bare_names):
                    if re.search(rf"\b{name}\b", body) and f"calls {name}" not in notes:
                        notes.append(f"calls {name}")
            code = "\n".join(s.code for s in statements)
            for table in SETTLEMENT_TABLES:
                if re.search(rf"^\s*(CREATE\s+(OR\s+REPLACE\s+)?TRIGGER\b[^;]*\bON\s+(public\.)?\"?{table}\b|"
                             rf"ALTER\s+TABLE\s+(ONLY\s+)?(public\.)?\"?{table}\b)", code,
                             re.IGNORECASE | re.MULTILINE | re.DOTALL):
                    notes.append(f"changes table {table} or its triggers")
            summary = "; ".join(notes) or "no tracked function, trigger or settlement table"
            report.add(f"{change.describe()}  [{summary}]", 1)
            for line in diffs:
                report.add(line, 2)
            listed = True

        python = [t for t in tracked if not t.sql]
        python_paths = sorted({t.path for t in python})
        sources_then = repo.read_at(rev, python_paths)
        for path in python_paths:
            old_source = sources_then.get(path)
            new_source = repo.read(path) if path in now_files else None
            for t in (t for t in python if t.path == path):
                then, now = closure(old_source, t.symbol), closure(new_source, t.symbol)
                if not now:
                    report.add(f"{path}: {t.symbol} is gone from this file", 1)
                elif not then:
                    report.add(f"{path}: {t.symbol} is new since the revision", 1)
                else:
                    changed = sorted(k for k in then.keys() & now.keys() if then[k][0] != now[k][0])
                    dropped, added = sorted(then.keys() - now.keys()), sorted(now.keys() - then.keys())
                    if not (changed or dropped or added):
                        continue
                    parts = [f"{t.symbol} changed"] if t.symbol in changed else []
                    if others := [k for k in changed if k != t.symbol]:
                        parts.append(f"{'it also' if parts else t.symbol} depends on changed {', '.join(others)}")
                    if dropped:
                        parts.append(f"no longer reaches {', '.join(dropped)}")
                    if added:
                        parts.append(f"now reaches {', '.join(added)}")
                    report.add(f"{path}: {'; '.join(parts)}", 1)
                    changed += added
                    if show_diff:
                        for k in changed:
                            report.add(f"{k}:", 2)
                            for d in difflib.unified_diff(segments(old_source, then.get(k, ("", []))[1]),
                                                          segments(new_source, now.get(k, ("", []))[1]),
                                                          f"{rev[:8]}:{path}", path, lineterm=""):
                                report.add(d, 3)
                listed = True
        tracked_names = {(t.path, t.symbol) for t in python}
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
    parser.add_argument("--base", help="base branch, such as origin/main. check: revisions must be on it and "
                                       "tracked functions may not leave the table since the merge base with it "
                                       "(default HEAD). changes: report since the merge base with it instead of "
                                       "since each sync record's revision.")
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

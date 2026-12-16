"""The generated error table in docs/OBSERVABILITY.md, and the source scan behind it.

Messages come from _user_messages.py and statuses from the backend's ``AppError``
calls. From backend/, rewrite the table with ``python tests/_error_table.py``;
test_error_table.py fails while the committed table differs.
"""

import ast
import re
from pathlib import Path

from _user_messages import GENERIC_CODES, USER_FACING_MESSAGES

BACKEND = Path(__file__).resolve().parents[1]
GUIDE = BACKEND.parent / "docs" / "OBSERVABILITY.md"
COMMAND = "python tests/_error_table.py"
BEGIN = f"<!-- BEGIN GENERATED error table: run `{COMMAND}` from backend/ -->"
END = "<!-- END GENERATED error table -->"
# A table row for an error code; none may sit outside the generated section.
ROW = re.compile(r"^\|\s*`[A-Z_]+`\s*\|", re.MULTILINE)


def app_error_calls():
    """Every ``AppError(status, ErrorCode.X, ...)`` call in the backend source."""
    for path in [*BACKEND.glob("*.py"), *BACKEND.glob("routers/*.py"), *BACKEND.glob("services/*.py")]:
        for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
            if isinstance(node, ast.Call) and getattr(node.func, "id", None) == "AppError" and len(node.args) >= 2:
                yield node


def status_of(node):
    """The literal status, or the number in ``status.HTTP_409_CONFLICT``."""
    arg = node.args[0]
    return arg.value if isinstance(arg, ast.Constant) else int(arg.attr.split("_")[1])


def render_table():
    """One row per domain code with a fixed message, ordered by code."""
    statuses = {}
    for node in app_error_calls():
        statuses.setdefault(node.args[1].attr, set()).add(status_of(node))
    rows = ["| Code | Status | Message |", "| --- | --- | --- |"]
    for code in sorted(USER_FACING_MESSAGES.keys() - GENERIC_CODES):
        found = statuses.get(code, set())
        if len(found) != 1:
            raise ValueError(f"{code} needs exactly one HTTP status in the source, found {sorted(found)}")
        message = re.sub(r"([\\`*_\[\]<>|])", r"\\\1", USER_FACING_MESSAGES[code])
        rows.append(f"| `{code}` | {found.pop()} | {message} |")
    return "\n".join(rows)


def _split(text):
    """The guide before the generated section, the section's body, and the rest."""
    if text.count(BEGIN) != 1 or text.count(END) != 1 or text.index(BEGIN) > text.index(END):
        raise ValueError(f"expected one '{BEGIN}' line followed by one '{END}' line")
    before, rest = text.split(BEGIN)
    body, after = rest.split(END)
    return before, body, after


def table_problem(text):
    """Why the guide's table is out of date, or None. ``text`` uses LF newlines."""
    before, body, after = _split(text)
    if ROW.search(before) or ROW.search(after):
        return "an error code row sits outside the generated section; remove it by hand"
    if body != f"\n{render_table()}\n":
        return "the error table is stale"
    return None


def write_table(path=GUIDE):
    """Rewrite only the generated section, keeping the file's line endings."""
    raw = path.read_bytes().decode("utf-8")
    newline = "\r\n" if "\r\n" in raw else "\n"
    before, _, after = _split(raw.replace("\r\n", "\n"))
    updated = f"{before}{BEGIN}\n{render_table()}\n{END}{after}".replace("\n", newline)
    if updated != raw:
        path.write_bytes(updated.encode("utf-8"))


if __name__ == "__main__":
    write_table()

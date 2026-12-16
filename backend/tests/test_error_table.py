"""docs/OBSERVABILITY.md publishes the error table the backend actually returns."""

import pytest
from _error_table import (
    BEGIN,
    COMMAND,
    END,
    GUIDE,
    render_table,
    table_problem,
    write_table,
)


def _guide():
    return GUIDE.read_text(encoding="utf-8")


def test_published_error_table_is_current():
    problem = table_problem(_guide())
    assert problem is None, f"docs/OBSERVABILITY.md: {problem}. From backend/, run: {COMMAND}"


def _row(code):
    return next(line for line in render_table().splitlines() if line.startswith(f"| `{code}` |"))


def _drifted(change):
    row = _row("MARKET_NOT_FOUND")
    stale = "| `RETIRED_CODE` | 400 | Gone. |"
    return {
        "message": lambda text: text.replace(row, row.replace("Market not found.", "Gone.")),
        "status": lambda text: text.replace(row, row.replace("404", "400")),
        "missing": lambda text: text.replace(f"{row}\n", ""),
        "duplicate": lambda text: text.replace(row, f"{row}\n{row}"),
        "stale": lambda text: text.replace(row, f"{row}\n{stale}"),
        "outside": lambda text: text.replace(END, f"{END}\n{stale}"),
    }[change](_guide())


@pytest.mark.parametrize("change", ["message", "status", "missing", "duplicate", "stale", "outside"])
def test_a_drifted_table_is_reported(change):
    assert table_problem(_drifted(change))


@pytest.mark.parametrize("marker", [BEGIN, END])
def test_a_missing_or_repeated_marker_is_refused(marker):
    for text in (_guide().replace(marker, ""), _guide() + marker):
        with pytest.raises(ValueError, match="expected one"):
            table_problem(text)


@pytest.mark.parametrize("newline", ["\n", "\r\n"])
def test_writing_replaces_only_the_table_and_is_idempotent(tmp_path, newline):
    guide = tmp_path / "guide.md"
    prose = f"Before.\n\n{BEGIN}\n| stale |\n{END}\n\nAfter.\n"
    guide.write_bytes(prose.replace("\n", newline).encode())

    write_table(guide)
    written = guide.read_bytes()
    write_table(guide)

    assert guide.read_bytes() == written
    expected = prose.replace("| stale |", render_table()).replace("\n", newline)
    assert written == expected.encode()

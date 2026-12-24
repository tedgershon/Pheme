"""Equality of the market limits shared by the frontend forms and the API.

The create and review forms read these limits from
frontend/src/features/market-proposals/constants.ts, and the API enforces them in
schemas/market.py. The frontend file is read as text, so this runs in the backend
CI job without a frontend build or network.
"""

from __future__ import annotations

import re
import sys
from datetime import timedelta
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from schemas import market

FRONTEND_PATH = "frontend/src/features/market-proposals/constants.ts"
FRONTEND_CONSTANTS = Path(__file__).resolve().parents[2] / FRONTEND_PATH

# Matches a top-level numeric export such as `export const MAX_X = 120;`.
_NUMERIC_EXPORT = re.compile(r"^export const ([A-Z_]+) = (\d+(?:\.\d+)?);", re.MULTILINE)

# Each name must equal the Python integer of the same name.
INTEGER_LIMITS = [
    "MAX_MARKET_TITLE_LENGTH",
    "MAX_MARKET_DESCRIPTION_LENGTH",
    "MAX_MARKET_RESOLUTION_LENGTH",
    "MAX_MARKET_OFFICIAL_SOURCE_LENGTH",
    "MAX_MARKET_CRITERIA_LENGTH",
    "MAX_MARKET_LINK_LENGTH",
    "MAX_MARKET_REVIEW_NOTES_LENGTH",
    "MAX_CLOSE_AT_YEARS",
]


def _frontend_exports() -> dict[str, str]:
    assert FRONTEND_CONSTANTS.is_file(), f"missing {FRONTEND_CONSTANTS}"
    text = FRONTEND_CONSTANTS.read_text(encoding="utf-8")
    return dict(_NUMERIC_EXPORT.findall(text))


@pytest.mark.parametrize("name", INTEGER_LIMITS)
def test_integer_limit_matches_frontend(name: str) -> None:
    frontend = _frontend_exports()
    assert name in frontend, (
        f"{name} is not a numeric export of {FRONTEND_PATH}"
    )
    assert hasattr(market, name), (
        f"{name} is not defined in backend/schemas/market.py"
    )
    frontend_value = int(frontend[name])
    backend_value = getattr(market, name)
    assert frontend_value == backend_value, (
        f"{name}: frontend constants.ts is {frontend_value}, "
        f"backend schemas/market.py is {backend_value}"
    )


def test_min_close_at_matches_frontend_hours() -> None:
    frontend = _frontend_exports()
    name = "MIN_CLOSE_AT_HOURS"
    assert name in frontend, (
        f"{name} is not a numeric export of {FRONTEND_PATH}"
    )
    assert hasattr(market, "MIN_CLOSE_AT_DELTA"), (
        "MIN_CLOSE_AT_DELTA is not defined in backend/schemas/market.py"
    )
    # Compare the whole duration so a fractional hour value is not rounded away.
    frontend_delta = timedelta(hours=float(frontend[name]))
    assert frontend_delta == market.MIN_CLOSE_AT_DELTA, (
        f"{name}: frontend constants.ts is {frontend[name]} hours "
        f"({frontend_delta}), backend MIN_CLOSE_AT_DELTA is {market.MIN_CLOSE_AT_DELTA}"
    )

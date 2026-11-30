from __future__ import annotations

import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from pydantic import ValidationError

# Make backend modules importable when tests run from repository root.
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from schemas.market import CreateMarketRequest, ReviewMarketRequest, add_calendar_years


def _future_iso() -> datetime:
    return datetime.now(tz=UTC) + timedelta(days=3)


def _valid_create_payload() -> dict:
    return {
        "title": "Will CMU announce a new AI initiative by June 2026?",
        "description": "This market resolves based on official CMU announcements.",
        "close_at": _future_iso(),
        "resolution_criteria": "Resolved YES if an official CMU announcement confirms the initiative.",
        "category": "Academics",
        "official_source": "https://www.cmu.edu/news",
        "yes_criteria": "An official announcement explicitly confirms the initiative.",
        "no_criteria": "No official announcement by the close date.",
        "ambiguity_criteria": "If announcement language is unclear, admins review context and intent.",
        "link": "https://www.cmu.edu/news",
        "market_type": "binary",
    }


def test_create_market_rejects_oversized_title():
    payload = _valid_create_payload()
    payload["title"] = "T" * 121

    with pytest.raises(ValidationError):
        CreateMarketRequest(**payload)


def test_create_market_rejects_oversized_description():
    payload = _valid_create_payload()
    payload["description"] = "D" * 801

    with pytest.raises(ValidationError):
        CreateMarketRequest(**payload)


def test_create_market_rejects_oversized_multichoice_option():
    payload = _valid_create_payload()
    payload["market_type"] = "multichoice"
    payload["multichoice_type"] = "exclusive"
    payload["options"] = ["A", "B" * 81]

    with pytest.raises(ValidationError):
        CreateMarketRequest(**payload)


def test_review_market_rejects_invalid_link_and_long_notes():
    with pytest.raises(ValidationError):
        ReviewMarketRequest(action="approve", link="javascript:alert(1)")

    with pytest.raises(ValidationError):
        ReviewMarketRequest(action="deny", notes="N" * 1001)


@pytest.mark.parametrize(
    ("raw", "stored"),
    [
        ("cmu.edu/news", "https://cmu.edu/news"),
        ("  www.cmu.edu/news?a=b:c  ", "https://www.cmu.edu/news?a=b:c"),
        ("localhost:3000/markets", "https://localhost:3000/markets"),
        ("http://cmu.edu", "http://cmu.edu"),
        ("https://cmu.edu", "https://cmu.edu"),
        ("   ", None),
    ],
)
def test_market_link_adds_https_only_when_scheme_missing(raw, stored):
    payload = _valid_create_payload()
    payload["link"] = raw

    assert CreateMarketRequest(**payload).link == stored
    assert ReviewMarketRequest(action="approve", link=raw).link == stored


@pytest.mark.parametrize("raw", ["ftp://cmu.edu", "javascript:alert(1)", "mailto:a@cmu.edu"])
def test_market_link_rejects_other_schemes(raw):
    payload = _valid_create_payload()
    payload["link"] = raw

    with pytest.raises(ValidationError):
        CreateMarketRequest(**payload)
    with pytest.raises(ValidationError):
        ReviewMarketRequest(action="approve", link=raw)


def test_market_link_limit_counts_added_scheme():
    payload = _valid_create_payload()
    payload["link"] = "example.com/" + "a" * 480  # 492 chars, 500 with https://
    assert len(CreateMarketRequest(**payload).link) == 500

    payload["link"] = "example.com/" + "a" * 481
    with pytest.raises(ValidationError):
        CreateMarketRequest(**payload)


def test_create_market_rejects_oversized_resolution_criteria():
    payload = _valid_create_payload()
    payload["resolution_criteria"] = "R" * 801

    with pytest.raises(ValidationError):
        CreateMarketRequest(**payload)


def test_create_market_rejects_oversized_official_source():
    payload = _valid_create_payload()
    payload["official_source"] = "S" * 201

    with pytest.raises(ValidationError):
        CreateMarketRequest(**payload)


def test_create_market_rejects_oversized_optional_criteria():
    for field in ("yes_criteria", "no_criteria", "ambiguity_criteria"):
        payload = _valid_create_payload()
        payload[field] = "C" * 401

        with pytest.raises(ValidationError):
            CreateMarketRequest(**payload)


def test_create_market_rejects_oversized_link():
    payload = _valid_create_payload()
    payload["link"] = "https://example.com/" + "a" * 481

    with pytest.raises(ValidationError):
        CreateMarketRequest(**payload)


def test_create_market_accepts_limits_at_boundary():
    payload = _valid_create_payload()
    payload["title"] = "T" * 120
    payload["description"] = "D" * 800
    payload["resolution_criteria"] = "R" * 800
    payload["official_source"] = "S" * 200
    payload["yes_criteria"] = "C" * 400
    payload["link"] = "https://example.com/" + "a" * 480

    CreateMarketRequest(**payload)


def test_create_market_rejects_close_at_too_soon():
    payload = _valid_create_payload()
    payload["close_at"] = datetime.now(tz=UTC) + timedelta(minutes=30)

    with pytest.raises(ValidationError):
        CreateMarketRequest(**payload)


def test_create_market_rejects_close_at_too_far():
    payload = _valid_create_payload()
    payload["close_at"] = datetime.now(tz=UTC) + timedelta(days=800)

    with pytest.raises(ValidationError, match="no more than 2 years"):
        CreateMarketRequest(**payload)


def test_create_market_accepts_close_at_at_lower_bound():
    payload = _valid_create_payload()
    payload["close_at"] = datetime.now(tz=UTC) + timedelta(hours=2)

    CreateMarketRequest(**payload)


def test_create_market_accepts_close_at_beyond_180_days():
    payload = _valid_create_payload()
    payload["close_at"] = datetime.now(tz=UTC) + timedelta(days=365)

    CreateMarketRequest(**payload)


def _freeze_now(monkeypatch, fixed_now):
    class FixedDatetime(datetime):
        @classmethod
        def now(cls, tz=None):
            return fixed_now if tz is None else fixed_now.astimezone(tz)

    monkeypatch.setattr("schemas.market.datetime", FixedDatetime)


# (now, exact two-year limit). The last two cases cover February 29: a request on
# Feb 29 has no anniversary two years later in a non-leap year, so the limit is
# Feb 28; a request on Mar 1 spans the leap day without changing the rule.
_TWO_YEAR_LIMITS = [
    (datetime(2026, 1, 1, tzinfo=UTC), datetime(2028, 1, 1, tzinfo=UTC)),
    (datetime(2027, 3, 1, 9, 30, tzinfo=UTC), datetime(2029, 3, 1, 9, 30, tzinfo=UTC)),
    (datetime(2028, 2, 29, 12, tzinfo=UTC), datetime(2030, 2, 28, 12, tzinfo=UTC)),
    (datetime(2026, 2, 28, 12, tzinfo=UTC), datetime(2028, 2, 28, 12, tzinfo=UTC)),
]


@pytest.mark.parametrize(("fixed_now", "limit"), _TWO_YEAR_LIMITS)
def test_add_calendar_years_anniversary(fixed_now, limit):
    assert add_calendar_years(fixed_now, 2) == limit


@pytest.mark.parametrize(("fixed_now", "limit"), _TWO_YEAR_LIMITS)
def test_create_market_close_at_window_boundaries(monkeypatch, fixed_now, limit):
    _freeze_now(monkeypatch, fixed_now)

    for close_at in (fixed_now + timedelta(hours=1), limit):
        payload = _valid_create_payload()
        payload["close_at"] = close_at
        CreateMarketRequest(**payload)

    for close_at in (
        fixed_now + timedelta(hours=1) - timedelta(seconds=1),
        limit + timedelta(seconds=1),
    ):
        payload = _valid_create_payload()
        payload["close_at"] = close_at
        with pytest.raises(ValidationError):
            CreateMarketRequest(**payload)


@pytest.mark.parametrize(("fixed_now", "limit"), _TWO_YEAR_LIMITS)
def test_review_market_close_at_window_boundaries(monkeypatch, fixed_now, limit):
    _freeze_now(monkeypatch, fixed_now)

    ReviewMarketRequest(action="approve", close_at=fixed_now + timedelta(days=200))
    ReviewMarketRequest(action="approve", close_at=limit)
    with pytest.raises(ValidationError, match="no more than 2 years"):
        ReviewMarketRequest(
            action="approve", close_at=limit + timedelta(seconds=1)
        )
    with pytest.raises(ValidationError, match="at least 1 hour"):
        ReviewMarketRequest(
            action="approve", close_at=fixed_now + timedelta(minutes=59)
        )


def test_review_market_rejects_close_at_too_far():
    with pytest.raises(ValidationError):
        ReviewMarketRequest(
            action="approve", close_at=datetime.now(tz=UTC) + timedelta(days=800)
        )


def test_review_market_rejects_close_at_too_soon():
    with pytest.raises(ValidationError):
        ReviewMarketRequest(
            action="approve", close_at=datetime.now(tz=UTC) + timedelta(minutes=30)
        )


def test_review_market_accepts_close_at_in_window_or_omitted():
    ReviewMarketRequest(action="approve", close_at=datetime.now(tz=UTC) + timedelta(days=3))
    ReviewMarketRequest(action="approve")

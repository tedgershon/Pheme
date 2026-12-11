"""Transaction History filters (#169): category, Eastern dates and paging."""

import math
from datetime import datetime, timedelta

import pytest
from conftest import ROLE_IDS

CLAIM, BET, PAYOUT, REFUND, VOTE, GRANT = (
    "daily_claim", "bet_placement", "payout", "refund", "resolution_vote_reward", "initial_grant",
)


@pytest.fixture
def seed_transactions(fixture_database):
    """Adds (type, created_at) rows for a role and returns their IDs."""
    rows = fixture_database.rows["transactions"]
    created = []

    def seed(*entries, role="user", **fields):
        batch = [
            fixture_database.table("transactions").insert({
                "user_id": ROLE_IDS[role], "transaction_type": kind,
                "amount": 1, "created_at": created_at, **fields,
            }).execute().data[0]
            for kind, created_at in entries
        ]
        created.extend(batch)
        return [row["id"] for row in batch]

    yield seed
    for row in created:
        rows.remove(row)


def day(number):
    return f"2026-03-{number:02}T12:00:00+00:00"


def fetch(as_role, **params):
    response = as_role("user").get("/api/transactions", params=params)
    assert response.status_code == 200, response.text
    return [row["id"] for row in response.json()]


def test_each_category_returns_only_its_ledger_types(as_role, seed_transactions):
    kinds = (CLAIM, BET, PAYOUT, REFUND, VOTE, GRANT, "a_later_type")
    ids = dict(zip(kinds, seed_transactions(*((kind, day(i + 1)) for i, kind in enumerate(kinds))), strict=True))
    seed_transactions((CLAIM, day(20)), (BET, day(20)), (GRANT, day(20)), role="admin")
    expected = {
        "claims": [CLAIM],
        # Classified by type although no row here names a market.
        "markets": [REFUND, PAYOUT, BET],
        "resolutions": [VOTE],
    }
    for category, types in expected.items():
        assert fetch(as_role, category=category) == [ids[kind] for kind in types]
    # The grant and any type added later appear only without a category.
    assert fetch(as_role) == [ids[kind] for kind in reversed(kinds)]


@pytest.mark.parametrize(
    ("first_day", "start", "last_day", "end"),
    [
        # Standard time (UTC-5).
        ("2026-01-10", "2026-01-10T05:00:00", "2026-01-12", "2026-01-13T05:00:00"),
        # Clocks go forward on March 8 and back on November 1.
        ("2026-03-08", "2026-03-08T05:00:00", "2026-03-08", "2026-03-09T04:00:00"),
        ("2026-11-01", "2026-11-01T04:00:00", "2026-11-01", "2026-11-02T05:00:00"),
    ],
)
def test_dates_include_both_eastern_days(as_role, seed_transactions, first_day, start, last_day, end):
    def second_before(moment):
        return (datetime.fromisoformat(f"{moment}+00:00") - timedelta(seconds=1)).isoformat()

    before, first, last, after = seed_transactions(
        (CLAIM, second_before(start)), (CLAIM, f"{start}+00:00"),
        (CLAIM, second_before(end)), (CLAIM, f"{end}+00:00"),
    )
    assert fetch(as_role, start_date=first_day, end_date=last_day) == [last, first]
    assert fetch(as_role, start_date=first_day) == [after, last, first]
    assert fetch(as_role, end_date=last_day) == [last, first, before]


def test_filters_combine_before_paging(as_role, seed_transactions):
    old_bets = seed_transactions((BET, day(2)), (BET, day(3)), (BET, day(4)))
    seed_transactions((BET, day(1)), (GRANT, day(3)), *((CLAIM, day(10)) for _ in range(60)))
    assert not set(old_bets) & set(fetch(as_role))
    filters = {"category": "markets", "start_date": "2026-03-02", "end_date": "2026-03-04"}
    assert fetch(as_role, **filters) == old_bets[::-1]
    assert fetch(as_role, **filters, limit=1, offset=1) == [old_bets[1]]
    assert fetch(as_role, category="markets", start_date="2026-03-11") == []


@pytest.mark.parametrize(("status", "params"), [
    (400, {"start_date": "2026-03-02", "end_date": "2026-03-01"}),
    (422, {"start_date": "yesterday"}),
    (422, {"category": "bets"}),
    (422, {"category": "other"}),
])
def test_invalid_filters_are_rejected(as_role, status, params):
    response = as_role("user").get("/api/transactions", params=params)
    assert response.status_code == status
    assert response.json()["detail"]["code"] == "VALIDATION_FAILED"


def test_the_first_and_last_representable_dates_are_accepted(as_role, seed_transactions):
    ids = seed_transactions((CLAIM, day(1)))
    assert fetch(as_role, start_date="0001-01-01", end_date="9999-12-31") == ids


def test_transactions_carry_the_market_title(as_role, seed_market, seed_transactions, fixture_database):
    market = seed_market(creator_role="admin", title="Will the Fence be painted?")
    seed_transactions((BET, day(2)), market_id=market["id"])
    # The HTTP fixture does not perform PostgREST joins.
    fixture_database.rows["transactions"][-1]["markets"] = {"title": market["title"]}
    seed_transactions((CLAIM, day(1)))
    response = as_role("user").get("/api/transactions")
    assert [row["market_title"] for row in response.json()] == [market["title"], None]


@pytest.mark.parametrize("count", [61, 60])
def test_pages_reach_every_entry_once_through_tied_times(as_role, seed_transactions, count):
    """Portfolio asks for 16 rows per page of 15 to learn whether another follows (#184)."""
    # Three rows share each instant, so ties span page boundaries.
    ids = seed_transactions(*((CLAIM, day(1 + i // 3)) for i in range(count)))
    seen, page = [], 0
    while True:
        rows = fetch(as_role, limit=16, offset=page * 15)
        seen.extend(rows[:15])
        page += 1
        if len(rows) <= 15:
            break
    assert page == math.ceil(count / 15)
    # Each entry once: newest first, and by ID, also descending, within an instant.
    assert seen == [
        row_id for _, row_id in sorted(((i // 3, row_id) for i, row_id in enumerate(ids)), reverse=True)
    ]

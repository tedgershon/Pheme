"""HTTP contract for readable market paths (#138).

Slug generation, uniqueness and row visibility run against PostgreSQL in
supabase/tests/market_slugs.sql. These fixtures have no RLS, so they check the
API's own lookup and visibility rules.
"""

import pytest
from conftest import ROLE_IDS

from services.market_slugs import is_market_id

NOT_FOUND = {"detail": {"code": "MARKET_NOT_FOUND", "message": "Market not found."}}


@pytest.mark.parametrize(
    ("reference", "expected"),
    [
        ("3f2504e0-4f89-11d3-9a0c-0305e82c3301", True),
        ("3F2504E0-4F89-11D3-9A0C-0305E82C3301", True),
        ("3f2504e04f8911d39a0c0305e82c3301", False),
        ("{3f2504e0-4f89-11d3-9a0c-0305e82c3301}", False),
        ("3f2504e0-4f89-11d3-9a0c-0305e82c3301-2", False),
        ("will-cmu-win-homecoming", False),
        ("market", False),
        ("", False),
    ],
)
def test_only_canonical_uuids_are_market_ids(reference, expected):
    assert is_market_id(reference) is expected


@pytest.mark.parametrize("by", ["id", "slug"])
@pytest.mark.parametrize("status", ["pending_review", "denied", "open"])
@pytest.mark.parametrize("role", ["anon", "user", "admin", "super_admin"])
def test_detail_by_id_or_slug_has_the_same_visibility(as_role, seed_market, by, status, role):
    # "user" created the market; admins read every market; anon reads public ones.
    market = seed_market(status=status, creator_role="user", slug=f"slug-visibility-{status}")
    response = as_role(role).get(f"/api/markets/{market[by]}")
    if status == "open" or role != "anon":
        assert response.status_code == 200, response.text
        assert (response.json()["id"], response.json()["slug"]) == (market["id"], market["slug"])
    else:
        assert response.status_code == 404
        assert response.json() == NOT_FOUND


@pytest.mark.parametrize("status", ["pending_review", "denied"])
@pytest.mark.parametrize("by", ["id", "slug"])
def test_private_market_is_hidden_from_other_users_by_either_reference(as_role, seed_market, status, by):
    market = seed_market(status=status, creator_role="admin", slug=f"slug-private-{status}")
    response = as_role("user").get(f"/api/markets/{market[by]}")
    assert response.status_code == 404
    assert response.json() == NOT_FOUND


@pytest.mark.parametrize(
    "reference",
    ["no-such-market", "00000000-0000-0000-0000-00000000dead", "sports", "create"],
)
def test_unknown_references_are_not_found(as_role, seed_market, reference):
    seed_market(slug="some-other-market")
    response = as_role("anon").get(f"/api/markets/{reference}")
    assert response.status_code == 404
    assert response.json() == NOT_FOUND


def test_slug_that_names_another_markets_id_is_not_used_as_that_id(as_role, seed_market):
    """A UUID-shaped reference is always an ID, so it never resolves to a slug."""
    target = seed_market(slug="target-market")
    response = as_role("anon").get(f"/api/markets/{target['id']}")
    assert response.json()["slug"] == "target-market"
    response = as_role("anon").get("/api/markets/target-market")
    assert response.json()["id"] == target["id"]


def test_notifications_carry_the_market_slug(as_role, fixture_database, seed_market):
    market = seed_market(slug="will-the-fence-be-painted")
    rows = fixture_database.rows["notifications"]
    base = {"user_id": ROLE_IDS["user"], "body": "b", "is_read": False}
    added = [
        fixture_database.table("notifications").insert(fields).execute().data[0]
        for fields in (
            {**base, "type": "market_closed", "title": "Closed", "metadata": {"market_id": market["id"]}},
            {**base, "type": "badge_earned", "title": "Badge", "metadata": {"badge_id": "x"}},
            {**base, "type": "system", "title": "No metadata"},
            {**base, "type": "market_closed", "title": "Gone",
             "metadata": {"market_id": "00000000-0000-0000-0000-00000000dead"}},
        )
    ]
    try:
        response = as_role("user").get("/api/notifications")
        assert response.status_code == 200
        slugs = {n["title"]: n["market_slug"] for n in response.json()}
        assert slugs == {"Closed": "will-the-fence-be-painted", "Badge": None, "No metadata": None, "Gone": None}
    finally:
        for row in added:
            rows.remove(row)


def test_portfolio_bets_carry_the_market_summary(as_role, seed_market, seed_bet):
    market = seed_market(creator_role="admin", slug="will-buggy-raxes-run")
    bet = seed_bet(market, "user", "YES")
    # The HTTP fixture does not perform PostgREST joins.
    fields = (
        "id", "slug", "title", "status", "created_at", "close_at", "categories",
        "market_type", "yes_pool_total", "no_pool_total",
    )
    bet["markets"] = {**{key: market[key] for key in fields}, "options": []}
    response = as_role("user").get("/api/portfolio")
    assert response.status_code == 200
    mine = next(row for row in response.json() if row["id"] == bet["id"])
    assert (mine["market_id"], mine["market_slug"]) == (market["id"], "will-buggy-raxes-run")
    assert (mine["market_title"], mine["market_status"]) == (market["title"], market["status"])
    assert (mine["market"]["id"], mine["market"]["categories"]) == (market["id"], market["categories"])
    assert (mine["market"]["yes_pool_total"], mine["market"]["options"]) == (market["yes_pool_total"], [])


def test_portfolio_includes_older_positions_beyond_one_database_page(
    as_role, monkeypatch, seed_market, seed_bet,
):
    monkeypatch.setattr("routers.portfolio.PORTFOLIO_PAGE_SIZE", 2)
    market = seed_market(creator_role="admin")
    mine = {seed_bet(market, "user", "YES")["id"] for _ in range(4)}
    other = seed_bet(market, "super_admin", "NO")
    response = as_role("user").get("/api/portfolio")
    assert response.status_code == 200
    ids = [row["id"] for row in response.json()]
    assert mine.issubset(ids)
    assert len(ids) == len(set(ids))
    assert other["id"] not in ids

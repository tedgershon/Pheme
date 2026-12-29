"""GET /api/markets/trending: recent ranking, open fallback and public fallback."""
from datetime import UTC, datetime, timedelta

import pytest

ROLES = ["anon", "user", "admin", "super_admin"]


def days_ago(days):
    return (datetime.now(tz=UTC) - timedelta(days=days)).isoformat()


@pytest.fixture
def markets_table(fixture_database, seed_market):
    """Start from an empty markets table; seed_market removes its rows afterwards."""
    rows = fixture_database.rows["markets"]
    leftover = list(rows)
    rows.clear()
    yield
    rows.extend(leftover)


@pytest.fixture
def option_pools(fixture_database):
    options = fixture_database.rows["market_options"]
    added = []

    def add(market, *pools):
        for index, pool in enumerate(pools):
            row = {"id": f"{market['id']}-{index}", "market_id": market["id"], "label": f"Option {index}",
                   "pool_total": pool, "sort_order": index, "created_at": "2026-01-01T00:00:00+00:00"}
            options.append(row)
            added.append(row)

    yield add
    for row in added:
        options.remove(row)


@pytest.fixture
def close_expired(fixture_database):
    """Emulate the close_expired_market RPC that normalization calls."""
    def close(database, params):
        for row in database.rows["markets"]:
            if row["id"] == params["p_market_id"] and row["status"] == "open":
                row["status"] = "closed"

    handlers = fixture_database.rpc_handlers
    handlers["close_expired_market"] = close
    handlers["create_market_notification"] = lambda _database, _params: None
    yield
    handlers.pop("close_expired_market")
    handlers.pop("create_market_notification")


def trending(client, limit=4):
    response = client.get(f"/api/markets/trending?limit={limit}")
    assert response.status_code == 200
    return response.json()


def ids(markets):
    return [market["id"] for market in markets]


@pytest.mark.usefixtures("markets_table")
def test_active_markets_lead_once_before_recent_fill(as_role, seed_market, fixture_database, monkeypatch):
    older = seed_market(created_at=days_ago(30))
    active = seed_market(created_at=days_ago(2), yes_pool_total=200)
    newest = seed_market(created_at=days_ago(1), yes_pool_total=500)
    quiet = seed_market(created_at=days_ago(3))

    def ranked(_database, params):
        return [{"id": m["id"]} for m in (older, active)][:params["p_limit"]]

    monkeypatch.setitem(fixture_database.rpc_handlers, "trending_market_ids", ranked)
    assert ids(trending(as_role("anon"))) == [older["id"], active["id"], newest["id"], quiet["id"]]
    assert ids(trending(as_role("user"), limit=1)) == [older["id"]]


@pytest.mark.usefixtures("markets_table")
def test_recent_qualifying_market_ranks_and_old_popular_market_waits(as_role, seed_market):
    seed_market(title="Old and popular", created_at=days_ago(30), yes_pool_total=5000, no_pool_total=5000)
    older_qualified = seed_market(created_at=days_ago(3), yes_pool_total=60, no_pool_total=40)
    newer_qualified = seed_market(created_at=days_ago(2), yes_pool_total=500, no_pool_total=0)
    low_volume = seed_market(created_at=days_ago(1), yes_pool_total=10, no_pool_total=0)

    assert ids(trending(as_role("anon"))) == [newer_qualified["id"], older_qualified["id"], low_volume["id"]]


@pytest.mark.usefixtures("markets_table")
def test_recent_low_volume_market_fills_without_falling_back(as_role, seed_market):
    seed_market(created_at=days_ago(30), yes_pool_total=900, no_pool_total=100)
    older_recent = seed_market(created_at=days_ago(5))
    newer_recent = seed_market(created_at=days_ago(1), yes_pool_total=20, no_pool_total=0)

    assert ids(trending(as_role("user"))) == [newer_recent["id"], older_recent["id"]]


@pytest.mark.usefixtures("markets_table")
def test_old_open_markets_rank_by_pool_then_newest_then_id(as_role, seed_market, option_pools):
    tied = days_ago(40)
    tie_newer = seed_market(id="00000000-0000-0000-0000-00000000000b", created_at=days_ago(20),
                            yes_pool_total=30, no_pool_total=20)
    tie_a = seed_market(id="00000000-0000-0000-0000-00000000000a", created_at=tied,
                        yes_pool_total=50, no_pool_total=0)
    tie_c = seed_market(id="00000000-0000-0000-0000-00000000000c", created_at=tied,
                        yes_pool_total=0, no_pool_total=50)
    legacy = seed_market(created_at=days_ago(60), market_type="multichoice")
    option_pools(legacy, 70, 50)
    empty = seed_market(created_at=days_ago(10))
    seed_market(status="closed", created_at=days_ago(1), yes_pool_total=9000)
    seed_market(status="pending_review", created_at=days_ago(1))

    everything = trending(as_role("anon"), limit=10)
    assert ids(everything) == [legacy["id"], tie_newer["id"], tie_a["id"], tie_c["id"], empty["id"]]
    assert {market["status"] for market in everything} == {"open"}
    assert [option["pool_total"] for option in everything[0]["options"]] == [70, 50]

    assert ids(trending(as_role("anon"), limit=2)) == [legacy["id"], tie_newer["id"]]


@pytest.mark.parametrize("role", ROLES)
@pytest.mark.usefixtures("markets_table")
def test_without_open_markets_lists_newest_public_markets_in_their_state(as_role, seed_market, role):
    resolved = seed_market(status="resolved", resolved_outcome="YES", created_at=days_ago(9))
    tied = days_ago(3)
    closed_b = seed_market(id="00000000-0000-0000-0000-00000000000b", status="closed", created_at=tied)
    closed_a = seed_market(id="00000000-0000-0000-0000-00000000000a", status="closed", created_at=tied)
    in_review = seed_market(status="admin_review", created_at=days_ago(30))
    seed_market(status="pending_review", creator_role=role if role != "anon" else "user", created_at=days_ago(1))
    seed_market(status="denied", creator_role="admin", created_at=days_ago(1))

    markets = trending(as_role(role), limit=3)
    assert ids(markets) == [closed_a["id"], closed_b["id"], resolved["id"]]
    assert [market["status"] for market in markets] == ["closed", "closed", "resolved"]
    assert in_review["id"] in ids(trending(as_role(role), limit=10))


@pytest.mark.usefixtures("markets_table", "close_expired")
def test_open_market_past_close_is_shown_closed(as_role, seed_market):
    expired = seed_market(created_at=days_ago(1), close_at=days_ago(0.5), yes_pool_total=500)
    resolved = seed_market(status="resolved", resolved_outcome="NO", created_at=days_ago(2))

    markets = trending(as_role("anon"))
    assert ids(markets) == [expired["id"], resolved["id"]]
    assert [market["status"] for market in markets] == ["closed", "resolved"]


@pytest.mark.usefixtures("markets_table")
def test_open_market_past_close_does_not_count_as_recent(as_role, seed_market):
    seed_market(created_at=days_ago(1), close_at=days_ago(0.5), yes_pool_total=500)
    still_open = seed_market(created_at=days_ago(30))

    assert ids(trending(as_role("anon"))) == [still_open["id"]]


@pytest.mark.parametrize("role", ROLES)
@pytest.mark.usefixtures("markets_table")
def test_private_proposals_alone_are_never_listed(as_role, seed_market, role):
    for creator in ["user", "admin", "super_admin"]:
        seed_market(status="pending_review", creator_role=creator, created_at=days_ago(1))
        seed_market(status="denied", creator_role=creator, created_at=days_ago(2))

    assert trending(as_role(role)) == []


@pytest.mark.usefixtures("markets_table")
def test_empty_database_lists_nothing(as_role):
    assert trending(as_role("anon")) == []

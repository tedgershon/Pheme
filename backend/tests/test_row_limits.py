"""Totals and rankings that must not stop at PostgREST's 1,000-row limit (#227).

The fixture database returns at most 1,000 rows per read, as PostgREST does.
supabase/tests/complete_totals.sql checks the SQL functions on real rows.
"""

from datetime import UTC, datetime, timedelta

import pytest
from conftest import ROLE_IDS, FakeGateway, TestDatabase
from fastapi.testclient import TestClient

from dependencies import get_supabase_gateway

FAR = "2099-01-01T00:00:00+00:00"
MARKET = "d7000000-0000-0000-0000-000000000001"
TALLIES = pytest.mark.parametrize(("table", "path"), [
    ("community_votes", f"/api/markets/{MARKET}/community-votes"),
    ("resolution_votes", f"/api/markets/{MARKET}/dispute/votes"),
])


def ago(**delta):
    return (datetime.now(tz=UTC) - timedelta(**delta)).isoformat()


@pytest.fixture
def api(monkeypatch, test_profiles):
    import main

    database = TestDatabase({role: dict(profile) for role, profile in test_profiles.items()})
    monkeypatch.setattr(main.app, "dependency_overrides", {get_supabase_gateway: lambda: FakeGateway(database)})
    client = TestClient(main.app)

    def get(path, role=None):
        response = client.get(path, headers={"Authorization": f"Bearer fixture-{role}"} if role else {})
        assert response.status_code == 200, response.text
        return response.json()

    get.database = database
    return get


def add_market(database, market_id, **fields):
    return database.table("markets").insert({
        "id": market_id, "title": market_id, "description": "Fixture", "creator_id": ROLE_IDS["user"],
        "close_at": FAR, "status": "open", "resolution_criteria": "Fixture", "categories": ["All"],
        "market_type": "binary", **fields,
    }).execute().data[0]


def add_votes(database, table, market_id, yes, no, last):
    """Votes by ``yes`` + ``no`` people; the last to vote, with NO, is ``last``."""
    voters = [f"voter-{index}" for index in range(yes + no - 1)] + [last]
    database.table(table).insert([
        {"market_id": market_id, "voter_id": voter, "selected_outcome": "YES" if index < yes else "NO",
         "dispute_id": f"case-{market_id}", "created_at": f"2026-01-01T00:00:00.{index:06}+00:00"}
        for index, voter in enumerate(voters)
    ]).execute()


@TALLIES
def test_tally_counts_votes_and_the_caller_past_the_feed(api, table, path):
    add_market(api.database, MARKET)
    api.database.table("disputes").insert({"id": f"case-{MARKET}", "market_id": MARKET}).execute()
    add_votes(api.database, table, MARKET, yes=1000, no=501, last=ROLE_IDS["user"])
    add_votes(api.database, table, "other", yes=7, no=1, last=ROLE_IDS["admin"])

    feed = api(path, "user")
    # The public list keeps its shape and order, and stops at its bound.
    assert len(feed) == 1000
    assert feed[0]["voter_id"] == "voter-0"
    assert {"id", "market_id", "voter_id", "selected_outcome", "created_at"} <= set(feed[0])
    assert ROLE_IDS["user"] not in {vote["voter_id"] for vote in feed}

    api.database.returned.clear()
    assert api(f"{path}/tally", "user") == {"yes": 1000, "no": 501, "vote": "NO"}
    assert api.database.returned[table] == 0  # counted in SQL, no vote rows transferred
    assert api(f"{path}/tally") == {"yes": 1000, "no": 501, "vote": None}


@TALLIES
def test_tally_is_one_snapshot_when_the_caller_votes_meanwhile(api, monkeypatch, table, path):
    # The caller's vote from another tab commits right after the first read of votes.
    database = api.database
    database.table("disputes").insert({"id": f"case-{MARKET}", "market_id": MARKET}).execute()

    def then_vote(open_read):
        def opened(name, *args):
            read = open_read(name, *args)
            execute = read.execute

            def execute_then_vote():
                result = execute()
                if name in {table, "market_tallies", "caller_vote_tallies"} and not database.rows[table]:
                    database.rows[table].append(
                        {"market_id": MARKET, "voter_id": ROLE_IDS["user"], "selected_outcome": "NO"})
                return result

            read.execute = execute_then_vote
            return read
        return opened

    monkeypatch.setattr(database, "table", then_vote(database.table))
    monkeypatch.setattr(database, "rpc", then_vote(database.rpc))

    # Never the new vote beside counts that leave it out, or the reverse.
    assert api(f"{path}/tally", "user") == {"yes": 0, "no": 0, "vote": None}
    assert api(f"{path}/tally", "user") == {"yes": 0, "no": 1, "vote": "NO"}


@pytest.mark.parametrize("path", ["community-votes/tally", "dispute/votes/tally"])
def test_tally_refuses_a_malformed_market_id_before_reading(app_client, fixture_database, monkeypatch, path):
    # The tallies take a uuid, so PostgREST would answer 400 and the route 500.
    def unexpected(name, *_args):
        raise AssertionError(f"The route read {name}")

    monkeypatch.setattr(fixture_database, "table", unexpected)
    monkeypatch.setattr(fixture_database, "rpc", unexpected)
    response = app_client.get(f"/api/markets/not-a-uuid/{path}")
    assert response.status_code == 422
    assert response.json()["detail"]["code"] == "VALIDATION_FAILED"


def test_admin_queues_count_every_market_on_the_page(api):
    database = api.database
    for market_id in ["m1", "m2"]:
        market = add_market(database, market_id, status="admin_review")
        database.table("disputes").insert({
            "id": f"case-{market_id}", "market_id": market_id, "voting_deadline": ago(days=1),
            "markets": {**market, "creator": None},
        }).execute()
    # The first market alone fills a 1,000-row page of votes, bets and concerns.
    add_votes(database, "resolution_votes", "m1", yes=600, no=600, last="x")
    add_votes(database, "resolution_votes", "m2", yes=2, no=1, last="x")
    add_votes(database, "community_votes", "m2", yes=0, no=1, last="x")
    database.table("bets").insert(
        [{"market_id": "m1", "user_id": "repeat"} for _ in range(1000)]
        + [{"market_id": "m1", "user_id": "late"}, {"market_id": "m2", "user_id": "late"}]
    ).execute()
    concerns = [
        {"id": f"s{index:04}", "market_id": "m1" if index < 1100 else "m2", "explanation": "Concern",
         # Filed in the reverse of ID order, so the route has to sort its pages.
         "created_at": f"2026-01-01T00:00:00.{1200 - index:06}+00:00",
         "andrew_id": "someone", "display_name": None, "bettor_context": "none"}
        for index in range(1102)
    ]
    database.rpc_handlers["admin_dispute_submissions"] = lambda _db, params: [
        row for row in concerns if row["market_id"] in params["p_market_ids"]
    ]

    disputes = api("/api/admin/markets/disputes", "admin")["items"]
    queue = api("/api/admin/markets/admin-review", "admin")

    for first, second in [disputes, queue]:
        assert first["dispute_votes"] == {"yes": 600, "no": 600}
        assert second["dispute_votes"] == {"yes": 2, "no": 1}
        assert [first["bettor_count"], second["bettor_count"]] == [2, 1]
    assert queue[1]["community_votes"] == {"yes": 0, "no": 1}
    cases = [(item["submission_count"], item["submissions"]) for item in disputes]
    cases += [(item["dispute"]["submission_count"], item["dispute"]["submissions"]) for item in queue]
    assert [count for count, _ in cases] == [1100, 2, 1100, 2]
    assert [row["id"] for row in cases[0][1]] == [f"s{index:04}" for index in reversed(range(1100))]


def test_platform_stats_count_every_row(api):
    database = api.database
    for index in range(1200):
        add_market(database, f"m{index}", status="resolved" if index < 1100 else "admin_review")
    database.table("bets").insert([{"market_id": f"m{index}", "user_id": "u"} for index in range(1200)]).execute()
    database.table("transactions").insert(
        [{"transaction_type": "bet_placement", "amount": -2, "user_id": "u"} for _ in range(1200)]
        + [{"transaction_type": "payout", "amount": 999, "user_id": "u"}]
    ).execute()

    stats = api("/api/admin/stats", "admin")

    assert stats["markets_by_status"] == {"resolved": 1100, "admin_review": 100}
    assert (stats["total_markets"], stats["total_tartan_coins_traded"]) == (1200, 2400)
    # Stakes awaiting an admin's decision are still outstanding.
    assert stats["total_active_bets"] == 100
    assert stats["users_by_role"] == {"user": 1, "admin": 1, "super_admin": 1}


def seed_candidates(database, created_at, count=1001):
    """Small open markets filling a 1,000-row read, then the cases that must and must not rank."""
    for index in range(count):
        add_market(database, f"small-{index:04}", yes_pool_total=1, created_at=created_at)
    add_market(database, "expired", yes_pool_total=9000, close_at=ago(minutes=1), created_at=created_at)
    add_market(database, "private", yes_pool_total=8000, status="pending_review", created_at=created_at)
    add_market(database, "largest", yes_pool_total=300, no_pool_total=300, created_at=created_at)
    add_market(database, "second", no_pool_total=500, created_at=created_at)


@pytest.mark.parametrize("path", ["hot", "top"])
def test_largest_markets_rank_past_the_row_limit(api, path):
    seed_candidates(api.database, ago(days=30))
    # Legacy option pools have never counted here, so this one stays at zero.
    add_market(api.database, "legacy", market_type="multichoice", created_at=ago(days=1))
    api.database.table("market_options").insert(
        {"id": "o", "market_id": "legacy", "label": "A", "pool_total": 5000, "sort_order": 0}).execute()
    api.database.returned.clear()

    listed = api(f"/api/markets/{path}?limit=3")

    # Equal pools fall back to list order: newest, then ID.
    assert [market["id"] for market in listed] == ["largest", "second", "small-0000"]
    assert {market["status"] for market in listed} == {"open"}
    assert api.database.returned["markets"] == 3  # of 1,006 stored


def test_trending_ranks_qualified_recent_markets_past_the_row_limit(api):
    seed_candidates(api.database, ago(days=2))
    add_market(api.database, "newest-small", created_at=ago(hours=1))
    api.database.returned.clear()

    listed = api("/api/markets/trending?limit=4")

    # Qualified by pool first, then the other recent markets, each listed once.
    assert [market["id"] for market in listed] == ["largest", "second", "newest-small", "small-0000"]
    # 4 picked, then the same 4 reread in their current state.
    assert api.database.returned["markets"] == 8


def test_trending_fallback_ranks_option_pools_past_the_row_limit(api):
    seed_candidates(api.database, ago(days=30))
    add_market(api.database, "legacy", market_type="multichoice", created_at=ago(days=60))
    api.database.table("market_options").insert([
        {"id": f"o{index}", "market_id": "legacy", "label": str(index), "pool_total": 400, "sort_order": index}
        for index in range(2)
    ]).execute()

    listed = api("/api/markets/trending?limit=3")

    assert [market["id"] for market in listed] == ["legacy", "largest", "second"]
    assert [option["pool_total"] for option in listed[0]["options"]] == [400, 400]

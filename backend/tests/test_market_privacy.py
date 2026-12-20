"""HTTP privacy contracts with a deliberately RLS-free query stub.

Real RLS checks run separately in supabase/tests/market_privacy.sql.
"""
import re
from types import SimpleNamespace
from unittest.mock import Mock

import pytest
from _totals import admin_platform_stats
from conftest import FakeGateway
from fastapi.testclient import TestClient
from postgrest.exceptions import APIError

from dependencies import get_supabase_gateway
from routers import admin, markets
from services import market_state_machine

PAST = "2026-01-01T00:00:00+00:00"
FUTURE = "2099-01-01T00:00:00+00:00"
# The (created_at, id) cursor the candidate traversal sends to PostgREST.
CURSOR = re.compile(r'created_at\.lt\."([^"]+)",and\(created_at\.eq\."([^"]+)",id\.gt\."([^"]+)"\)')


class Query:
    def __init__(self, database, table):
        self.database, self.table = database, table
        self.predicates = []
        self.negated = False
        self.sort = []
        self.window = None
        self.one = False

    def select(self, *_args, **_count):
        return self

    def eq(self, field, value):
        self.predicates.append(lambda row: row.get(field) == value)
        return self

    def contains(self, field, values):
        self.predicates.append(lambda row: set(values) <= set(row.get(field) or ()))
        return self

    def gt(self, field, value):
        self.predicates.append(lambda row: row[field] > value)
        return self

    # Timestamps compare as text: every fixture value has the same format.
    def gte(self, field, value):
        self.predicates.append(lambda row: row.get(field) is not None and row[field] >= value)
        return self

    def lte(self, field, value):
        self.predicates.append(lambda row: row.get(field) is not None and row[field] <= value)
        return self

    def or_(self, filters):
        before, tied, after_id = CURSOR.fullmatch(filters).groups()
        self.predicates.append(
            lambda row: row["created_at"] < before or (row["created_at"] == tied and row["id"] > after_id))
        return self

    @property
    def not_(self):
        self.negated = True
        return self

    def in_(self, field, values):
        negate = self.negated
        self.predicates.append(lambda row: (row.get(field) in values) != negate)
        self.negated = False
        return self

    def is_(self, field, _value):
        negate = self.negated
        self.predicates.append(lambda row: (row.get(field) is None) != negate)
        self.negated = False
        return self

    def order(self, field, desc=False):
        self.sort.append((field, desc))
        return self

    def range(self, start, end):
        self.window = slice(start, end + 1)
        return self

    def limit(self, count):
        return self.range(0, count - 1)

    def single(self):
        self.one = True
        return self

    def execute(self):
        rows = [dict(row) for row in self.database.rows[self.table]
                if all(predicate(row) for predicate in self.predicates)]
        # Later keys break ties, so sort by them first; Python's sort is stable.
        for field, desc in reversed(self.sort):
            rows.sort(key=lambda row: row.get(field) or "", reverse=desc)
        if self.window:
            rows = rows[self.window]
        rows = rows[:1000]  # PostgREST's max_rows
        if self.one and not rows:
            raise APIError({"code": "PGRST116", "message": "No visible row", "details": None, "hint": None})
        if self.table == "markets":
            self.database.after_market_read(rows)
        return SimpleNamespace(data=rows[0] if self.one else rows, count=len(rows))


@pytest.fixture
def privacy_api(monkeypatch):
    import main

    profiles = [{"id": name, "role": role}
                for name, role in [("a", "user"), ("b", "user"), ("admin", "admin"), ("super", "super_admin")]]
    rows = []
    for profile in profiles:
        for index, status in enumerate(["pending_review", "denied", "open"]):
            rows.append({
                # These IDs are not UUIDs, so detail requests look them up as
                # slugs; test_market_slugs.py covers both forms.
                "id": f"{profile['id']}-{status}", "slug": f"{profile['id']}-{status}",
                "creator_id": profile["id"],
                "title": f"{profile['id']} private title", "description": "Private description",
                "resolution_criteria": "Private criteria", "official_source": "Private source",
                "review_notes": "Private review notes", "status": status,
                "created_at": f"2026-01-0{index + 1}T00:00:00+00:00",
                "close_at": "2099-01-01T00:00:00+00:00", "category": "All", "categories": ["All"],
                "yes_pool_total": 0, "no_pool_total": 0, "market_type": "multichoice",
            })
    database = SimpleNamespace(rows={"markets": rows, "profiles": profiles, "market_options": [], "transactions": [], "bets": [],
                                     "disputes": [], "resolution_votes": [], "community_votes": []})
    # A test can act as another request between two of the route's reads.
    database.after_market_read = lambda _rows: None
    database.table = lambda name: Query(database, name)
    database.auth = SimpleNamespace(get_user=lambda token: SimpleNamespace(
        user=SimpleNamespace(id=token) if token in {p["id"] for p in profiles} else None))
    database.transitions = []

    def rpc(name, params):
        done = SimpleNamespace(execute=lambda: SimpleNamespace(data=None))
        if name == "admin_platform_stats":
            return SimpleNamespace(execute=lambda: SimpleNamespace(data=admin_platform_stats(database.rows)))
        if name == "check_and_award_badges":
            return done
        if name == "market_participants":
            return SimpleNamespace(execute=lambda: SimpleNamespace(data=[]))
        # The timed transitions, with the status guard each SQL function has.
        market = next(row for row in rows if row["id"] == params["p_market_id"])
        before, after = {"close_expired_market": ({"open"}, "closed"),
                         "expire_market_proposal": ({"pending_review"}, "denied"),
                         "finalize_resolution": ({"pending_resolution", "disputed"}, "resolved"),
                         "escalate_to_admin_review": ({"pending_resolution", "disputed"}, "admin_review")}[name]
        if market["status"] not in before:
            raise APIError({"code": "P0001", "message": f"{name} refused {market['id']}", "details": None, "hint": None})
        market["status"] = after
        database.transitions.append(market["id"])
        return done

    database.rpc = rpc
    monkeypatch.setattr(market_state_machine, "notify_market_closed", lambda *_: None)
    monkeypatch.setattr(market_state_machine, "notify_market_denied", lambda *_: None)
    # Spies on the entry points that read or write with the service handle;
    # the real state machine runs behind them.
    selected = Mock(side_effect=market_state_machine.advance_selected_markets)
    planned = Mock(side_effect=market_state_machine.due_markets)
    advanced = Mock(side_effect=market_state_machine.advance_market_rows)
    monkeypatch.setattr(markets, "advance_selected_markets", selected)
    monkeypatch.setattr(admin, "advance_selected_markets", selected)
    monkeypatch.setattr(markets, "due_markets", planned)
    monkeypatch.setattr(markets, "advance_market_rows", advanced)
    gateway = FakeGateway(database)
    monkeypatch.setattr(main.app, "dependency_overrides", {get_supabase_gateway: lambda: gateway})
    with TestClient(main.app) as client:
        yield SimpleNamespace(client=client, database=database, gateway=gateway,
                              selected=selected, planned=planned, advanced=advanced)


def service_market_ids(privacy_api):
    """IDs of every market the list route handed to a service-handle helper."""
    calls = privacy_api.planned.call_args_list + privacy_api.advanced.call_args_list
    return [market["id"] for call in calls for market in call.args[1]]


def headers(user):
    return {"Authorization": f"Bearer {user}"} if user else {}


def market_reads(api):
    """Who the request read markets as: (identity, caller token)."""
    return {(identity, token) for identity, token, name in api.gateway.operations if name == "markets"}


def own_identity(user):
    return ("anonymous", None) if user is None else ("caller", user)


@pytest.mark.parametrize("user", ["a", "b", "admin", "super"])
def test_portfolio_is_owner_only_newest_first_even_for_admin(privacy_api, user):
    response = privacy_api.client.get("/api/portfolio/proposed-markets?creator_id=b", headers=headers(user))
    assert response.status_code == 200
    assert [row["id"] for row in response.json()] == [f"{user}-denied", f"{user}-pending_review"]
    assert all(row["creator_id"] == user for row in response.json())
    assert market_reads(privacy_api) == {("caller", user)}


@pytest.mark.parametrize("user", [None, "invalid"])
def test_portfolio_requires_valid_auth(privacy_api, user):
    response = privacy_api.client.get("/api/portfolio/proposed-markets", headers=headers(user))
    assert response.status_code == 401
    assert response.json()["detail"]["code"] == "UNAUTHORIZED"


def test_empty_portfolio(privacy_api):
    privacy_api.database.rows["markets"].clear()
    response = privacy_api.client.get("/api/portfolio/proposed-markets", headers=headers("a"))
    assert response.status_code == 200
    assert response.json() == []


@pytest.mark.parametrize("status", ["pending_review", "denied"])
@pytest.mark.parametrize("user", [None, "invalid", "a", "b", "admin", "super"])
def test_explicit_private_list_filters_enforce_visibility(privacy_api, status, user):
    response = privacy_api.client.get(f"/api/markets?status={status}&category=General", headers=headers(user))
    if user == "invalid":
        assert response.status_code == 401
        assert service_market_ids(privacy_api) == []
        return
    assert response.status_code == 200
    owners = {row["creator_id"] for row in response.json()}
    expected = {"a", "b", "admin", "super"} if user in {"admin", "super"} else {user} if user in {"a", "b"} else set()
    assert owners == expected
    # Nothing is due here, so every market read belongs to the caller.
    assert market_reads(privacy_api) == (set() if user is None else {("caller", user)})
    if user is None:
        assert service_market_ids(privacy_api) == []
    elif user in {"a", "b"}:
        market_ids = service_market_ids(privacy_api)
        assert market_ids and all(market_id.startswith(f"{user}-") for market_id in market_ids)


def test_owner_scope_applies_before_pagination(privacy_api):
    response = privacy_api.client.get("/api/markets?status=denied&limit=1&offset=0", headers=headers("b"))
    assert [row["id"] for row in response.json()] == ["b-denied"]
    assert privacy_api.client.get("/api/markets?status=denied&limit=1&offset=1", headers=headers("b")).json() == []


def replace_markets(privacy_api, *markets):
    """Make these the only markets, newest first in the order given; open and unexpired unless set."""
    rows = privacy_api.database.rows["markets"]
    template = next(row for row in rows if row["id"] == "a-open")
    rows[:] = [
        {**template, "slug": market["id"], "created_at": f"2026-03-{20 - index:02}T00:00:00+00:00", **market}
        for index, market in enumerate(markets)
    ]


def ids(response):
    assert response.status_code == 200, response.text
    return [market["id"] for market in response.json()]


def test_expired_first_candidate_closes_without_emptying_the_page(privacy_api):
    replace_markets(privacy_api, {"id": "expired", "close_at": PAST}, {"id": "live-1"}, {"id": "live-2"})

    def page(offset):
        return ids(privacy_api.client.get(f"/api/markets?status=open&limit=1&offset={offset}"))

    assert page(0) == ["live-1"]
    assert privacy_api.database.transitions == ["expired"]
    assert page(1) == ["live-2"]
    assert page(2) == []


def test_later_page_counts_markets_in_their_current_state(privacy_api):
    # Requested first, the second page still counts past the market that closes.
    replace_markets(privacy_api, {"id": "expired", "close_at": PAST}, {"id": "live-1"}, {"id": "live-2"})

    assert ids(privacy_api.client.get("/api/markets?status=open&limit=1&offset=1")) == ["live-2"]


@pytest.mark.parametrize("shared", [{}, {"created_at": "2026-03-01T00:00:00+00:00"}], ids=["newest-first", "tied-by-id"])
def test_page_advances_no_market_after_its_last_one(privacy_api, shared):
    replace_markets(
        privacy_api,
        {"id": "a-expired", "close_at": PAST, **shared}, {"id": "b-live", **shared},
        {"id": "c-expired", "close_at": PAST, **shared},
    )

    assert ids(privacy_api.client.get("/api/markets?status=open&limit=1")) == ["b-live"]
    # The market after the page waits for a request that reaches it.
    assert privacy_api.database.transitions == ["a-expired"]
    assert ids(privacy_api.client.get("/api/markets?status=open&limit=1&offset=1")) == []
    assert privacy_api.database.transitions == ["a-expired", "c-expired"]


def test_status_filter_counts_a_market_its_transition_moves_in(privacy_api):
    replace_markets(
        privacy_api,
        {"id": "expired", "close_at": PAST}, {"id": "live"}, {"id": "closed", "status": "closed", "close_at": PAST},
    )

    assert ids(privacy_api.client.get("/api/markets?status=closed")) == ["expired", "closed"]
    # Only an open market whose close time has passed is read as a candidate.
    assert [market["id"] for call in privacy_api.planned.call_args_list for market in call.args[1]] == ["expired"]


def test_filling_a_short_page_advances_only_the_markets_it_needs(privacy_api):
    replace_markets(privacy_api, *({"id": f"expired-{index}", "close_at": PAST} for index in range(1, 5)))

    assert ids(privacy_api.client.get("/api/markets?status=closed&limit=1&offset=1")) == ["expired-2"]
    assert privacy_api.database.transitions == ["expired-1", "expired-2"]


CLOSED = {"status": "closed", "close_at": PAST}
EXPIRED = {"close_at": PAST}


@pytest.mark.parametrize(
    ("markets_in_order", "query", "expected", "advanced"),
    [
        ([("a", CLOSED), ("b", EXPIRED), ("c", EXPIRED)], "limit=2", ["a", "b"], ["b"]),
        ([("a", EXPIRED), ("b", CLOSED), ("c", EXPIRED), ("d", CLOSED)], "limit=2", ["a", "b"], ["a"]),
        ([("a", CLOSED), ("b", EXPIRED), ("c", CLOSED), ("d", EXPIRED)], "limit=2&offset=1", ["b", "c"], ["b"]),
        ([("a", CLOSED), ("b", CLOSED), ("c", EXPIRED)], "limit=1&offset=1", ["b"], []),
    ],
    ids=["short-page", "displaced-page", "offset", "already-full"],
)
def test_mixed_page_ignores_a_failing_transition_after_its_last_market(
    privacy_api, markets_in_order, query, expected, advanced
):
    replace_markets(privacy_api, *({"id": name, **state} for name, state in markets_in_order))
    rpc = privacy_api.database.rpc

    def fail_past_the_page(name, params):
        if params["p_market_id"] > expected[-1]:
            raise APIError({"code": "XX000", "message": "database failure", "details": None, "hint": None})
        return rpc(name, params)

    privacy_api.database.rpc = fail_past_the_page

    assert ids(privacy_api.client.get(f"/api/markets?status=closed&{query}")) == expected
    assert privacy_api.database.transitions == advanced


@pytest.mark.parametrize(
    ("status", "expected"),
    # A proposal nobody disputed can only resolve, so admin review leaves it alone.
    [("admin_review", ["vote"]), ("resolved", ["proposal"]), ("pending_resolution", [])],
)
def test_filter_advances_only_transitions_that_can_change_it(privacy_api, status, expected):
    replace_markets(
        privacy_api,
        {"id": "proposal", "status": "pending_resolution", "proposed_outcome": "YES", "dispute_deadline": PAST},
        {"id": "vote", "status": "pending_resolution", "resolution_window_end": PAST},
        {"id": "open-expired", "close_at": PAST},
    )

    assert ids(privacy_api.client.get(f"/api/markets?status={status}")) == expected
    assert privacy_api.database.transitions == (["vote"] if status == "admin_review" else ["proposal", "vote"])


@pytest.mark.parametrize("tied", [False, True], ids=["newest-first", "tied-by-id"])
@pytest.mark.parametrize("offset", [0, 50, 150])
def test_small_page_reads_a_bounded_prefix_of_many_candidates(privacy_api, offset, tied):
    replace_markets(privacy_api, *(
        {"id": f"m{index:04}", "close_at": PAST,
         "created_at": f"2026-03-01T00:00:00.{0 if tied else 999999 - index:06}+00:00"}
        for index in range(1001)
    ))

    assert ids(privacy_api.client.get(f"/api/markets?status=closed&limit=1&offset={offset}")) == [f"m{offset:04}"]
    assert privacy_api.database.transitions == [f"m{index:04}" for index in range(offset + 1)]
    planned = [market["id"] for call in privacy_api.planned.call_args_list for market in call.args[1]]
    assert len(planned) == len(set(planned)) <= offset + 100


def test_market_leaving_between_candidate_reads_hides_no_other(privacy_api):
    running = [f"m{index:04}" for index in range(500)]
    replace_markets(privacy_api, *(
        {"id": market_id, "status": "disputed", "created_at": "2026-03-01T00:00:00+00:00"}
        for market_id in [*running, "m0500"]
    ))
    privacy_api.database.rows["disputes"] = [
        *({"id": f"d-{m}", "market_id": m, "voting_deadline": FUTURE} for m in running),
        {"id": "d-m0500", "market_id": "m0500", "voting_deadline": PAST},
    ]

    def close_after_the_first_candidates(rows):
        if len(rows) > 1:
            # An admin backroll can close a disputed market.
            privacy_api.database.rows["markets"][0]["status"] = "closed"
            privacy_api.database.after_market_read = lambda _rows: None

    privacy_api.database.after_market_read = close_after_the_first_candidates

    assert ids(privacy_api.client.get("/api/markets?status=admin_review&limit=1")) == ["m0500"]
    assert privacy_api.database.transitions == ["m0500"]


@pytest.mark.parametrize("reads", range(1, 11))
@pytest.mark.parametrize(
    ("status", "leaves", "possible"),
    [
        # The page's only market leaves, so the next live one takes its place.
        ("open", "live-1", [["live-1"], ["live-2"]]),
        # Another request applies the same transition first.
        ("open", "expired-1", [["live-1"]]),
        ("closed", "expired-1", [["expired-1"]]),
        ("closed", "expired-2", [["expired-1"]]),
    ],
)
def test_page_is_never_short_when_another_request_closes_a_market(privacy_api, status, leaves, possible, reads):
    replace_markets(
        privacy_api,
        {"id": "expired-1", "close_at": PAST}, {"id": "live-1"}, {"id": "expired-2", "close_at": PAST}, {"id": "live-2"},
    )
    remaining = iter(range(reads, -1, -1))

    def close_after_this_many_reads(_rows):
        if next(remaining, 0) == 1:
            next(row for row in privacy_api.database.rows["markets"] if row["id"] == leaves)["status"] = "closed"

    privacy_api.database.after_market_read = close_after_this_many_reads

    assert ids(privacy_api.client.get(f"/api/markets?status={status}&limit=1")) in possible


def test_default_browse_pages_by_database_offset(privacy_api):
    # Transitions keep a public market public, so only the page's rows advance.
    replace_markets(
        privacy_api, {"id": "expired-1", "close_at": PAST}, {"id": "expired-2", "close_at": PAST}, {"id": "live"},
    )

    response = privacy_api.client.get("/api/markets?limit=1&offset=1")

    assert [(market["id"], market["status"]) for market in response.json()] == [("expired-2", "closed")]
    assert privacy_api.database.transitions == ["expired-2"]


@pytest.mark.parametrize("user", ["a", "admin"])
def test_private_listing_advances_only_markets_the_caller_can_see(privacy_api, user):
    for row in privacy_api.database.rows["markets"]:
        if row["status"] == "pending_review":
            row["close_at"] = PAST

    response = privacy_api.client.get("/api/markets?status=denied", headers=headers(user))

    owners = ["a"] if user == "a" else ["a", "b", "admin", "super"]
    assert sorted(ids(response)) == sorted(f"{owner}-{status}" for owner in owners for status in ["pending_review", "denied"])
    assert sorted(privacy_api.database.transitions) == sorted(f"{owner}-pending_review" for owner in owners)
    expired_by = {identity for identity, _, name in privacy_api.gateway.operations if name == "expire_market_proposal"}
    assert expired_by == {"service"}


@pytest.mark.parametrize("user", [None, "invalid", "a", "b", "admin", "super"])
def test_default_browse_excludes_private_markets_for_all_roles(privacy_api, user):
    response = privacy_api.client.get("/api/markets", headers=headers(user))
    if user == "invalid":
        assert response.status_code == 401
        assert service_market_ids(privacy_api) == []
        return
    assert response.status_code == 200
    assert len(response.json()) == 4
    assert {row["status"] for row in response.json()} == {"open"}
    assert market_reads(privacy_api) == {own_identity(user)}


@pytest.mark.parametrize("status", ["pending_review", "denied", "open"])
@pytest.mark.parametrize("user", [None, "invalid", "a", "b", "admin", "super"])
def test_detail_visibility_and_safe_not_found(privacy_api, status, user):
    response = privacy_api.client.get(f"/api/markets/a-{status}", headers=headers(user))
    if user == "invalid":
        assert response.status_code == 401
        privacy_api.selected.assert_not_called()
        return
    allowed = status == "open" or user in {"a", "admin", "super"}
    assert response.status_code == (200 if allowed else 404)
    # The service role reads the market only once the caller has seen it.
    assert market_reads(privacy_api) == {own_identity(user)} | ({("service", None)} if allowed else set())
    if allowed:
        assert response.json()["id"] == f"a-{status}"
    else:
        assert response.json() == {"detail": {"code": "MARKET_NOT_FOUND", "message": "Market not found."}}
        privacy_api.selected.assert_not_called()


def test_missing_or_rls_hidden_detail_has_same_404(privacy_api):
    response = privacy_api.client.get("/api/markets/missing", headers=headers("a"))
    assert response.status_code == 404
    assert response.json() == {"detail": {"code": "MARKET_NOT_FOUND", "message": "Market not found."}}


@pytest.mark.parametrize("user", ["admin", "super"])
def test_admin_review_queue_retains_cross_user_access_with_jwt(privacy_api, user):
    response = privacy_api.client.get("/api/admin/markets/review", headers=headers(user))
    assert response.status_code == 200
    assert len(response.json()["pending"]) == len(response.json()["denied"]) == 4
    assert market_reads(privacy_api) == {("caller", user), ("service", None)}


def test_admin_review_denies_every_due_proposal_past_the_row_limit(privacy_api):
    # Each denial removes its market from the set being paged, and the last due
    # proposal has over 1,000 pending ones that are not due ahead of it.
    replace_markets(privacy_api, *(
        {"id": f"m{index:04}", "status": "pending_review", "close_at": PAST if index % 4 == 0 else FUTURE}
        for index in range(1401)
    ))

    response = privacy_api.client.get("/api/admin/markets/review", headers=headers("admin"))

    assert response.status_code == 200
    due = [f"m{index:04}" for index in range(0, 1401, 4)]
    assert privacy_api.database.transitions == due
    assert len(response.json()["pending"]) == 1000
    # The admin's own session selects the proposals before the service handle acts.
    operations = [(identity, name) for identity, _, name in privacy_api.gateway.operations]
    assert operations.index(("caller", "markets")) < operations.index(("service", "expire_market_proposal"))


def test_due_proposals_are_advanced_only_for_rows_the_caller_can_read(privacy_api, monkeypatch):
    # A session whose row-level security hides one proposal: it stays untouched.
    replace_markets(privacy_api, *(
        {"id": market_id, "status": "pending_review", "close_at": PAST} for market_id in ["hidden", "visible"]
    ))
    gateway, database = privacy_api.gateway, privacy_api.database
    open_table = gateway.caller

    def scoped(token):
        handle = open_table(token)
        read = handle.table
        return SimpleNamespace(
            rpc=handle.rpc,
            table=lambda name: read(name).not_.in_("id", ["hidden"]) if name == "markets" else read(name),
        )

    monkeypatch.setattr(gateway, "caller", scoped)
    assert privacy_api.client.get("/api/admin/markets/review", headers=headers("admin")).status_code == 200
    assert database.transitions == ["visible"]


def test_a_members_list_reaches_their_due_proposal_past_the_row_limit(privacy_api):
    # 1,001 due proposals by another user, all listed first, then one of a's own.
    replace_markets(privacy_api, *(
        {"id": f"m{index:04}", "status": "pending_review", "creator_id": "b", "close_at": PAST,
         "created_at": "2026-03-02T00:00:00+00:00"} for index in range(1001)
    ), {"id": "own", "status": "pending_review", "creator_id": "a", "close_at": PAST,
        "created_at": "2026-03-01T00:00:00+00:00"})

    response = privacy_api.client.get("/api/markets?status=denied", headers=headers("a"))

    assert ids(response) == ["own"]
    assert privacy_api.database.transitions == ["own"]


def test_a_members_list_pages_through_over_1000_of_their_due_proposals(privacy_api):
    # All 1,001 are the caller's, so the page is only right if the walk passes
    # the row limit. Another user's due proposal sits among them.
    replace_markets(privacy_api, *(
        {"id": f"m{index:04}", "status": "pending_review", "creator_id": "b" if index == 500 else "a",
         "close_at": PAST, "created_at": "2026-03-01T00:00:00+00:00"} for index in range(1002)
    ))

    response = privacy_api.client.get("/api/markets?status=denied&limit=2&offset=999", headers=headers("a"))

    assert ids(response) == ["m1000", "m1001"]
    assert privacy_api.database.transitions == [f"m{index:04}" for index in range(1002) if index != 500]


def test_admin_approved_list_keeps_markets_after_they_leave_open(privacy_api):
    rows = privacy_api.database.rows["markets"]
    template = next(row for row in rows if row["status"] == "open")
    for status in ["open", "closed", "disputed", "admin_review", "resolved"]:
        rows.append({**template, "id": f"reviewed-{status}", "status": status,
                     "reviewed_by": "admin", "review_date": "2026-02-01T00:00:00+00:00"})
    rows.append({**template, "id": "reviewed-denied", "status": "denied", "reviewed_by": "admin"})

    response = privacy_api.client.get("/api/admin/markets/review", headers=headers("admin"))

    approved = {market["id"] for market in response.json()["approved"]}
    assert approved == {f"reviewed-{s}" for s in ["open", "closed", "disputed", "admin_review", "resolved"]}


@pytest.mark.parametrize("user", ["admin", "super"])
def test_admin_stats_include_private_markets_with_jwt(privacy_api, user):
    response = privacy_api.client.get("/api/admin/stats", headers=headers(user))
    assert response.status_code == 200
    assert response.json()["total_markets"] == 12
    assert response.json()["markets_by_status"] == {"pending_review": 4, "denied": 4, "open": 4}
    # The SQL function checks the role of the JWT it is called with.
    assert ("caller", user, "admin_platform_stats") in privacy_api.gateway.operations

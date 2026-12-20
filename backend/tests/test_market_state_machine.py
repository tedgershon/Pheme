from __future__ import annotations

import sys
from copy import deepcopy
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from itertools import product
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import Mock

import pytest

# Make backend modules importable when tests run from repository root.
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from _totals import market_participants

from services import market_state_machine as msm


@dataclass
class FakeResult:
    data: Any
    count: int | None = None


class FakeRpc:
    def __init__(self, supabase: FakeSupabase, fn_name: str, args: dict[str, Any]):
        self.supabase = supabase
        self.fn_name = fn_name
        self.args = args

    def execute(self):
        self.supabase.rpc_calls.append((self.fn_name, deepcopy(self.args)))
        self.supabase.events.append((self.fn_name, self.args.get("p_market_id")))

        if self.fn_name == "market_participants":
            rows = {name: read() for name, read in self.supabase._tables.items()}
            return FakeResult(market_participants(rows, self.args["p_market_id"]))

        if self.fn_name == "finalize_resolution":
            market = self.supabase.markets[self.args["p_market_id"]]
            market["status"] = "resolved"
            market["resolved_outcome"] = self.args["p_outcome"]

        if self.fn_name == "escalate_to_admin_review":
            self.supabase.markets[self.args["p_market_id"]]["status"] = "admin_review"

        if self.fn_name == "close_expired_market":
            self.supabase.markets[self.args["p_market_id"]]["status"] = "closed"

        if self.fn_name == "expire_market_proposal":
            market = self.supabase.markets[self.args["p_market_id"]]
            market["status"] = "denied"
            market["review_notes"] = "Market expired before review. Sorry we could not review your market in time. For best results, propose markets at least 72 hours before close time."

        return FakeResult({})


class FakeQuery:
    def __init__(self, supabase: FakeSupabase, table_name: str):
        self.supabase = supabase
        self.table_name = table_name
        self._filters_eq: dict[str, Any] = {}
        self._filters_in: dict[str, list[Any]] = {}
        self._single = False
        self._after_id = None
        self._limit = None
        self._count_only = False
        self._update_payload: dict[str, Any] | None = None

    def select(self, _fields: str, *, count=None, head=False):
        self._count_only = head and count == "exact"
        return self

    def eq(self, field: str, value: Any):
        self._filters_eq[field] = value
        return self

    def in_(self, field: str, values: list[Any]):
        self._filters_in[field] = values
        return self

    def order(self, field):
        assert field == "id"
        return self

    def limit(self, count):
        self._limit = count
        return self

    def gt(self, field, value):
        assert field == "id"
        self._after_id = value
        return self

    def single(self):
        self._single = True
        return self

    def update(self, payload: dict[str, Any]):
        self._update_payload = payload
        return self

    def execute(self):
        rows = self.supabase._tables[self.table_name]()

        for field, value in self._filters_eq.items():
            rows = [row for row in rows if row.get(field) == value]
        for field, values in self._filters_in.items():
            rows = [row for row in rows if row.get(field) in values]

        if self._limit is not None:
            self.supabase.events.append(("page", self._after_id))
            rows = sorted(rows, key=lambda row: row["id"])
            if self._after_id is not None:
                rows = [row for row in rows if row["id"] > self._after_id]
            rows = rows[:self._limit]

        if self._update_payload is not None:
            updated_rows = []
            for row in rows:
                target = self.supabase.markets[row["id"]]
                target.update(deepcopy(self._update_payload))
                updated_rows.append(deepcopy(target))
            rows = updated_rows

        if self._count_only:
            return FakeResult([], count=len(rows))
        if self._single:
            return FakeResult(deepcopy(rows[0]) if rows else None)
        return FakeResult(deepcopy(rows[:1000]))


class FakeSupabase:
    def __init__(
        self,
        markets: list[dict[str, Any]],
        disputes: list[dict[str, Any]] | None = None,
        resolution_votes: list[dict[str, Any]] | None = None,
        community_votes: list[dict[str, Any]] | None = None,
    ):
        self.markets = {m["id"]: deepcopy(m) for m in markets}
        self.disputes = disputes or []
        self.resolution_votes = resolution_votes or []
        self.community_votes = community_votes or []
        self.rpc_calls: list[tuple[str, dict[str, Any]]] = []
        # Candidate page reads and RPCs in the order they ran.
        self.events: list[tuple[str, str | None]] = []

        self._tables = {
            "markets": lambda: list(self.markets.values()),
            "disputes": lambda: self.disputes,
            "resolution_votes": lambda: self.resolution_votes,
            "community_votes": lambda: self.community_votes,
            "bets": list,
        }

    def table(self, name: str):
        if name not in self._tables:
            raise AssertionError(f"Unsupported table in test fake: {name}")
        return FakeQuery(self, name)

    def rpc(self, fn_name: str, args: dict[str, Any]):
        return FakeRpc(self, fn_name, args)


def _iso(value: datetime) -> str:
    return value.isoformat()


def test_apply_transition_rules_close_at_boundary():
    now = datetime.now(tz=UTC)
    market = {
        "status": "open",
        "close_at": _iso(now),
    }
    rules = msm.apply_transition_rules(market, now)
    assert [r.trigger for r in rules] == ["close_at_elapsed"]


def test_apply_transition_rules_pending_review_auto_deny_boundary():
    now = datetime.now(tz=UTC)
    market = {
        "status": "pending_review",
        "close_at": _iso(now),
    }
    rules = msm.apply_transition_rules(market, now)
    assert [r.trigger for r in rules] == ["pending_review_expired_auto_close"]


def test_creator_resolution_without_dispute_auto_finalizes(monkeypatch):
    def _noop_notify(*_args, **_kwargs):
        return None

    monkeypatch.setattr(msm, "notify_market_closed", _noop_notify)

    now = datetime.now(tz=UTC)
    supabase = FakeSupabase(
        markets=[
            {
                "id": "m1",
                "status": "pending_resolution",
                "proposed_outcome": "YES",
                "dispute_deadline": _iso(now - timedelta(minutes=1)),
            }
        ]
    )

    market = msm.normalize_market_state(supabase, "m1", now=now)

    assert market is not None
    assert market["status"] == "resolved"
    assert market["resolved_outcome"] == "YES"
    assert any(call[0] == "finalize_resolution" for call in supabase.rpc_calls)


def test_creator_resolution_with_dispute_auto_tallies_to_resolution(monkeypatch):
    def _noop_notify(*_args, **_kwargs):
        return None

    monkeypatch.setattr(msm, "notify_market_closed", _noop_notify)

    now = datetime.now(tz=UTC)
    supabase = FakeSupabase(
        markets=[
            {
                "id": "m2",
                "status": "disputed",
            }
        ],
        disputes=[
            {
                "id": "d1",
                "market_id": "m2",
                "voting_deadline": _iso(now - timedelta(minutes=1)),
            }
        ],
        resolution_votes=[
            {"dispute_id": "d1", "selected_outcome": "YES"},
            {"dispute_id": "d1", "selected_outcome": "YES"},
            {"dispute_id": "d1", "selected_outcome": "NO"},
            {"dispute_id": "d1", "selected_outcome": "YES"},
        ],
    )

    market = msm.normalize_market_state(supabase, "m2", now=now)

    assert market is not None
    assert market["status"] == "resolved"
    assert market["resolved_outcome"] == "YES"


def test_explicit_community_resolution_flow_tallies_after_window(monkeypatch):
    def _noop_notify(*_args, **_kwargs):
        return None

    monkeypatch.setattr(msm, "notify_market_closed", _noop_notify)

    now = datetime.now(tz=UTC)
    supabase = FakeSupabase(
        markets=[
            {
                "id": "m3",
                "status": "pending_resolution",
                "proposed_outcome": None,
                "resolution_window_end": _iso(now - timedelta(seconds=1)),
            }
        ],
        community_votes=[
            {"market_id": "m3", "selected_outcome": "NO"},
            {"market_id": "m3", "selected_outcome": "NO"},
            {"market_id": "m3", "selected_outcome": "YES"},
            {"market_id": "m3", "selected_outcome": "NO"},
        ],
    )

    market = msm.normalize_market_state(supabase, "m3", now=now)

    assert market is not None
    assert market["status"] == "resolved"
    assert market["resolved_outcome"] == "NO"
    assert not any(call[0] == "distribute_voter_rewards" for call in supabase.rpc_calls)


def test_closed_open_race_path_is_normalized_before_action(monkeypatch):
    def _noop_notify(*_args, **_kwargs):
        return None

    monkeypatch.setattr(msm, "notify_market_closed", _noop_notify)

    now = datetime.now(tz=UTC)
    supabase = FakeSupabase(
        markets=[
            {
                "id": "m4",
                "status": "open",
                "close_at": _iso(now - timedelta(seconds=1)),
            }
        ]
    )

    market = msm.normalize_market_state(supabase, "m4", now=now)

    assert market is not None
    assert market["status"] == "closed"


def test_pending_review_market_is_auto_denied_after_close(monkeypatch):
    def _noop_notify(*_args, **_kwargs):
        return None

    monkeypatch.setattr(msm, "notify_market_closed", _noop_notify)
    monkeypatch.setattr(msm, "notify_market_denied", _noop_notify)

    now = datetime.now(tz=UTC)
    supabase = FakeSupabase(
        markets=[
            {
                "id": "m5",
                "status": "pending_review",
                "close_at": _iso(now - timedelta(seconds=1)),
                "review_notes": None,
            }
        ]
    )

    market = msm.normalize_market_state(supabase, "m5", now=now)

    assert market is not None
    assert market["status"] == "denied"
    assert market["review_notes"] == "Market expired before review. Sorry we could not review your market in time. For best results, propose markets at least 72 hours before close time."


@pytest.mark.parametrize("value", [
    "2026-11-01T12:00:00.1+00:00",
    "2026-11-01T12:00:00.123456Z",
    "2026-11-01T07:00:00-05:00",
])
def test_parse_timestamp_reads_postgrest_timestamps(value):
    parsed = msm.parse_timestamp(value)
    assert parsed.utcoffset() is not None
    assert parsed.astimezone(UTC).replace(microsecond=0) == datetime(2026, 11, 1, 12, tzinfo=UTC)


def test_parse_timestamp_rejects_values_without_a_time_zone():
    with pytest.raises(ValueError, match="without a time zone"):
        msm.parse_timestamp("2026-11-01T12:00:00")


def _failing_rpc(supabase, fn_name, *, concurrent_status=None):
    from postgrest.exceptions import APIError

    original = supabase.rpc

    def rpc(name, args):
        if name != fn_name:
            return original(name, args)
        if concurrent_status:
            supabase.markets[args["p_market_id"]]["status"] = concurrent_status
        error = APIError({"message": "Market has not reached its close time", "code": "P0001"})
        return SimpleNamespace(execute=lambda: (_ for _ in ()).throw(error))

    supabase.rpc = rpc


def test_failed_transition_propagates():
    from postgrest.exceptions import APIError

    now = datetime.now(tz=UTC)
    supabase = FakeSupabase(markets=[{"id": "m6", "status": "open", "close_at": _iso(now - timedelta(seconds=1))}])
    _failing_rpc(supabase, "close_expired_market")

    with pytest.raises(APIError):
        msm.normalize_market_state(supabase, "m6", now=now)


def test_transition_applied_by_a_concurrent_request_is_accepted():
    now = datetime.now(tz=UTC)
    supabase = FakeSupabase(markets=[{"id": "m7", "status": "open", "close_at": _iso(now - timedelta(seconds=1))}])
    _failing_rpc(supabase, "close_expired_market", concurrent_status="closed")

    assert msm.normalize_market_state(supabase, "m7", now=now)["status"] == "closed"

def test_badge_failure_for_one_participant_allows_remaining_checks(caplog):
    attempted = []

    def rpc(name, params):
        if name == "market_participants":
            return SimpleNamespace(execute=lambda: FakeResult(["bettor", "creator"]))
        attempted.append(params["p_user_id"])
        if len(attempted) == 1:
            raise RuntimeError("Award unavailable")
        return SimpleNamespace(execute=lambda: None)

    msm._check_badges_for_market_participants(SimpleNamespace(rpc=rpc), "m")
    assert attempted == ["bettor", "creator"]
    assert "Badge check failed" in caplog.text


def test_settlement_stands_when_participants_cannot_be_read(caplog):
    now = datetime.now(UTC)
    db = FakeSupabase([{"id": "m", "status": "pending_resolution", "proposed_outcome": "YES",
                        "dispute_deadline": _iso(now)}])
    run = db.rpc

    def rpc(name, params):
        if name == "market_participants":
            raise RuntimeError("Participants unavailable")
        return run(name, params)

    db.rpc = rpc
    assert msm.normalize_market_state(db, "m", now=now)["status"] == "resolved"
    assert [name for name, _ in db.rpc_calls] == ["finalize_resolution"]
    assert "Failed to check badges for market m" in caplog.text


def test_settlement_checks_each_participant_once_past_the_row_limit():
    now = datetime.now(UTC)
    db = FakeSupabase([{"id": "m", "creator_id": "creator", "status": "pending_resolution",
                        "proposed_outcome": "YES", "dispute_deadline": _iso(now)}])
    # One early bettor fills the first 1,000 rows, twice over; the last bettor follows.
    bets = [{"market_id": "m", "user_id": "early"} for _ in range(2000)] + [{"market_id": "m", "user_id": "late"}]
    db._tables["bets"] = lambda: bets

    msm.normalize_market_state(db, "m", now=now)

    checked = [args["p_user_id"] for name, args in db.rpc_calls if name == "check_and_award_badges"]
    assert checked == ["creator", "early", "late"]


def test_global_pass_reaches_past_a_page_boundary_one_page_at_a_time(monkeypatch):
    now = datetime.now(UTC)
    # Every market on the first 1,000-row page closes and leaves the candidate
    # set, so a second read by offset would skip the dispute behind them.
    markets = [{"id": f"m{i:04}", "status": "open", "close_at": _iso(now)} for i in range(1000)]
    markets.append({"id": "m1000", "status": "disputed"})
    db = FakeSupabase(markets, disputes=[{"id": "d", "market_id": "m1000", "voting_deadline": _iso(now)}])
    monkeypatch.setattr(msm, "notify_market_closed", lambda *_: None)

    assert msm.advance_all_due_markets(db, now=now) is None

    assert {db.markets[f"m{i:04}"]["status"] for i in range(1000)} == {"closed"}
    assert db.markets["m1000"]["status"] == "admin_review"
    # Pages follow the last ID read, and each is read only after the previous
    # page's transitions, so the pass holds one page of rows at a time.
    reads = [index for index, (event, _) in enumerate(db.events) if event == "page"]
    assert [db.events[index][1] for index in reads] == [None, "m0999", "m1000"]
    assert db.events.index(("close_expired_market", "m0999")) < reads[1]


def test_empty_selection_makes_no_database_call():
    database = Mock()

    assert msm.advance_selected_markets(database, []) == []
    assert database.mock_calls == []


def test_selection_leaves_unrelated_overdue_markets_alone(monkeypatch):
    monkeypatch.setattr(msm, "notify_market_closed", lambda *_: None)
    now = datetime.now(UTC)
    past = _iso(now - timedelta(minutes=1))
    db = FakeSupabase([
        {"id": "selected", "status": "open", "close_at": past},
        {"id": "overdue-open", "status": "open", "close_at": past},
        {"id": "overdue-proposal", "status": "pending_resolution", "proposed_outcome": "YES", "dispute_deadline": past},
    ])

    (market,) = msm.advance_selected_markets(db, ["selected"], now=now)

    assert market["status"] == "closed"
    assert db.rpc_calls == [("close_expired_market", {"p_market_id": "selected"})]
    assert db.markets["overdue-open"]["status"] == "open"
    assert db.markets["overdue-proposal"]["status"] == "pending_resolution"


def test_selection_keeps_request_order_repeats_and_omits_missing_ids(monkeypatch):
    monkeypatch.setattr(msm, "notify_market_closed", lambda *_: None)
    now = datetime.now(UTC)
    db = FakeSupabase([
        {"id": "m1", "status": "open", "close_at": _iso(now + timedelta(days=1))},
        {"id": "m2", "status": "open", "close_at": _iso(now - timedelta(minutes=1))},
    ])

    markets = msm.advance_selected_markets(db, ["m2", "missing", "m1", "m2"], now=now)

    assert [(m["id"], m["status"]) for m in markets] == [("m2", "closed"), ("m1", "open"), ("m2", "closed")]
    assert db.rpc_calls == [("close_expired_market", {"p_market_id": "m2"})]


def test_selection_beyond_the_api_row_limit_returns_every_market():
    now = datetime.now(UTC)
    market_ids = [f"m{i:04}" for i in range(1001)]
    db = FakeSupabase([{"id": i, "status": "open", "close_at": _iso(now + timedelta(days=1))} for i in market_ids])

    selected = list(reversed(market_ids))
    assert [m["id"] for m in msm.advance_selected_markets(db, selected, now=now)] == selected


@pytest.mark.parametrize(
    "advance",
    [lambda db: msm.advance_selected_markets(db, ["m1", "m2"]), lambda db: msm.advance_all_due_markets(db)],
    ids=["selected", "all-due"],
)
def test_each_pass_reads_the_clock_once(monkeypatch, advance):
    ticks = iter(range(1, 100))

    class TickingClock(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime(2026, 1, 1, tzinfo=UTC) + timedelta(minutes=next(ticks))

    clocks = []
    normalize = msm.normalize_market_state
    monkeypatch.setattr(msm, "datetime", TickingClock)
    monkeypatch.setattr(msm, "notify_market_closed", lambda *_: None)
    monkeypatch.setattr(
        msm, "normalize_market_state", lambda db, market_id, now=None: clocks.append(now) or normalize(db, market_id, now)
    )
    db = FakeSupabase([{"id": m, "status": "open", "close_at": "2025-12-31T00:00:00+00:00"} for m in ["m1", "m2"]])

    advance(db)

    assert len(clocks) == 2
    assert clocks[0] == clocks[1]


@pytest.mark.parametrize(
    ("status", "proposal", "votes", "vote_running", "expected"),
    [
        ("pending_review", None, 0, False, "denied"),
        ("open", None, 0, False, "closed"),
        ("pending_resolution", "YES", 0, False, "resolved"),
        ("pending_resolution", None, 3, False, "resolved"),
        ("pending_resolution", None, 0, False, "admin_review"),
        ("disputed", "YES", 3, False, "resolved"),
        ("disputed", "YES", 0, False, "admin_review"),
        ("disputed", "YES", 0, True, "disputed"),
    ],
)
def test_transition_targets_cover_every_status_a_due_market_reaches(
    monkeypatch, status, proposal, votes, vote_running, expected
):
    monkeypatch.setattr(msm, "notify_market_closed", lambda *_: None)
    monkeypatch.setattr(msm, "notify_market_denied", lambda *_: None)
    now = datetime.now(UTC)
    past = _iso(now - timedelta(minutes=1))
    db = FakeSupabase(
        [{"id": "m", "status": status, "proposed_outcome": proposal, "close_at": past,
          "dispute_deadline": past, "resolution_window_end": past, "review_notes": None}],
        disputes=[{"id": "d", "market_id": "m",
                   "voting_deadline": _iso(now + timedelta(hours=1)) if vote_running else past}],
        resolution_votes=[{"dispute_id": "d", "selected_outcome": "YES"}] * votes,
        community_votes=[{"market_id": "m", "selected_outcome": "YES"}] * votes,
    )

    (transition,) = transitions_matching(db.markets["m"], now)

    assert msm.normalize_market_state(db, "m", now=now)["status"] == expected
    assert expected in transition.targets | {status}


@pytest.mark.parametrize("status", ["closed", "resolved", "admin_review", "denied"])
def test_statuses_outside_the_table_never_have_a_due_transition(status):
    now = datetime.now(UTC)
    past = _iso(now - timedelta(days=1))
    market = {"status": status, "proposed_outcome": "YES", "close_at": past, "dispute_deadline": past,
              "resolution_window_end": past}

    assert msm.apply_transition_rules(market, now) == []
    assert transitions_matching(market, now) == []


class RowFilter:
    """Applies the query calls that due_filters makes to a single row."""

    def __init__(self):
        self.tests = []
        self._negate = False

    @property
    def not_(self):
        self._negate = True
        return self

    def _add(self, test):
        negate, self._negate = self._negate, False
        self.tests.append(lambda row: test(row) != negate)
        return self

    def eq(self, key, value):
        return self._add(lambda row: row.get(key) == value)

    def is_(self, key, _null):
        return self._add(lambda row: row.get(key) is None)

    def lte(self, key, value):
        # Like SQL, a null never satisfies the comparison.
        return self._add(lambda row: row.get(key) is not None
                         and msm.parse_timestamp(row[key]) <= msm.parse_timestamp(value))

    def matches(self, row):
        return all(test(row) for test in self.tests)


def transitions_matching(row, now):
    """The kinds of timed transition whose query finds this market."""
    return [
        transition for transition in msm.TIMED_TRANSITIONS
        if transition.narrow(RowFilter().eq("status", transition.source), _iso(now)).matches(row)
    ]


def test_transition_queries_find_exactly_the_markets_the_planner_finds_due():
    now = datetime.now(UTC)
    times = [None, _iso(now - timedelta(minutes=1)), _iso(now), _iso(now + timedelta(minutes=1))]
    due_rows = 0
    for status in ["pending_review", "open", "closed", "pending_resolution", "disputed", "resolved", "admin_review", "denied"]:
        for proposal, close_at, dispute_deadline, window_end in product([None, "YES"], times, times, times):
            row = {"status": status, "proposed_outcome": proposal, "close_at": close_at,
                   "dispute_deadline": dispute_deadline, "resolution_window_end": window_end}
            planned = bool(msm.apply_transition_rules(row, now))
            due_rows += planned
            # A disputed market's deadline is on its dispute, so every one is found.
            assert len(transitions_matching(row, now)) == (planned or status == "disputed"), row
    assert due_rows


def test_due_markets_reads_dispute_deadlines_once_for_the_batch():
    now = datetime.now(UTC)
    past, future = _iso(now - timedelta(minutes=1)), _iso(now + timedelta(hours=1))
    markets = [
        {"id": "vote-ended", "status": "disputed"},
        {"id": "vote-running", "status": "disputed"},
        {"id": "expired", "status": "open", "close_at": past},
        {"id": "live", "status": "open", "close_at": future},
    ]
    db = FakeSupabase(markets, disputes=[
        {"id": "d1", "market_id": "vote-ended", "voting_deadline": past},
        {"id": "d2", "market_id": "vote-running", "voting_deadline": future},
    ])
    tables = []
    table = db.table
    db.table = lambda name: tables.append(name) or table(name)

    assert [market["id"] for market in msm.due_markets(db, markets, now)] == ["vote-ended", "expired"]
    assert tables == ["disputes"]
    assert db.rpc_calls == []


@pytest.mark.parametrize(
    ("listed", "found"),
    [
        ({"open"}, {"open"}),
        ({"closed"}, {"open"}),
        ({"pending_review"}, {"review"}),
        ({"denied"}, {"review"}),
        ({"pending_resolution"}, {"proposal", "vote"}),
        ({"disputed"}, {"dispute"}),
        ({"resolved"}, {"proposal", "vote", "dispute"}),
        # A proposal nobody disputed resolves; it never reaches admin review.
        ({"admin_review"}, {"vote", "dispute"}),
        # No transition moves a market between public and private statuses,
        # so the default browse can page by database offset.
        ({"pending_review", "denied"}, set()),
    ],
)
def test_due_filters_find_only_markets_that_can_change_the_listing(listed, found):
    now = datetime.now(UTC)
    past = _iso(now - timedelta(minutes=1))
    due = {
        "review": {"status": "pending_review", "close_at": past},
        "open": {"status": "open", "close_at": past},
        "proposal": {"status": "pending_resolution", "proposed_outcome": "YES", "dispute_deadline": past},
        "vote": {"status": "pending_resolution", "resolution_window_end": past},
        "dispute": {"status": "disputed", "proposed_outcome": "YES", "dispute_deadline": past},
    }

    filters = msm.due_filters(listed, now)

    assert {name for name, row in due.items() if any(narrow(RowFilter()).matches(row) for narrow in filters)} == found


def test_community_majority_includes_votes_beyond_api_limit():
    now = datetime.now(UTC)
    db = FakeSupabase(
        [{"id": "m", "status": "pending_resolution", "resolution_window_end": _iso(now)}],
        community_votes=[{"market_id": "m", "selected_outcome": v} for v in ["YES", "NO"] * 500 + ["NO"]],
    )
    assert msm.normalize_market_state(db, "m", now=now)["resolved_outcome"] == "NO"


@pytest.mark.parametrize("market_type", ["binary", "multichoice"])
def test_close_notice_matches_the_closed_state_it_follows(monkeypatch, market_type):
    """Closing starts no vote and no dispute window; the notice names the creator's choices."""
    import notification_service

    sent: list[dict] = []
    monkeypatch.setattr(
        notification_service, "_create_market_notification", lambda **kwargs: sent.append(kwargs)
    )
    now = datetime.now(UTC)
    db = FakeSupabase(
        [
            {
                "id": "m",
                "title": "Will it rain?",
                "creator_id": "u1",
                "market_type": market_type,
                "status": "open",
                "close_at": _iso(now - timedelta(minutes=1)),
                # SQL may leave a legacy window behind; it must not start a vote.
                "resolution_window_end": _iso(now - timedelta(hours=1)),
            }
        ]
    )

    market = msm.normalize_market_state(db, "m", now=now)

    assert market["status"] == "closed"
    assert market.get("proposed_outcome") is None
    assert msm.apply_transition_rules(market, now + timedelta(days=2)) == []
    (notice,) = sent
    assert notice["notification_type"] == "market_closed"
    body = notice["body"]
    assert body.startswith('Betting closed for "Will it rain?".')
    assert "Propose YES or NO. The proposal becomes final after 24 hours if nobody files a concern." in body
    assert "Start a 24-hour community vote" in body
    assert ("72 hours" in body) == (market_type == "binary")

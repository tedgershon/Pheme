from __future__ import annotations

import sys
from copy import deepcopy
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest

# Make backend modules importable when tests run from repository root.
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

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
    db = FakeSupabase(markets=[{"id": "m", "creator_id": "creator"}])
    db._tables["bets"] = lambda: [{"market_id": "m", "user_id": "bettor"}]
    attempted = []

    def award(_name, params):
        attempted.append(params["p_user_id"])
        if len(attempted) == 1:
            raise RuntimeError("Award unavailable")
        return SimpleNamespace(execute=lambda: None)

    db.rpc = award
    msm._check_badges_for_market_participants(db, "m")
    assert set(attempted) == {"creator", "bettor"}
    assert "Badge check failed" in caplog.text


def test_normalization_reaches_expired_dispute_beyond_first_api_page(monkeypatch):
    now = datetime.now(UTC)
    markets = [
        {"id": f"m{i:04}", "status": "open", "close_at": _iso(now + timedelta(days=1))}
        for i in range(1000)
    ]
    markets[0]["close_at"] = _iso(now)
    markets.append({"id": "m1000", "status": "disputed"})
    db = FakeSupabase(markets, disputes=[{"id": "d", "market_id": "m1000", "voting_deadline": _iso(now)}])
    monkeypatch.setattr(msm, "notify_market_closed", lambda *_: None)

    msm.normalize_markets(db, now=now)

    assert db.markets["m0000"]["status"] == "closed"
    assert db.markets["m1000"]["status"] == "admin_review"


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

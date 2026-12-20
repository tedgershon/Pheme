from __future__ import annotations

import logging
from collections.abc import Callable, Collection, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from postgrest.exceptions import APIError

from database import Database
from notification_service import notify_market_closed, notify_market_denied

logger = logging.getLogger(__name__)

DISPUTE_VOTE_QUORUM = 3
COMMUNITY_VOTE_QUORUM = 3


@dataclass(frozen=True)
class TransitionRule:
    trigger: str
    requires_dispute_lookup: bool = False
    requires_community_tally: bool = False


def parse_timestamp(value: str | None) -> datetime | None:
    """Parse a PostgREST ``timestamptz`` value, which always carries an offset."""
    if value is None:
        return None
    parsed = datetime.fromisoformat(value)
    if parsed.tzinfo is None:
        raise ValueError(f"Timestamp without a time zone: {value!r}")
    return parsed


def _log_transition(market_id: str, from_status: str | None, to_status: str, trigger: str, now: datetime) -> None:
    logger.info(
        "market_state_transition market_id=%s from_status=%s to_status=%s trigger=%s timestamp=%s",
        market_id,
        from_status,
        to_status,
        trigger,
        now.isoformat(),
    )


def _check_badges_for_market_participants(supabase: Database, market_id: str) -> None:
    try:
        bets = supabase.table("bets").select("user_id").eq("market_id", market_id).execute()
        user_ids = {b["user_id"] for b in (bets.data or [])}
        market = supabase.table("markets").select("creator_id").eq("id", market_id).single().execute()
        if market.data:
            user_ids.add(market.data["creator_id"])
        for user_id in user_ids:
            try:
                supabase.rpc("check_and_award_badges", {"p_user_id": user_id}).execute()
            except Exception:
                logger.warning("Badge check failed for user %s", user_id, exc_info=True)
    except Exception:
        logger.warning("Failed to check badges for market %s participants", market_id, exc_info=True)


def apply_transition_rules(market_row: dict[str, Any], now: datetime) -> list[TransitionRule]:
    status = market_row.get("status")
    if status == "denied":
        return []

    rules: list[TransitionRule] = []

    if status == "pending_review":
        close_at = parse_timestamp(market_row.get("close_at"))
        if close_at and close_at <= now:
            rules.append(TransitionRule(trigger="pending_review_expired_auto_close"))

    elif status == "open":
        close_at = parse_timestamp(market_row.get("close_at"))
        if close_at and close_at <= now:
            rules.append(TransitionRule(trigger="close_at_elapsed"))

    elif status == "pending_resolution":
        dispute_deadline = parse_timestamp(market_row.get("dispute_deadline"))
        resolution_window_end = parse_timestamp(market_row.get("resolution_window_end"))
        if market_row.get("proposed_outcome") and dispute_deadline and dispute_deadline <= now:
            rules.append(TransitionRule(trigger="dispute_deadline_elapsed_finalize_creator"))
        elif (not market_row.get("proposed_outcome")) and resolution_window_end and resolution_window_end <= now:
            rules.append(TransitionRule(trigger="community_resolution_window_elapsed", requires_community_tally=True))

    elif status == "disputed":
        rules.append(TransitionRule(trigger="dispute_voting_deadline_check", requires_dispute_lookup=True))

    return rules


def _execute_close_transition(supabase: Database, market: dict[str, Any], now: datetime) -> dict[str, Any]:
    supabase.rpc("close_expired_market", {"p_market_id": market["id"]}).execute()
    market = supabase.table("markets").select("*").eq("id", market["id"]).single().execute().data
    _log_transition(market["id"], "open", "closed", "close_at_elapsed", now)

    notify_market_closed(supabase, market)

    return market


def _execute_pending_review_expired_auto_close_transition(
    supabase: Database,
    market: dict[str, Any],
    now: datetime,
) -> dict[str, Any]:
    supabase.rpc("expire_market_proposal", {"p_market_id": market["id"]}).execute()
    market = supabase.table("markets").select("*").eq("id", market["id"]).single().execute().data
    _log_transition(
        market["id"],
        "pending_review",
        "denied",
        "pending_review_close_at_elapsed_auto_close",
        now,
    )

    notify_market_denied(supabase, market, market["review_notes"])
    return market


def _execute_finalize_creator_transition(supabase: Database, market: dict[str, Any], now: datetime) -> dict[str, Any]:
    from_status = market.get("status")
    outcome = market.get("proposed_outcome")
    supabase.rpc(
        "finalize_resolution",
        {
            "p_market_id": market["id"],
            "p_outcome": outcome,
        },
    ).execute()
    market["status"] = "resolved"
    market["resolved_outcome"] = outcome
    _check_badges_for_market_participants(supabase, market["id"])
    _log_transition(market["id"], from_status, "resolved", "dispute_deadline_elapsed_finalize_creator", now)
    return market


def _vote_counts(supabase: Database, table: str, key: str, value: str) -> tuple[int, int]:
    # The closed vote is immutable. Exact counts include votes beyond PostgREST's row limit.
    def count(outcome: str) -> int:
        result = (
            supabase.table(table).select("id", count="exact", head=True)
            .eq(key, value).eq("selected_outcome", outcome).execute()
        )
        return result.count

    return count("YES"), count("NO")


def _execute_disputed_tally_transition(supabase: Database, market: dict[str, Any], now: datetime) -> dict[str, Any]:
    dispute = (
        supabase.table("disputes")
        .select("id, voting_deadline")
        .eq("market_id", market["id"])
        .single()
        .execute()
    )
    voting_deadline = parse_timestamp(dispute.data.get("voting_deadline"))
    if not voting_deadline or voting_deadline > now:
        return market

    yes_count, no_count = _vote_counts(supabase, "resolution_votes", "dispute_id", dispute.data["id"])
    total = yes_count + no_count

    if total >= DISPUTE_VOTE_QUORUM and yes_count != no_count:
        winning = "YES" if yes_count > no_count else "NO"
        supabase.rpc(
            "finalize_resolution",
            {
                "p_market_id": market["id"],
                "p_outcome": winning,
            },
        ).execute()
        market["status"] = "resolved"
        market["resolved_outcome"] = winning
        _check_badges_for_market_participants(supabase, market["id"])
        _log_transition(market["id"], "disputed", "resolved", "dispute_voting_deadline_elapsed", now)
    else:
        supabase.rpc("escalate_to_admin_review", {"p_market_id": market["id"]}).execute()
        market["status"] = "admin_review"
        _log_transition(market["id"], "disputed", "admin_review", "dispute_voting_deadline_elapsed", now)

    return market


def _execute_community_tally_transition(supabase: Database, market: dict[str, Any], now: datetime) -> dict[str, Any]:
    yes_votes, no_votes = _vote_counts(supabase, "community_votes", "market_id", market["id"])
    total_votes = yes_votes + no_votes

    if total_votes >= COMMUNITY_VOTE_QUORUM and yes_votes != no_votes:
        winning = "YES" if yes_votes > no_votes else "NO"
        supabase.rpc(
            "finalize_resolution",
            {
                "p_market_id": market["id"],
                "p_outcome": winning,
            },
        ).execute()
        market["status"] = "resolved"
        market["resolved_outcome"] = winning

        _check_badges_for_market_participants(supabase, market["id"])
        _log_transition(market["id"], "pending_resolution", "resolved", "community_resolution_window_elapsed", now)
    else:
        supabase.rpc("escalate_to_admin_review", {"p_market_id": market["id"]}).execute()
        market["status"] = "admin_review"
        _log_transition(market["id"], "pending_resolution", "admin_review", "community_resolution_window_elapsed", now)

    return market


_TRANSITIONS = {
    "pending_review_expired_auto_close": _execute_pending_review_expired_auto_close_transition,
    "close_at_elapsed": _execute_close_transition,
    "dispute_deadline_elapsed_finalize_creator": _execute_finalize_creator_transition,
    "dispute_voting_deadline_check": _execute_disputed_tally_transition,
    "community_resolution_window_elapsed": _execute_community_tally_transition,
}


def normalize_market_state(
    supabase: Database,
    market_id: str,
    now: datetime | None = None,
) -> dict[str, Any] | None:
    try:
        market = supabase.table("markets").select("*").eq("id", market_id).single().execute().data
    except APIError as exc:
        if exc.code == "PGRST116":
            return None
        raise
    if not market:
        return None

    effective_now = now or datetime.now(tz=UTC)
    rules = apply_transition_rules(market, effective_now)

    for rule in rules:
        status_before = market["status"]
        try:
            market = _TRANSITIONS[rule.trigger](supabase, market, effective_now)
        except APIError:
            # Each transition re-checks its precondition under a row lock. When a
            # concurrent request applied it first, the market has already moved on.
            current = supabase.table("markets").select("*").eq("id", market_id).single().execute().data
            if current["status"] == status_before:
                raise
            market = current

    return supabase.table("markets").select("*").eq("id", market_id).single().execute().data


@dataclass(frozen=True)
class TimedTransition:
    """One kind of timed transition, as a markets query and where it can lead.

    ``narrow`` adds the filters that find the markets whose transition may be
    due at a time. ``apply_transition_rules`` decides when one is due and the
    executors pick the target (a disputed market whose vote is still running
    stays disputed).
    """

    source: str
    targets: frozenset[str]
    narrow: Callable[[Any, str], Any]


TIMED_TRANSITIONS = (
    TimedTransition("pending_review", frozenset({"denied"}), lambda query, at: query.lte("close_at", at)),
    TimedTransition("open", frozenset({"closed"}), lambda query, at: query.lte("close_at", at)),
    # A proposal nobody disputed resolves to its outcome. Only a vote can escalate.
    TimedTransition(
        "pending_resolution", frozenset({"resolved"}),
        lambda query, at: query.not_.is_("proposed_outcome", "null").lte("dispute_deadline", at),
    ),
    TimedTransition(
        "pending_resolution", frozenset({"resolved", "admin_review"}),
        lambda query, at: query.is_("proposed_outcome", "null").lte("resolution_window_end", at),
    ),
    # The vote deadline is on the dispute, so every disputed market is a candidate.
    TimedTransition("disputed", frozenset({"resolved", "admin_review"}), lambda query, at: query),
)

# IDs per lookup: PostgREST returns at most 1,000 rows, and every ID lengthens
# the request URL.
ID_BATCH_SIZE = 100


def due_filters(listed: Collection[str], now: datetime) -> list[Callable[[Any], Any]]:
    """Filters for a markets query that together find every market whose
    transition may be due at ``now`` and can move it into or out of a listing
    of the ``listed`` statuses; apply each to a fresh query.

    A superset for ``due_markets`` to decide: every disputed market matches.
    Empty when no timed transition can change which markets are listed.
    """
    at = now.isoformat()

    def build(transition: TimedTransition) -> Callable[[Any], Any]:
        return lambda query: transition.narrow(query.eq("status", transition.source), at)

    return [
        build(transition)
        for transition in TIMED_TRANSITIONS
        if any((transition.source in listed) != (target in listed) for target in transition.targets)
    ]


def due_markets(supabase: Database, markets: Sequence[dict[str, Any]], now: datetime) -> list[dict[str, Any]]:
    """The markets with a transition due at ``now``, in the order given.

    Read-only planning with ``apply_transition_rules``, except that a disputed
    market is due only once its vote has ended: those deadlines are read for a
    batch of markets at once rather than per market.
    """
    planned = [(market, apply_transition_rules(market, now)) for market in markets]
    lookups = [market["id"] for market, rules in planned if any(rule.requires_dispute_lookup for rule in rules)]
    vote_ended: set[str] = set()
    for start in range(0, len(lookups), ID_BATCH_SIZE):
        disputes = (
            supabase.table("disputes").select("market_id, voting_deadline")
            .in_("market_id", lookups[start:start + ID_BATCH_SIZE]).execute().data or []
        )
        vote_ended.update(
            dispute["market_id"] for dispute in disputes
            if (deadline := parse_timestamp(dispute.get("voting_deadline"))) and deadline <= now
        )
    return [
        market for market, rules in planned
        if rules and (market["id"] in vote_ended or not any(rule.requires_dispute_lookup for rule in rules))
    ]


def advance_market_rows(supabase: Database, markets: Sequence[dict[str, Any]], now: datetime) -> list[dict[str, Any]]:
    """Apply due transitions to market rows already read and return the current rows.

    Order is kept and a market that no longer exists is left out. Only due
    markets go through ``normalize_market_state``, which can close or deny a
    market, settle it (moving coins) or escalate it to admin review.
    """
    due = {market["id"] for market in due_markets(supabase, markets, now)}
    current = []
    for market in markets:
        if market["id"] in due:
            market = normalize_market_state(supabase, market["id"], now=now)
        if market is not None:
            current.append(market)
    return current


def advance_selected_markets(
    supabase: Database,
    market_ids: Sequence[str],
    now: datetime | None = None,
) -> list[dict[str, Any]]:
    """Apply due transitions to the named markets only and return their current rows.

    Rows come back in request order: an ID named twice appears twice, and an ID
    with no market is left out. Each market is advanced at most once, all with
    one clock. An empty selection returns [] without a database call; it never
    falls back to ``advance_all_due_markets``.
    """
    unique_ids = list(dict.fromkeys(market_ids))
    if not unique_ids:
        return []

    effective_now = now or datetime.now(tz=UTC)
    current: dict[str, dict[str, Any]] = {}
    for start in range(0, len(unique_ids), ID_BATCH_SIZE):
        batch = unique_ids[start:start + ID_BATCH_SIZE]
        rows = supabase.table("markets").select("*").in_("id", batch).execute().data or []
        current.update((market["id"], market) for market in advance_market_rows(supabase, rows, effective_now))
    return [current[market_id] for market_id in market_ids if market_id in current]


def _transition_candidate_pages(supabase: Database):
    # A transition removes its market from this result set. Page by primary
    # key, so processing one page cannot shift the next one past an offset.
    after_id = None
    while True:
        query = (
            supabase.table("markets")
            .select("*")
            .in_("status", sorted({transition.source for transition in TIMED_TRANSITIONS}))
            .order("id")
            .limit(1000)
        )
        if after_id is not None:
            query = query.gt("id", after_id)
        page = query.execute().data
        if not page:
            return
        yield page
        after_id = page[-1]["id"]


def advance_all_due_markets(supabase: Database, now: datetime | None = None) -> None:
    """Apply every due transition in the database, for listings that must not lag.

    The intentional global pass: it can close, deny, settle or escalate any
    market. Callers read their listing afterwards, so nothing is returned; the
    scan holds one page of candidates at a time, with one clock for the pass.
    """
    effective_now = now or datetime.now(tz=UTC)
    for page in _transition_candidate_pages(supabase):
        for market in due_markets(supabase, page, effective_now):
            normalize_market_state(supabase, market["id"], now=effective_now)

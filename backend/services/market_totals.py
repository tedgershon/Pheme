"""Complete vote and bettor counts for markets.

PostgREST returns at most 1,000 rows per request (``max_rows`` in
``supabase/config.toml``), so a total counted from returned rows can miss some.
These read ``market_tallies``, which counts every row in SQL.
"""

from __future__ import annotations

from typing import Any, Literal

from database import Database

# The public vote lists are feeds of at most this many votes, oldest first.
VOTE_FEED_LIMIT = 1000

# Each vote's table, as market_tallies names its counts.
VoteKind = Literal["community_votes", "dispute_votes"]
_VOTE_TABLES: dict[VoteKind, str] = {
    "community_votes": "community_votes",
    "dispute_votes": "resolution_votes",
}


def market_tallies(db: Database, market_ids: list[str]) -> dict[str, dict[str, Any]]:
    """Votes by outcome and distinct bettors, by market ID, for at most one page of markets."""
    return db.rpc("market_tallies", {"p_market_ids": market_ids}).execute().data


def caller_vote_tally(anon: Database, caller: Database, market_id: str, kind: VoteKind, user: dict | None) -> dict:
    """One market's complete tally, with the signed-in caller's own vote."""
    # One market, so take its only entry: the key is the canonical spelling of the ID.
    (tally,) = market_tallies(anon, [market_id]).values()
    vote = None
    if user is not None:
        rows = (
            caller.table(_VOTE_TABLES[kind]).select("selected_outcome")
            .eq("market_id", market_id).eq("voter_id", user["id"]).limit(1).execute().data
        )
        vote = rows[0]["selected_outcome"] if rows else None
    return {**tally[kind], "vote": vote}

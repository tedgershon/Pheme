"""Complete vote and bettor counts for markets.

PostgREST returns at most 1,000 rows per request (``max_rows`` in
``supabase/config.toml``), so a total counted from returned rows can miss some.
These read SQL functions that count every row.
"""

from __future__ import annotations

from typing import Any, Literal
from uuid import UUID

from database import Database

# The public vote lists are feeds of at most this many votes, oldest first.
VOTE_FEED_LIMIT = 1000

# The two vote tracks, as the SQL functions name their counts.
VoteKind = Literal["community_votes", "dispute_votes"]


def market_tallies(db: Database, market_ids: list[str]) -> dict[str, dict[str, Any]]:
    """Votes by outcome and distinct bettors, by market ID, for at most one page of markets."""
    return db.rpc("market_tallies", {"p_market_ids": market_ids}).execute().data


def caller_vote_tally(caller: Database, market_id: UUID, kind: VoteKind) -> dict:
    """One market's complete tally, with the caller's own vote (None for a guest).

    One call reads both, so a vote cast meanwhile is in the count and in
    ``vote``, or in neither. SQL takes the voter from the caller's token.
    """
    return caller.rpc("caller_vote_tallies", {"p_market_id": str(market_id)}).execute().data[kind]

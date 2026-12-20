from typing import Annotated

from fastapi import APIRouter, Depends
from postgrest.exceptions import APIError

from dependencies import (
    AnonymousDatabase,
    CallerDatabase,
    ServiceDatabase,
    get_current_user,
    get_current_user_optional,
)
from observability import AppError, ErrorCode
from schemas.dispute import CallerVoteTally, CastVoteRequest
from schemas.errors import error_responses
from services.market_state_machine import (
    advance_all_due_markets,
    normalize_market_state,
)
from services.market_totals import VOTE_FEED_LIMIT, caller_vote_tally

router = APIRouter(prefix="/api/markets", tags=["resolution"])
RESOLUTION_LIST_LIMIT = 1000


@router.get("/resolutions")
def list_resolution_markets(
    anon: AnonymousDatabase,
    service: ServiceDatabase,
    _current_user: Annotated[dict | None, Depends(get_current_user_optional)],
):
    """Markets in community resolution or dispute, newest first: at most 1,000 of each."""
    # The lists below are not paged, so every due market moves on first.
    advance_all_due_markets(service)

    community_result = (
        anon.table("markets")
        .select("*")
        .eq("status", "pending_resolution")
        .order("created_at", desc=True)
        .order("id")
        .limit(RESOLUTION_LIST_LIMIT)
        .execute()
    )

    disputed_result = (
        anon.table("markets")
        .select("*")
        .eq("status", "disputed")
        .order("created_at", desc=True)
        .order("id")
        .limit(RESOLUTION_LIST_LIMIT)
        .execute()
    )
    disputed_markets = disputed_result.data or []
    enriched_disputed: list[dict] = []
    if disputed_markets:
        market_ids = [m["id"] for m in disputed_markets]
        disputes_result = (
            anon.table("disputes")
            .select("market_id, voting_deadline")
            .in_("market_id", market_ids)
            .execute()
        )
        deadline_by_market = {
            d["market_id"]: d["voting_deadline"] for d in (disputes_result.data or [])
        }
        for market in disputed_markets:
            deadline = deadline_by_market.get(market["id"])
            market["voting_ends_at"] = deadline
            enriched_disputed.append(market)

    return (community_result.data or []) + enriched_disputed


@router.post("/{market_id}/community-vote", responses=error_responses(400, 401, 403, 404, 409))
def cast_community_vote(
    market_id: str,
    body: CastVoteRequest,
    current_user: Annotated[dict, Depends(get_current_user)],
    service: ServiceDatabase,
):
    """Cast a community resolution vote during the 24h resolution window."""
    market = normalize_market_state(service, market_id)
    if not market:
        raise AppError(404, ErrorCode.MARKET_NOT_FOUND, "Market not found.")
    if market.get("status") != "pending_resolution" or market.get("proposed_outcome") is not None:
        raise AppError(400, ErrorCode.MARKET_NOT_PENDING_RESOLUTION, "Market is not in its resolution period.")

    try:
        result = service.rpc("cast_community_vote", {
            "p_market_id": market_id,
            "p_voter_id": current_user["id"],
            "p_vote": body.vote,
        }).execute()
        return result.data
    except APIError as e:
        msg = e.message.lower() if e.code == "P0001" else ""
        extras = {"market_id": market_id, "vote": body.vote}
        if "not in the resolution" in msg:
            raise AppError(
                400,
                ErrorCode.MARKET_NOT_PENDING_RESOLUTION,
                'Market is not in its resolution period.',
                original=e,
                extras=extras,
            ) from e
        if "expired" in msg:
            raise AppError(
                409,
                ErrorCode.RESOLUTION_WINDOW_EXPIRED,
                'The resolution window has expired.',
                original=e,
                extras=extras,
            ) from e
        if e.code == "23505" or "unique" in msg or "duplicate" in msg:
            raise AppError(
                409,
                ErrorCode.COMMUNITY_VOTE_DUPLICATE,
                "You have already voted on this market's resolution.",
                original=e,
                extras=extras,
            ) from e
        if "creator" in msg:
            raise AppError(
                403,
                ErrorCode.COMMUNITY_VOTE_CREATOR_RESTRICTED,
                'Market creators cannot cast community votes on their own market.',
                original=e,
                extras=extras,
            ) from e
        raise AppError(500, ErrorCode.INTERNAL_ERROR, "Failed to cast vote.", original=e, extras=extras) from e


@router.get("/{market_id}/community-votes")
def list_community_votes(
    market_id: str,
    anon: AnonymousDatabase,
    _current_user: Annotated[dict | None, Depends(get_current_user_optional)],
):
    """A market's community votes, oldest first: at most the first 1,000.

    A feed, not a count. ``/community-votes/tally`` counts every vote.
    """
    try:
        result = (
            anon.table("community_votes")
            .select("*")
            .eq("market_id", market_id)
            .order("created_at")
            .order("id")
            .limit(VOTE_FEED_LIMIT)
            .execute()
        )
    except Exception as exc:
        raise AppError(
            500,
            ErrorCode.INTERNAL_ERROR,
            'Failed to load community votes.',
            original=exc,
            extras={'market_id': market_id},
        ) from exc
    return result.data or []


@router.get("/{market_id}/community-votes/tally", response_model=CallerVoteTally)
def get_community_vote_tally(
    market_id: str,
    anon: AnonymousDatabase,
    caller: CallerDatabase,
    current_user: Annotated[dict | None, Depends(get_current_user_optional)],
):
    """Every community vote on a market, counted by outcome, and the caller's own vote."""
    try:
        return caller_vote_tally(anon, caller, market_id, "community_votes", current_user)
    except APIError as exc:
        raise AppError(
            500,
            ErrorCode.INTERNAL_ERROR,
            'Failed to load community votes.',
            original=exc,
            extras={'market_id': market_id},
        ) from exc

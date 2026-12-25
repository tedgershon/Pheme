import logging
from typing import Annotated

from fastapi import APIRouter, Depends, Query, status
from postgrest.exceptions import APIError

from database import Database
from dependencies import (
    AnonymousDatabase,
    ServiceDatabase,
    get_current_user,
    get_current_user_optional,
)
from observability import AppError, ErrorCode
from rpc_errors import rpc_reason
from schemas.bet import (
    BetResponse,
    PlaceBetRequest,
    PlaceBetResponse,
    PlaceMultichoiceBetRequest,
)
from schemas.errors import error_responses

logger = logging.getLogger(__name__)


def _check_badges_safe(service: Database, user_id: str) -> None:
    """Fire-and-forget badge check; never let it break the main flow."""
    try:
        service.rpc("check_and_award_badges", {"p_user_id": user_id}).execute()
    except Exception:
        logger.warning("Badge check failed for user %s", user_id, exc_info=True)

router = APIRouter(prefix="/api/markets", tags=["bets"])


@router.post(
    "/{market_id}/bets",
    responses=error_responses(400, 401, 403, 404, 409),
    response_model=PlaceBetResponse,
    status_code=status.HTTP_201_CREATED,
)
def place_bet(
    market_id: str,
    body: PlaceBetRequest,
    current_user: Annotated[dict, Depends(get_current_user)],
    service: ServiceDatabase,
):
    """
    Place a YES or NO bet on a market.

    Uses a PostgreSQL function (place_bet) that atomically validates the
    user's balance, checks that the market is open, deducts the balance,
    updates the pool, and records both the bet and the transaction.
    """
    try:
        result = service.rpc(
            "place_bet",
            {
                "p_user_id": current_user["id"],
                "p_market_id": market_id,
                "p_side": body.side,
                "p_amount": body.amount,
            },
        ).execute()
    except APIError as exc:
        # Map the reason place_bet attached (supabase/migrations/
        # 20261219000000_bet_error_reasons.sql), never its message: wording is
        # diagnostic. A refusal without a known reason stays an internal failure.
        reason = rpc_reason(exc)
        if reason == "bet.market_not_binary":
            raise AppError(400, ErrorCode.MULTICHOICE_DISABLED, "Only binary YES/NO markets are supported.") from exc
        if reason == "bet.creator_restricted":
            raise AppError(
                status.HTTP_403_FORBIDDEN,
                ErrorCode.BET_CREATOR_RESTRICTED,
                'You cannot bet on a market you created.',
                original=exc,
                extras={'market_id': market_id},
            ) from exc
        if reason == "bet.insufficient_balance":
            raise AppError(
                status.HTTP_409_CONFLICT,
                ErrorCode.BET_INSUFFICIENT_BALANCE,
                'Insufficient Tartan Coin balance.',
                original=exc,
                extras={'market_id': market_id},
            ) from exc
        if reason == "bet.market_closed":
            raise AppError(
                409,
                ErrorCode.MARKET_CLOSE_DATE_PASSED,
                'Market close date has passed.',
                original=exc,
                extras={'market_id': market_id},
            ) from exc
        if reason == "bet.market_not_open":
            raise AppError(
                status.HTTP_409_CONFLICT,
                ErrorCode.MARKET_NOT_OPEN,
                'Market is not open for betting.',
                original=exc,
                extras={'market_id': market_id},
            ) from exc
        if reason == "bet.invalid_amount":
            raise AppError(
                400,
                ErrorCode.BET_INVALID_AMOUNT,
                'Bet amount must be positive.',
                original=exc,
                extras={'market_id': market_id},
            ) from exc
        if reason in ("bet.market_not_found", "bet.user_not_found"):
            raise AppError(
                status.HTTP_404_NOT_FOUND,
                ErrorCode.NOT_FOUND,
                'Market or user not found.',
                original=exc,
                extras={'market_id': market_id},
            ) from exc
        # Includes bet.invalid_side, which the request schema makes unreachable.
        raise AppError(
            status.HTTP_500_INTERNAL_SERVER_ERROR,
            ErrorCode.INTERNAL_ERROR,
            'Failed to place bet.',
            original=exc,
            extras={'market_id': market_id, 'reason': reason},
        ) from exc

    _check_badges_safe(service, current_user["id"])

    return result.data


@router.post(
    "/{market_id}/bets/option",
    status_code=status.HTTP_400_BAD_REQUEST,
    responses=error_responses(400, 401),
)
async def place_multichoice_bet(
    market_id: str,
    body: PlaceMultichoiceBetRequest,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    raise AppError(400, ErrorCode.MULTICHOICE_DISABLED, "Only binary YES/NO markets are supported.")


@router.get("/{market_id}/bets", response_model=list[BetResponse])
def list_bets_for_market(
    market_id: str,
    limit: int = Query(50, ge=1, le=500),
    offset: int = Query(0, ge=0),
    *,
    anon: AnonymousDatabase,
    _current_user: Annotated[dict | None, Depends(get_current_user_optional)],
):
    """List recent bets for a market (activity feed)."""
    result = (
        anon.table("bets")
        .select("*")
        .eq("market_id", market_id)
        .order("created_at", desc=True)
        .order("id", desc=True)
        .range(offset, offset + limit - 1)
        .execute()
    )

    return result.data or []

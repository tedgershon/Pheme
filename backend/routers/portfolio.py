from typing import Annotated

from fastapi import APIRouter, Depends, Query
from supabase import Client

from dependencies import (
    get_current_user,
    get_supabase_client,
    get_supabase_service_client,
    get_user_token,
    user_auth,
)
from schemas.bet import PortfolioBetResponse
from schemas.errors import error_responses
from schemas.market import MarketResponse
from schemas.transaction import TransactionResponse
from schemas.user import WinStreakResponse

router = APIRouter(prefix="/api", tags=["portfolio"], responses=error_responses(400, 401))

PORTFOLIO_PAGE_SIZE = 1000


@router.get("/portfolio/proposed-markets", response_model=list[MarketResponse])
async def get_my_proposed_markets(
    current_user: Annotated[dict, Depends(get_current_user)],
    supabase: Annotated[Client, Depends(get_supabase_client)],
    token: str | None = Depends(get_user_token),
):
    """The caller's pending or denied proposals, newest first, for every role."""
    with user_auth(supabase, token):
        result = (
            supabase.table("markets")
            .select("*")
            .eq("creator_id", current_user["id"])
            .in_("status", ["pending_review", "denied"])
            .order("created_at", desc=True)
            .execute()
        )
    return result.data or []


@router.get("/portfolio/win-streak", response_model=WinStreakResponse)
async def get_my_win_streak(
    current_user: Annotated[dict, Depends(get_current_user)],
    supabase: Annotated[Client, Depends(get_supabase_service_client)],
):
    """The caller's current and longest win streaks; both are zero without a win."""
    return supabase.rpc("get_user_win_streak", {"p_user_id": current_user["id"]}).execute().data


@router.get("/portfolio", response_model=list[PortfolioBetResponse])
async def get_portfolio(
    current_user: Annotated[dict, Depends(get_current_user)],
    supabase: Annotated[Client, Depends(get_supabase_client)],
    token: str | None = Depends(get_user_token),
):
    """Get the authenticated user's positions across all markets."""
    positions = []
    total = None
    with user_auth(supabase, token):
        while True:
            start = len(positions)
            result = (
                supabase.table("bets")
                .select("*, markets(slug,title,status)", count="exact" if total is None else None)
                .eq("user_id", current_user["id"])
                .order("created_at", desc=True)
                .order("id", desc=True)
                .range(start, start + PORTFOLIO_PAGE_SIZE - 1)
                .execute()
            )
            bets = result.data or []
            if total is None:
                total = result.count
            for bet in bets:
                market = bet.get("markets") or {}
                positions.append({
                    **bet,
                    "market_slug": market.get("slug"),
                    "market_title": market.get("title"),
                    "market_status": market.get("status"),
                })
            if not bets or len(positions) >= total:
                return positions


@router.get("/transactions", response_model=list[TransactionResponse])
async def get_transactions(
    limit: int = Query(50, ge=1, le=100),
    offset: int = Query(0, ge=0),
    *,
    current_user: Annotated[dict, Depends(get_current_user)],
    supabase: Annotated[Client, Depends(get_supabase_client)],
    token: str | None = Depends(get_user_token),
):
    """Get the authenticated user's transaction history, newest first."""
    with user_auth(supabase, token):
        result = (
            supabase.table("transactions")
            .select("*")
            .eq("user_id", current_user["id"])
            .order("created_at", desc=True)
            .range(offset, offset + limit - 1)
            .execute()
        )

    return result.data or []

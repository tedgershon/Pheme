from datetime import UTC, date, datetime, time, timedelta
from typing import Annotated
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, Query
from supabase import Client

from dependencies import (
    get_current_user,
    get_supabase_client,
    get_supabase_service_client,
    get_user_token,
    user_auth,
)
from observability import AppError, ErrorCode
from schemas.bet import PortfolioBetResponse
from schemas.errors import error_responses
from schemas.market import MarketResponse
from schemas.transaction import (
    CLAIM_TRANSACTION_TYPES,
    MARKET_TRANSACTION_TYPES,
    TransactionCategory,
    TransactionResponse,
)
from schemas.user import WinStreakResponse

router = APIRouter(prefix="/api", tags=["portfolio"], responses=error_responses(400, 401))

PORTFOLIO_PAGE_SIZE = 1000
EASTERN_TZ = ZoneInfo("America/New_York")

# Everything the Positions filters and sorts read, so the page never depends on
# the market being in a public listing.
POSITION_MARKET_COLUMNS = (
    "id,slug,title,status,created_at,close_at,categories,market_type,"
    "yes_pool_total,no_pool_total,options:market_options(*)"
)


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
                .select(f"*, markets({POSITION_MARKET_COLUMNS})", count="exact" if total is None else None)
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
                    "market": market or None,
                    "market_slug": market.get("slug"),
                    "market_title": market.get("title"),
                    "market_status": market.get("status"),
                })
            if not bets or len(positions) >= total:
                return positions


def _eastern_midnight(day: date) -> str:
    """The instant ``day`` starts in New York, as a UTC timestamp."""
    return datetime.combine(day, time.min, EASTERN_TZ).astimezone(UTC).isoformat()


@router.get("/transactions", response_model=list[TransactionResponse])
async def get_transactions(
    limit: int = Query(50, ge=1, le=100),
    offset: int = Query(0, ge=0),
    category: TransactionCategory | None = None,
    start_date: date | None = None,
    end_date: date | None = None,
    *,
    current_user: Annotated[dict, Depends(get_current_user)],
    supabase: Annotated[Client, Depends(get_supabase_client)],
    token: str | None = Depends(get_user_token),
):
    """Get the authenticated user's transaction history, newest first.

    The filters apply to the whole ledger before ``limit`` and ``offset``. Both
    dates are whole days in New York, included in the range; either may be
    sent alone.
    """
    if start_date and end_date and end_date < start_date:
        raise AppError(
            400,
            ErrorCode.VALIDATION_FAILED,
            "The end date must be on or after the start date.",
        )

    with user_auth(supabase, token):
        query = (
            supabase.table("transactions")
            .select("*, markets(title)")
            .eq("user_id", current_user["id"])
        )
        if category is TransactionCategory.CLAIMS:
            query = query.in_("transaction_type", [t.value for t in CLAIM_TRANSACTION_TYPES])
        elif category is TransactionCategory.MARKETS:
            query = query.in_("transaction_type", [t.value for t in MARKET_TRANSACTION_TYPES])
        elif category is TransactionCategory.OTHER:
            named = (*CLAIM_TRANSACTION_TYPES, *MARKET_TRANSACTION_TYPES)
            query = query.not_.in_("transaction_type", [t.value for t in named])
        if start_date:
            query = query.gte("created_at", _eastern_midnight(start_date))
        # No day follows date.max, so it is no bound at all.
        if end_date and end_date < date.max:
            query = query.lt("created_at", _eastern_midnight(end_date + timedelta(days=1)))
        result = (
            query.order("created_at", desc=True)
            .order("id", desc=True)
            .range(offset, offset + limit - 1)
            .execute()
        )

    return [
        {**row, "market_title": (row.get("markets") or {}).get("title")}
        for row in result.data or []
    ]

from datetime import UTC, datetime, timedelta
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query
from pydantic import AfterValidator
from supabase import Client

from dependencies import get_current_user_optional, get_supabase_client
from schemas.market import validate_topic_category
from schemas.user import (
    ClimberEntry,
    LeaderboardEntry,
    PointsLeaderboardEntry,
    WeeklyLeaderboardResponse,
    WinStreakEntry,
)
from services.leaderboard_badges import with_display_badges

router = APIRouter(prefix="/api", tags=["leaderboard"])

# A ranking can be limited to one topic category.
TopicCategory = Annotated[str, AfterValidator(validate_topic_category)] | None


@router.get("/leaderboard", response_model=list[LeaderboardEntry])
async def get_leaderboard(
    limit: int = Query(25, ge=1, le=100),
    *,
    supabase: Annotated[Client, Depends(get_supabase_client)],
    _current_user: Annotated[dict | None, Depends(get_current_user_optional)],
):
    """Top users ranked by net worth (balance + open stakes on unresolved markets)."""
    result = supabase.rpc(
        "get_networth_leaderboard",
        {"p_limit": limit},
    ).execute()

    return result.data or []


def _get_gains_leaderboard(supabase: Client, since_iso: str | None, limit: int) -> list[dict]:
    """Query net gains via the get_gains_leaderboard RPC.

    Aggregation + top-N + profile join happens in Postgres; we just return
    the rows as-is. See migration 054_fn_leaderboard_and_stats.sql.
    """
    result = supabase.rpc(
        "get_gains_leaderboard",
        {"p_since": since_iso, "p_limit": limit},
    ).execute()
    return result.data or []


@router.get("/leaderboard/weekly", response_model=WeeklyLeaderboardResponse)
async def get_weekly_leaderboard(
    limit: int = Query(10, ge=1, le=50),
    *,
    supabase: Annotated[Client, Depends(get_supabase_client)],
    _current_user: Annotated[dict | None, Depends(get_current_user_optional)],
):
    """Top users by rolling 7-day gains from bets."""
    now = datetime.now(tz=UTC)
    seven_days_ago = (now - timedelta(days=7)).isoformat()
    thirty_days_ago = (now - timedelta(days=30)).isoformat()

    result = _get_gains_leaderboard(supabase, seven_days_ago, limit)
    if len(result) >= 5:
        return {"period": "7d", "entries": result}

    result = _get_gains_leaderboard(supabase, thirty_days_ago, limit)
    if len(result) >= 5:
        return {"period": "30d", "entries": result}

    result = _get_gains_leaderboard(supabase, None, limit)
    return {"period": "all_time", "entries": result}


@router.get("/leaderboard/points", response_model=list[PointsLeaderboardEntry])
async def get_points_leaderboard(
    period: Literal["daily", "weekly", "monthly", "all_time"] = "all_time",
    category: TopicCategory = None,
    limit: int = Query(25, ge=1, le=100),
    *,
    supabase: Annotated[Client, Depends(get_supabase_client)],
    _current_user: Annotated[dict | None, Depends(get_current_user_optional)],
):
    """Users ranked by net profit from bets on markets resolved in the period.

    Periods are the current calendar day, week (from Monday) or month in Eastern
    time. Without a category every resolved market counts once.
    """
    result = supabase.rpc(
        "get_points_leaderboard",
        {"p_period": period, "p_category": category, "p_limit": limit},
    ).execute()
    return with_display_badges(supabase, result.data or [])


@router.get("/leaderboard/climbers", response_model=list[ClimberEntry])
async def get_top_climbers(
    period: Literal["daily", "weekly", "monthly"] = "weekly",
    category: TopicCategory = None,
    limit: int = Query(25, ge=1, le=100),
    *,
    supabase: Annotated[Client, Depends(get_supabase_client)],
    _current_user: Annotated[dict | None, Depends(get_current_user_optional)],
):
    """Users who gained places on the cumulative points ranking in this period.

    Ranks at the start of the current day, week or month (Eastern time) are
    compared with ranks now. Users with no rank at the start are left out.
    """
    result = supabase.rpc(
        "get_top_climbers",
        {"p_period": period, "p_category": category, "p_limit": limit},
    ).execute()
    return with_display_badges(supabase, result.data or [])


@router.get("/leaderboard/win-streaks", response_model=list[WinStreakEntry])
async def get_win_streak_leaderboard(
    limit: int = Query(25, ge=1, le=100),
    *,
    supabase: Annotated[Client, Depends(get_supabase_client)],
    _current_user: Annotated[dict | None, Depends(get_current_user_optional)],
):
    """Users with a running win streak, longest current streak first."""
    result = supabase.rpc("get_win_streak_leaderboard", {"p_limit": limit}).execute()
    return with_display_badges(supabase, result.data or [])

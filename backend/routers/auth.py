import logging
import re
from typing import Annotated

from fastapi import APIRouter, Depends, status
from postgrest.exceptions import APIError
from supabase import Client

from dependencies import (
    get_current_user,
    get_supabase_service_client,
)
from observability import AppError, ErrorCode
from schemas.dispute import ClaimResponse
from schemas.errors import error_responses
from schemas.user import CreateProfileRequest, UpdateProfileRequest, UserProfileResponse

router = APIRouter(prefix="/api/auth", tags=["auth"], responses=error_responses(400, 401))
logger = logging.getLogger(__name__)

TRACK_KEYS = ("steel_baron", "oracle", "architect", "degen", "whale")
TRACK_SET = set(TRACK_KEYS)
MAX_DISPLAY_NAME_LENGTH = 32
DISPLAY_NAME_ALLOWED_RE = re.compile(r"^[A-Za-z0-9 ._-]+$")


def _sanitize_display_name(raw_name: str) -> str:
    # Collapse repeated whitespace so names render consistently across UI surfaces.
    normalized = " ".join(raw_name.split())
    if not normalized:
        raise AppError(
            status.HTTP_400_BAD_REQUEST,
            ErrorCode.VALIDATION_FAILED,
            'Display name must not be empty.',
        )
    if len(normalized) > MAX_DISPLAY_NAME_LENGTH:
        raise AppError(
            status.HTTP_400_BAD_REQUEST,
            ErrorCode.VALIDATION_FAILED,
            f'Display name is too long. Please keep it to {MAX_DISPLAY_NAME_LENGTH} characters or fewer.',
        )
    if not DISPLAY_NAME_ALLOWED_RE.fullmatch(normalized):
        raise AppError(
            status.HTTP_400_BAD_REQUEST,
            ErrorCode.VALIDATION_FAILED,
            'Display name contains unsupported characters. Use letters, numbers, spaces, periods, underscores, or hyphens.',
        )
    return normalized


def _record_login_check_in(supabase: Client, user_id: str) -> dict:
    """Count this visit and return the user's streaks; unknown values on failure.

    A streak is secondary to the profile, so no failure here fails the request.
    """
    try:
        streak = supabase.rpc("record_login_check_in", {"p_user_id": user_id}).execute().data
        return {key: int(streak[key]) for key in ("current_streak", "longest_streak")}
    except Exception:
        logger.warning("Login check-in failed for user %s", user_id, exc_info=True)
        return {"current_streak": None, "longest_streak": None}


@router.get("/me", response_model=UserProfileResponse)
async def get_me(
    current_user: Annotated[dict, Depends(get_current_user)],
    supabase: Annotated[Client, Depends(get_supabase_service_client)],
):
    """Return the user's profile with daily claim status and login streaks.

    Each call also records today's visit for the login streak.
    """
    eligibility = supabase.rpc("check_claim_eligibility", {
        "p_user_id": current_user["id"]
    }).execute()

    claim_info = eligibility.data if eligibility.data else {}
    current_user["claimed_today"] = claim_info.get("claimed_today", False)
    current_user["claim_eligible"] = claim_info.get("eligible", False)
    current_user["claim_amount"] = claim_info.get("claim_amount", 0)
    current_user["above_cap"] = claim_info.get("above_cap", False)
    current_user.update(_record_login_check_in(supabase, current_user["id"]))
    return current_user


@router.post(
    "/profile",
    response_model=UserProfileResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_or_update_profile(
    body: CreateProfileRequest,
    current_user: Annotated[dict, Depends(get_current_user)],
    supabase: Annotated[Client, Depends(get_supabase_service_client)],
):
    """Set profile details on the signup-trigger row verified by get_current_user."""
    if not body.andrew_id.strip():
        raise AppError(
            status.HTTP_400_BAD_REQUEST,
            ErrorCode.VALIDATION_FAILED,
            'Andrew ID must not be empty.',
        )

    result = (
        supabase.table("profiles")
        .update(
            {
                "andrew_id": body.andrew_id.strip(),
                "display_name": _sanitize_display_name(body.display_name),
            },
        )
        .eq("id", current_user["id"])
        .execute()
    )

    if not result.data:
        raise AppError(
            status.HTTP_500_INTERNAL_SERVER_ERROR,
            ErrorCode.INTERNAL_ERROR,
            'Failed to update profile',
        )

    return result.data[0]


@router.patch("/profile", response_model=UserProfileResponse)
async def update_profile(
    body: UpdateProfileRequest,
    current_user: Annotated[dict, Depends(get_current_user)],
    supabase: Annotated[Client, Depends(get_supabase_service_client)],
):
    """Update mutable profile fields (display_name, equipped badges, avatar_url)."""
    updates: dict = {}
    fields_set = body.model_fields_set or set()

    if body.display_name is not None:
        updates["display_name"] = _sanitize_display_name(body.display_name)

    equipped_badges: dict[str, str] | None = None
    if body.equipped_badges is not None:
        invalid_tracks = [track for track in body.equipped_badges if track not in TRACK_SET]
        if invalid_tracks:
            raise AppError(
                status.HTTP_400_BAD_REQUEST,
                ErrorCode.VALIDATION_FAILED,
                f"Invalid badge track(s): {', '.join(sorted(invalid_tracks))}",
            )

        equipped_badges = {}
        for track, badge_id in body.equipped_badges.items():
            badge_id = badge_id.strip()
            if not badge_id:
                raise AppError(
                    status.HTTP_400_BAD_REQUEST,
                    ErrorCode.VALIDATION_FAILED,
                    f"Badge id for track '{track}' must not be empty",
                )
            equipped_badges[track] = badge_id

    if equipped_badges is not None:
        if equipped_badges:
            requested_badge_ids = list(equipped_badges.values())
            badge_defs = (
                supabase.table("badge_definitions")
                .select("id, track, tier")
                .in_("id", requested_badge_ids)
                .execute()
            )
            defs_by_id = {row["id"]: row for row in (badge_defs.data or [])}

            if len(defs_by_id) != len(set(requested_badge_ids)):
                raise AppError(
                    status.HTTP_400_BAD_REQUEST,
                    ErrorCode.VALIDATION_FAILED,
                    'One or more equipped badge ids are invalid',
                )

            for track, badge_id in equipped_badges.items():
                badge_def = defs_by_id[badge_id]
                if badge_def["track"] != track:
                    raise AppError(
                        status.HTTP_400_BAD_REQUEST,
                        ErrorCode.VALIDATION_FAILED,
                        f"Badge {badge_id} belongs to track '{badge_def['track']}', not '{track}'",
                    )

            earned = (
                supabase.table("user_badges")
                .select("track, tier")
                .eq("user_id", current_user["id"])
                .in_("track", list(equipped_badges.keys()))
                .execute()
            )
            earned_by_track = {
                row["track"]: int(row["tier"])
                for row in (earned.data or [])
            }

            for track, badge_id in equipped_badges.items():
                badge_tier = int(defs_by_id[badge_id]["tier"])
                if earned_by_track.get(track, 0) < badge_tier:
                    raise AppError(
                        status.HTTP_400_BAD_REQUEST,
                        ErrorCode.VALIDATION_FAILED,
                        f"Cannot equip track '{track}' tier {badge_tier} before earning it",
                    )

        updates["equipped_badges"] = equipped_badges

    if body.avatar_url is not None:
        updates["avatar_url"] = body.avatar_url
    elif "avatar_url" in fields_set:
        updates["avatar_url"] = None

    if not updates:
        raise AppError(status.HTTP_400_BAD_REQUEST, ErrorCode.VALIDATION_FAILED, "No fields to update")

    result = (
        supabase.table("profiles")
        .update(updates)
        .eq("id", current_user["id"])
        .execute()
    )

    if not result.data:
        raise AppError(
            status.HTTP_500_INTERNAL_SERVER_ERROR,
            ErrorCode.INTERNAL_ERROR,
            'Failed to update profile',
        )

    return result.data[0]


@router.post("/claim-daily", response_model=ClaimResponse, responses=error_responses(409))
async def claim_daily_tartan_coins(
    current_user: Annotated[dict, Depends(get_current_user)],
    supabase: Annotated[Client, Depends(get_supabase_service_client)],
):
    """Claim daily Tartan Coins (up to 1000, capped at 5000 balance)."""
    try:
        result = supabase.rpc("claim_daily_tartan_coins", {
            "p_user_id": current_user["id"],
        }).execute()
        return result.data
    except APIError as e:
        msg = e.message.lower() if e.code == "P0001" else ""
        if "already claimed" in msg:
            raise AppError(
                status.HTTP_409_CONFLICT,
                ErrorCode.CLAIM_ALREADY_TODAY,
                'Already claimed today.',
                original=e,
            ) from e
        if "cap" in msg or "above" in msg:
            raise AppError(
                status.HTTP_409_CONFLICT,
                ErrorCode.CLAIM_AT_BALANCE_CAP,
                'Balance is at or above the 5,000 coin daily claim cap.',
                original=e,
            ) from e
        raise AppError(
            status.HTTP_500_INTERNAL_SERVER_ERROR,
            ErrorCode.INTERNAL_ERROR,
            'Failed to claim.',
            original=e,
        ) from e

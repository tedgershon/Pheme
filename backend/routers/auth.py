import logging
import re
from datetime import UTC, datetime
from typing import Annotated
from urllib.parse import unquote, urlsplit

from fastapi import APIRouter, Depends, status
from postgrest.exceptions import APIError

from database import Database
from dependencies import ServiceDatabase, get_current_user
from observability import AppError, ErrorCode
from schemas.dispute import ClaimResponse
from schemas.errors import error_responses
from schemas.user import (
    BADGE_TRACKS,
    USERNAME_PATTERN,
    CreateProfileRequest,
    ProfileSaveResponse,
    ProfileUpdateResponse,
    UpdateProfileRequest,
    UserProfileResponse,
)
from services.username_policy import PROHIBITED_DISPLAY_NAME_TERMS, PROHIBITED_TERMS

router = APIRouter(prefix="/api/auth", tags=["auth"], responses=error_responses(400, 401))
logger = logging.getLogger(__name__)

MAX_DISPLAY_NAME_LENGTH = 32
DISPLAY_NAME_ALLOWED_RE = re.compile(r"^[A-Za-z0-9 ._-]+$")
USERNAME_RE = re.compile(USERNAME_PATTERN)


def _sanitize_display_name(raw_name: str | None) -> str | None:
    """The optional display name, normalized; blank or None means unset."""
    # Collapse repeated whitespace so names render consistently across UI surfaces.
    normalized = " ".join((raw_name or "").split())
    if not normalized:
        return None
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


def _validate_display_name(raw_name: str | None, current_name: str | None) -> str | None:
    """The display name as stored, or None to clear it.

    A new or changed name must not contain a prohibited term (#194). An
    unchanged name, after whitespace normalization, is not checked again, so
    saving it with other fields still works after the term list changes.
    """
    name = _sanitize_display_name(raw_name)
    if name is None or name == " ".join((current_name or "").split()):
        return name
    if PROHIBITED_DISPLAY_NAME_TERMS.contains_prohibited_term(name):
        raise AppError(
            status.HTTP_400_BAD_REQUEST,
            ErrorCode.VALIDATION_FAILED,
            "Choose a different display name. Display names can't contain profanity or slurs.",
        )
    return name


def _validate_username(raw_username: str, current_username: str | None) -> str:
    """A public username as stored: 3 to 20 ASCII letters or digits, lowercased.

    A new username must not contain a prohibited term (#191). The caller's
    current username is not checked again, so saving it with other fields
    still works after the term list changes.
    """
    username = raw_username.strip().lower()
    if len(username) < 3:
        raise AppError(
            status.HTTP_400_BAD_REQUEST,
            ErrorCode.VALIDATION_FAILED,
            'Your username must be at least 3 characters',
        )
    if not USERNAME_RE.fullmatch(username):
        raise AppError(
            status.HTTP_400_BAD_REQUEST,
            ErrorCode.VALIDATION_FAILED,
            'Username must be 3 to 20 characters, using only letters and numbers.',
        )
    if username != current_username and PROHIBITED_TERMS.contains_prohibited_term(username):
        raise AppError(
            status.HTTP_400_BAD_REQUEST,
            ErrorCode.VALIDATION_FAILED,
            "Choose a different username. Usernames can't contain profanity or slurs.",
        )
    return username


def _username_taken(exc: Exception | None = None) -> AppError:
    return AppError(
        status.HTTP_409_CONFLICT,
        ErrorCode.USERNAME_TAKEN,
        'That username is taken. Choose another.',
        original=exc,
    )


# Unversioned photo changes can retry if another writer won the comparison.
_PHOTO_SAVE_ATTEMPTS = 5
_VERSIONED_AVATAR = re.compile(r"/avatars/([^/]+)/avatar-v([0-9]{1,10})-[0-9a-f]{16}\.[^/]+$")
_LEGACY_AVATAR = re.compile(r"/object/public/avatars/([^/]+)/avatar(?:-[0-9a-f]{16})?\.[^/]+$")


def _profile_save_failed() -> AppError:
    return AppError(
        status.HTTP_500_INTERNAL_SERVER_ERROR,
        ErrorCode.INTERNAL_ERROR,
        'Failed to update profile',
    )


def _update_profile_row(
    service: Database, user_id: str, updates: dict, *, avatar_revision: int | None = None
) -> dict | None:
    """Write the caller's own profile; a username held by anyone else is a conflict.

    With an avatar revision, the row is written only while it has that revision.
    Returns the stored row, or None when no row was written.
    """
    username = updates.get("username")
    if username is not None:
        holder = (
            service.table("profiles")
            .select("id")
            .eq("username", username)
            .neq("id", user_id)
            .execute()
        )
        if holder.data:
            raise _username_taken()
    query = service.table("profiles").update(updates).eq("id", user_id)
    if avatar_revision is not None:
        query = query.eq("avatar_revision", avatar_revision)
    try:
        result = query.execute()
    except APIError as exc:
        # The unique constraint settles concurrent claims to the same name.
        if exc.code == "23505" and "profiles_username_key" in (exc.message or ""):
            raise _username_taken(exc) from exc
        raise
    return result.data[0] if result.data else None


def _save_profile(service: Database, user_id: str, updates: dict) -> dict:
    """Write the caller's own profile; a username held by anyone else is a conflict."""
    saved = _update_profile_row(service, user_id, updates)
    if saved is None:
        raise _profile_save_failed()
    return saved


def _save_profile_photo(service: Database, user_id: str, updates: dict) -> dict:
    """Advance the revision and report the photo this successful write displaced."""
    avatar = updates["avatar_url"]
    try:
        path = unquote(urlsplit(avatar or "").path)
    except ValueError:
        path = ""
    managed = _VERSIONED_AVATAR.search(path)
    legacy = _LEGACY_AVATAR.search(path)
    upload_revision = None
    if managed:
        owner, revision = managed.groups()
        if owner != user_id:
            raise AppError(400, ErrorCode.VALIDATION_FAILED, "Choose a photo from your own account.")
        upload_revision = int(revision)

    for _ in range(_PHOTO_SAVE_ATTEMPTS):
        current = (
            service.table("profiles").select("avatar_url, avatar_revision").eq("id", user_id).execute()
        )
        if not current.data:
            break
        previous = current.data[0]["avatar_url"]
        revision = current.data[0]["avatar_revision"]
        stale_upload = upload_revision is not None and upload_revision != revision
        retired_legacy = legacy and legacy[1] == user_id and revision > 0 and previous != avatar
        if stale_upload or retired_legacy:
            raise AppError(
                409, ErrorCode.AVATAR_CHANGED,
                "Your photo changed while you were editing. Select Save Changes to try again.",
            )
        saved = _update_profile_row(
            service, user_id, {**updates, "avatar_revision": revision + 1}, avatar_revision=revision,
        )
        if saved is not None:
            return {**saved, "replaced_avatar_url": previous if previous != avatar else None}
    raise _profile_save_failed()


def _record_login_check_in(service: Database, user_id: str) -> dict:
    """Count this visit and return the user's streaks; unknown values on failure.

    A streak is secondary to the profile, so no failure here fails the request.
    """
    try:
        streak = service.rpc("record_login_check_in", {"p_user_id": user_id}).execute().data
        return {key: int(streak[key]) for key in ("current_streak", "longest_streak")}
    except Exception:
        logger.warning("Login check-in failed for user %s", user_id, exc_info=True)
        return {"current_streak": None, "longest_streak": None}


@router.get("/me", response_model=UserProfileResponse)
def get_me(
    current_user: Annotated[dict, Depends(get_current_user)],
    service: ServiceDatabase,
):
    """Return the account snapshot: profile, wallet, daily claim status and login streaks.

    Each call also records today's visit for the login streak. The profile save
    routes return a ``ProfileSaveResponse`` instead, which has none of the
    computed fields and records no visit.
    """
    eligibility = service.rpc("check_claim_eligibility", {
        "p_user_id": current_user["id"]
    }).execute()

    claim_info = eligibility.data if eligibility.data else {}
    current_user["claimed_today"] = claim_info.get("claimed_today", False)
    current_user["claim_eligible"] = claim_info.get("eligible", False)
    current_user["claim_amount"] = claim_info.get("claim_amount", 0)
    current_user["above_cap"] = claim_info.get("above_cap", False)
    current_user.update(_record_login_check_in(service, current_user["id"]))
    return current_user


@router.post(
    "/profile",
    response_model=ProfileSaveResponse,
    status_code=status.HTTP_201_CREATED,
    responses=error_responses(409),
)
def create_or_update_profile(
    body: CreateProfileRequest,
    current_user: Annotated[dict, Depends(get_current_user)],
    service: ServiceDatabase,
):
    """Finish first sign-in: confirm the suggested username or choose another.

    The display name is optional. Calling this again after setup changes the
    same fields. The Andrew ID cannot be set here or anywhere else. Every field
    is validated before anything is written, the username first. The response
    is the stored profile only, with no wallet, claim or streak fields.
    """
    username = _validate_username(body.username, current_user.get("username"))
    display_name = _validate_display_name(body.display_name, current_user.get("display_name"))
    return _save_profile(service, current_user["id"], {
        "username": username,
        "display_name": display_name,
        "username_confirmed_at": datetime.now(UTC).isoformat(),
    })


@router.patch("/profile", response_model=ProfileUpdateResponse, responses=error_responses(409))
def update_profile(
    body: UpdateProfileRequest,
    current_user: Annotated[dict, Depends(get_current_user)],
    service: ServiceDatabase,
):
    """Update mutable profile fields: username, display name, equipped badges and photo.

    A blank or null display name clears it. The Andrew ID is not a field here.
    Every field is validated before anything is written, the username first.
    The response is the stored profile, with no wallet, claim or streak
    fields, and the photo this save replaced (``replaced_avatar_url``, null
    when the photo did not change). The save records no login visit.
    """
    updates: dict = {}
    fields_set = body.model_fields_set or set()

    if body.username is not None:
        updates["username"] = _validate_username(body.username, current_user.get("username"))
    if "display_name" in fields_set:
        updates["display_name"] = _validate_display_name(
            body.display_name, current_user.get("display_name")
        )

    equipped_badges: dict[str, str] | None = None
    if body.equipped_badges is not None:
        invalid_tracks = [track for track in body.equipped_badges if track not in BADGE_TRACKS]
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
                service.table("badge_definitions")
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
                service.table("user_badges")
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

    if "avatar_url" in updates:
        return _save_profile_photo(service, current_user["id"], updates)
    return _save_profile(service, current_user["id"], updates)


@router.post("/claim-daily", response_model=ClaimResponse, responses=error_responses(409))
def claim_daily_tartan_coins(
    current_user: Annotated[dict, Depends(get_current_user)],
    service: ServiceDatabase,
):
    """Claim daily Tartan Coins (up to 1000, capped at 5000 balance)."""
    try:
        result = service.rpc("claim_daily_tartan_coins", {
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

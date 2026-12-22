from typing import Annotated

from fastapi import APIRouter, Depends, Query

from dependencies import CallerDatabase, get_current_user
from observability import AppError, ErrorCode
from schemas.errors import error_responses
from services.market_slugs import market_slugs

router = APIRouter(prefix="/api/notifications", tags=["notifications"], responses=error_responses(400, 401))


@router.get("")
def list_notifications(
    limit: int = Query(50, ge=1, le=100),
    offset: int = Query(0, ge=0),
    *,
    current_user: Annotated[dict, Depends(get_current_user)],
    caller: CallerDatabase,
):
    """List the user's notifications, newest first.

    Each carries ``market_slug`` for the market in its metadata, so the link can
    use the market's readable path; null when there is no market or the caller
    cannot read it.
    """
    result = (
        caller.table("notifications")
        .select("*")
        .eq("user_id", current_user["id"])
        .order("created_at", desc=True)
        .order("id", desc=True)
        .range(offset, offset + limit - 1)
        .execute()
    )
    notifications = result.data or []
    slugs = market_slugs(caller, (_metadata_market_id(n) for n in notifications))
    return [{**n, "market_slug": slugs.get(_metadata_market_id(n))} for n in notifications]


def _metadata_market_id(notification: dict) -> object:
    metadata = notification.get("metadata")
    return metadata.get("market_id") if isinstance(metadata, dict) else None


@router.get("/unread-count")
def get_unread_count(
    current_user: Annotated[dict, Depends(get_current_user)],
    caller: CallerDatabase,
):
    """Get the count of unread notifications."""
    result = caller.rpc("get_unread_notification_count", {
        "p_user_id": current_user["id"],
    }).execute()
    return {"count": result.data or 0}


@router.post("/read")
def mark_notifications_read(
    current_user: Annotated[dict, Depends(get_current_user)],
    caller: CallerDatabase,
):
    """Mark all unread notifications as read."""
    caller.table("notifications") \
        .update({"is_read": True}) \
        .eq("user_id", current_user["id"]) \
        .eq("is_read", False) \
        .execute()
    return {"status": "ok"}


@router.post("/{notification_id}/read", responses=error_responses(404))
def mark_single_read(
    notification_id: str,
    current_user: Annotated[dict, Depends(get_current_user)],
    caller: CallerDatabase,
):
    """Mark a single notification as read."""
    result = caller.table("notifications") \
        .update({"is_read": True}) \
        .eq("id", notification_id) \
        .eq("user_id", current_user["id"]) \
        .execute()
    if not result.data:
        raise AppError(404, ErrorCode.NOTIFICATION_NOT_FOUND, "Notification not found.")
    return {"status": "ok"}


@router.delete("/{notification_id}", responses=error_responses(404))
def delete_notification(
    notification_id: str,
    current_user: Annotated[dict, Depends(get_current_user)],
    caller: CallerDatabase,
):
    """Delete a notification owned by the current user."""
    result = caller.table("notifications") \
        .delete() \
        .eq("id", notification_id) \
        .eq("user_id", current_user["id"]) \
        .execute()
    if not result.data:
        raise AppError(404, ErrorCode.NOTIFICATION_NOT_FOUND, "Notification not found.")
    return {"status": "ok"}

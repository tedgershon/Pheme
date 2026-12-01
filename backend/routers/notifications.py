from typing import Annotated

from fastapi import APIRouter, Depends, Query
from supabase import Client

from dependencies import (
    get_current_user,
    get_supabase_client,
    get_user_token,
    user_auth,
)
from observability import AppError, ErrorCode
from schemas.errors import error_responses
from services.market_slugs import market_slugs

router = APIRouter(prefix="/api/notifications", tags=["notifications"], responses=error_responses(400, 401))


@router.get("")
async def list_notifications(
    limit: int = Query(50, ge=1, le=100),
    offset: int = Query(0, ge=0),
    *,
    current_user: Annotated[dict, Depends(get_current_user)],
    supabase: Annotated[Client, Depends(get_supabase_client)],
    token: str | None = Depends(get_user_token),
):
    """List the user's notifications, newest first.

    Each carries ``market_slug`` for the market in its metadata, so the link can
    use the market's readable path; null when there is no market or the caller
    cannot read it.
    """
    with user_auth(supabase, token):
        result = (
            supabase.table("notifications")
            .select("*")
            .eq("user_id", current_user["id"])
            .order("created_at", desc=True)
            .range(offset, offset + limit - 1)
            .execute()
        )
        notifications = result.data or []
        slugs = market_slugs(supabase, (_metadata_market_id(n) for n in notifications))
    return [{**n, "market_slug": slugs.get(_metadata_market_id(n))} for n in notifications]


def _metadata_market_id(notification: dict) -> object:
    metadata = notification.get("metadata")
    return metadata.get("market_id") if isinstance(metadata, dict) else None


@router.get("/unread-count")
async def get_unread_count(
    current_user: Annotated[dict, Depends(get_current_user)],
    supabase: Annotated[Client, Depends(get_supabase_client)],
    token: str | None = Depends(get_user_token),
):
    """Get the count of unread notifications."""
    with user_auth(supabase, token):
        result = supabase.rpc("get_unread_notification_count", {
            "p_user_id": current_user["id"],
        }).execute()
    return {"count": result.data or 0}


@router.post("/read")
async def mark_notifications_read(
    current_user: Annotated[dict, Depends(get_current_user)],
    supabase: Annotated[Client, Depends(get_supabase_client)],
    token: str | None = Depends(get_user_token),
):
    """Mark all unread notifications as read."""
    with user_auth(supabase, token):
        supabase.table("notifications") \
            .update({"is_read": True}) \
            .eq("user_id", current_user["id"]) \
            .eq("is_read", False) \
            .execute()
    return {"status": "ok"}


@router.post("/{notification_id}/read", responses=error_responses(404))
async def mark_single_read(
    notification_id: str,
    current_user: Annotated[dict, Depends(get_current_user)],
    supabase: Annotated[Client, Depends(get_supabase_client)],
    token: str | None = Depends(get_user_token),
):
    """Mark a single notification as read."""
    with user_auth(supabase, token):
        result = supabase.table("notifications") \
            .update({"is_read": True}) \
            .eq("id", notification_id) \
            .eq("user_id", current_user["id"]) \
            .execute()
    if not result.data:
        raise AppError(404, ErrorCode.NOTIFICATION_NOT_FOUND, "Notification not found.")
    return {"status": "ok"}


@router.delete("/{notification_id}", responses=error_responses(404))
async def delete_notification(
    notification_id: str,
    current_user: Annotated[dict, Depends(get_current_user)],
    supabase: Annotated[Client, Depends(get_supabase_client)],
    token: str | None = Depends(get_user_token),
):
    """Delete a notification owned by the current user."""
    with user_auth(supabase, token):
        result = supabase.table("notifications") \
            .delete() \
            .eq("id", notification_id) \
            .eq("user_id", current_user["id"]) \
            .execute()
    if not result.data:
        raise AppError(404, ErrorCode.NOTIFICATION_NOT_FOUND, "Notification not found.")
    return {"status": "ok"}

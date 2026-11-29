import logging

from supabase import Client

logger = logging.getLogger(__name__)

def _create_market_notification(
    supabase: Client,
    user_id: str,
    notification_type: str,
    title: str,
    body: str,
    market_id: str,
):
    """Idempotent market-lifecycle notification via SECURITY DEFINER RPC.

    Backed by a partial unique index on (user_id, type, market_id), so
    concurrent callers can't create duplicates — the second caller's INSERT
    is a no-op inside the RPC's ON CONFLICT DO NOTHING.
    """
    try:
        supabase.rpc(
            "create_market_notification",
            {
                "p_user_id": user_id,
                "p_type": notification_type,
                "p_title": title,
                "p_body": body,
                "p_market_id": market_id,
            },
        ).execute()
    except Exception as exc:  # noqa: BLE001 — don't let a notification failure crash the caller
        logger.warning(
            "create_market_notification RPC failed user_id=%s type=%s market_id=%s: %s",
            user_id,
            notification_type,
            market_id,
            exc,
        )


def notify_market_approved(
    supabase: Client,
    market: dict,
    review_notes: str | None,
):
    """Send in-app notification when a market is approved."""
    body_parts = [
        f"Your market \"{market['title']}\" has been approved and is now live!",
        "",
        f"Title: {market['title']}",
        f"Description: {market['description']}",
        f"Close Date: {market['close_at']}",
        f"Category: {', '.join(market['categories'])}",
    ]
    if review_notes:
        body_parts.append(f"\nAdmin Notes: {review_notes}")

    _create_market_notification(
        supabase=supabase,
        user_id=market["creator_id"],
        notification_type="market_approved",
        title="Market Approved",
        body="\n".join(body_parts),
        market_id=market["id"],
    )


def notify_market_denied(
    supabase: Client,
    market: dict,
    review_notes: str,
):
    """Send in-app notification when a market is denied."""
    body = (
        f"Your market \"{market['title']}\" was not approved.\n\n"
        f"Admin Feedback: {review_notes}\n\n"
        "Please review the feedback and consider resubmitting with the suggested changes."
    )

    _create_market_notification(
        supabase=supabase,
        user_id=market["creator_id"],
        notification_type="market_denied",
        title="Market Not Approved",
        body=body,
        market_id=market["id"],
    )


def notify_market_closed(
    supabase: Client,
    market: dict,
):
    """Send in-app notification when a market closes, prompting the creator to resolve.

    Dedup is handled atomically by the unique index on
    (user_id, type, market_id) — no more query-then-insert race.
    """
    body = (
        f"Your market \"{market['title']}\" has just closed and is no longer accepting bets.\n\n"
        "A 24-hour resolution period has begun. During this time, community members "
        "can vote on the outcome. As the market creator, you can also propose a "
        "resolution.\n\n"
        "Please visit the market page to review the results and propose your resolution."
    )

    _create_market_notification(
        supabase=supabase,
        user_id=market["creator_id"],
        notification_type="market_closed",
        title="Your Market Has Closed - Time to Resolve",
        body=body,
        market_id=market["id"],
    )

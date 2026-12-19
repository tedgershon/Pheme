import logging
from collections import Counter
from datetime import UTC, datetime
from typing import Annotated, Literal
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, Query, status
from postgrest.exceptions import APIError
from supabase import Client

from dependencies import (
    get_supabase_client,
    get_supabase_service_client,
    get_user_token,
    require_admin,
    require_super_admin,
    user_auth,
)
from notification_service import (
    notify_market_approved,
    notify_market_denied,
)
from observability import AppError, ErrorCode
from schemas.admin import (
    AdminDisputeCasePage,
    AdminProposalRequest,
    AdminReviewItem,
    BackrollRequest,
    CreatorFollowUpPage,
    DashboardActivity,
    DashboardPeriod,
    MarketQueues,
    StatsResponse,
    UpdateRoleRequest,
    UpdateRoleResponse,
    UserDirectoryPage,
)
from schemas.errors import error_responses
from schemas.market import (
    ProposeResolutionResponse,
    ResolveMarketRequest,
    ResolveMarketResponse,
    ReviewMarketRequest,
)
from services.market_state_machine import (
    advance_all_due_markets,
    advance_selected_markets,
    normalize_market_state,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/admin", tags=["admin"], responses=error_responses(400, 401, 403))
EASTERN_TZ = ZoneInfo("America/New_York")


@router.post("/markets/resolution-reminders/run")
async def run_resolution_reminders(
    _current_user: Annotated[dict, Depends(require_admin)],
    supabase: Annotated[Client, Depends(get_supabase_service_client)],
):
    """Run reminder dispatch for unresolved closed markets (admin-only trigger)."""
    reminders_sent = supabase.rpc("send_resolution_reminders", {}).execute().data
    return {"status": "ok", "reminders_sent": reminders_sent}


def _to_eastern(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=UTC)
    return dt.astimezone(EASTERN_TZ)


@router.get("/stats", response_model=StatsResponse)
async def get_stats(
    _current_user: Annotated[dict, Depends(require_admin)],
    supabase: Annotated[Client, Depends(get_supabase_client)],
    token: str | None = Depends(get_user_token),
):
    """Return cumulative platform statistics (admin only)."""
    profiles = supabase.table("profiles").select("role").execute()
    users_by_role: dict[str, int] = {}
    for row in profiles.data or []:
        r = row.get("role", "user")
        users_by_role[r] = users_by_role.get(r, 0) + 1
    total_users = sum(users_by_role.values())

    with user_auth(supabase, token):
        markets_data = supabase.table("markets").select("status").execute()
    markets_by_status: dict[str, int] = {}
    for row in markets_data.data or []:
        s = row.get("status", "open")
        markets_by_status[s] = markets_by_status.get(s, 0) + 1
    total_markets = sum(markets_by_status.values())

    with user_auth(supabase, token):
        txn_data = (
            supabase.table("transactions")
            .select("amount")
            .eq("transaction_type", "bet_placement")
            .execute()
        )
    total_tartan_coins_traded = sum(abs(row["amount"]) for row in (txn_data.data or []))

    active_statuses = ("open", "closed", "pending_resolution", "disputed")
    bets_data = (
        supabase.table("bets")
        .select("id, market_id, markets!inner(status)")
        .in_("markets.status", list(active_statuses))
        .execute()
    )
    total_active_bets = len(bets_data.data or [])

    return StatsResponse(
        total_users=total_users,
        users_by_role=users_by_role,
        total_markets=total_markets,
        markets_by_status=markets_by_status,
        total_tartan_coins_traded=total_tartan_coins_traded,
        total_active_bets=total_active_bets,
    )


def _dashboard_rpc(supabase: Client, name: str, params: dict) -> dict:
    try:
        return supabase.rpc(name, params).execute().data
    except APIError as exc:
        msg = exc.message.lower() if exc.code == "P0001" else ""
        if "only admins" in msg:
            raise AppError(403, ErrorCode.ADMIN_REQUIRED, "Admin access required.", original=exc) from exc
        raise AppError(
            500, ErrorCode.INTERNAL_ERROR, "Failed to load dashboard statistics.", original=exc,
        ) from exc


@router.get("/dashboard/activity", response_model=DashboardActivity)
async def get_dashboard_activity(
    _current_user: Annotated[dict, Depends(require_admin)],
    supabase: Annotated[Client, Depends(get_supabase_client)],
    token: str | None = Depends(get_user_token),
    period: DashboardPeriod = "weekly",
):
    """Users, markets, bets and Tartan Coins traded, aggregated over every row in SQL.

    The period uses the leaderboard's Eastern calendar boundaries (week from Monday)
    and applies to closed markets, bets, bettors and coins traded.
    """
    with user_auth(supabase, token):
        return _dashboard_rpc(supabase, "admin_dashboard_activity", {"p_period": period})


@router.get("/dashboard/queues", response_model=MarketQueues)
async def get_market_queues(
    _current_user: Annotated[dict, Depends(require_admin)],
    supabase: Annotated[Client, Depends(get_supabase_client)],
    service: Annotated[Client, Depends(get_supabase_service_client)],
    token: str | None = Depends(get_user_token),
):
    """Current approval, dispute, admin-resolution and creator follow-up queues.

    Applies expired transitions first, so each market is counted in the queue it
    has effectively reached.
    """
    with user_auth(supabase, token):
        advance_all_due_markets(service)
        return _dashboard_rpc(supabase, "admin_market_queues", {})


@router.get("/creator-follow-up", response_model=CreatorFollowUpPage)
async def list_creator_follow_up(
    _current_user: Annotated[dict, Depends(require_admin)],
    service: Annotated[Client, Depends(get_supabase_service_client)],
    offset: Annotated[int, Query(ge=0)] = 0,
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
):
    result = (
        service.table("creator_follow_up_markets")
        .select("id, slug, title, close_at, resolution_criteria", count="exact")
        .order("close_at").order("id").range(offset, offset + limit - 1).execute()
    )
    return {"items": result.data, "total": result.count}


@router.post("/markets/{market_id}/propose", response_model=ProposeResolutionResponse,
             responses=error_responses(401, 403, 404, 409))
async def propose_overdue_resolution(
    market_id: str,
    body: AdminProposalRequest,
    current_user: Annotated[dict, Depends(require_admin)],
    service: Annotated[Client, Depends(get_supabase_service_client)],
):
    normalize_market_state(service, market_id)
    try:
        return service.rpc("admin_propose_resolution", {
            "p_market_id": market_id, "p_admin_id": current_user["id"],
            "p_outcome": body.outcome, "p_evidence": body.evidence,
        }).execute().data
    except APIError as exc:
        if exc.code == "P0001":
            if exc.message == "Market not found":
                raise AppError(404, ErrorCode.MARKET_NOT_FOUND, "Market not found.", original=exc) from exc
            if exc.message == "Admin access required":
                raise AppError(403, ErrorCode.ADMIN_REQUIRED, "Admin access required.", original=exc) from exc
            if "not eligible" in exc.message:
                raise AppError(409, ErrorCode.CREATOR_FOLLOW_UP_UNAVAILABLE,
                               "This market is no longer available for creator follow-up.", original=exc) from exc
        raise


@router.get("/users", response_model=UserDirectoryPage)
async def list_users(
    _current_user: Annotated[dict, Depends(require_super_admin)],
    supabase: Annotated[Client, Depends(get_supabase_service_client)],
    q: Annotated[str | None, Query(max_length=64)] = None,
    after: Annotated[str | None, Query(min_length=1, max_length=255)] = None,
    limit: Annotated[int, Query(ge=1, le=500)] = 200,
):
    """List accounts by Andrew ID, A to Z ignoring case (super admin only).

    ``q`` keeps Andrew IDs that contain it, ignoring case. A page holds at most
    ``limit`` accounts; pass its ``next_cursor`` as ``after`` for the next one.
    API roles cannot read Andrew IDs, so the lookup uses the service credential.
    """
    rows = supabase.rpc("admin_list_users", {
        "p_query": (q or "").strip() or None, "p_after": after, "p_limit": limit + 1,
    }).execute().data or []
    users = rows[:limit]
    return {"users": users, "next_cursor": users[-1]["andrew_id"] if len(rows) > limit else None}


@router.put("/users/{user_id}/role", response_model=UpdateRoleResponse, responses=error_responses(404))
async def update_user_role(
    user_id: str,
    body: UpdateRoleRequest,
    current_user: Annotated[dict, Depends(require_super_admin)],
    supabase: Annotated[Client, Depends(get_supabase_service_client)],
):
    """Change a user's role (super admin only)."""
    if user_id == current_user["id"]:
        raise AppError(
            status.HTTP_400_BAD_REQUEST,
            ErrorCode.ADMIN_CANNOT_CHANGE_OWN_ROLE,
            "Cannot change your own role.",
        )

    if body.role not in ("user", "admin"):
        raise AppError(
            status.HTTP_400_BAD_REQUEST,
            ErrorCode.VALIDATION_FAILED,
            "Role must be 'user' or 'admin'.",
        )

    try:
        target = supabase.table("profiles").select("id").eq("id", user_id).single().execute()
    except APIError as exc:
        # PostgREST uses the same code for zero rows and multiple rows.
        if exc.code != "PGRST116" or exc.details != "The result contains 0 rows":
            raise
        target = None

    if target is None or target.data is None:
        raise AppError(status.HTTP_404_NOT_FOUND, ErrorCode.NOT_FOUND, "User not found.")

    result = (
        supabase.table("profiles")
        .update({"role": body.role})
        .eq("id", user_id)
        .execute()
    )

    if result.data == []:
        raise AppError(status.HTTP_404_NOT_FOUND, ErrorCode.NOT_FOUND, "User not found.")

    updated_profile, = result.data
    return updated_profile


@router.post("/markets/{market_id}/backroll", responses=error_responses(404, 409))
async def backroll_market(
    market_id: str,
    body: BackrollRequest,
    current_user: Annotated[dict, Depends(require_admin)],
    supabase: Annotated[Client, Depends(get_supabase_service_client)],
):
    """Admin backroll: cancel bets placed after a cutoff date and refund bettors."""
    try:
        result = supabase.rpc("admin_backroll_market", {
            "p_market_id": market_id,
            "p_admin_id": current_user["id"],
            "p_cutoff_date": body.cutoff_date.isoformat(),
            "p_close_market": body.close_market,
        }).execute()
        return result.data
    except APIError as e:
        msg = e.message.lower() if e.code == "P0001" else ""
        if "not found" in msg:
            raise AppError(404, ErrorCode.MARKET_NOT_FOUND, "Market not found.", original=e) from e
        if "already been backrolled" in msg:
            raise AppError(
                409, ErrorCode.MARKET_ALREADY_BACKROLLED, "This market has already been backrolled.", original=e
            ) from e
        if "resolved" in msg:
            raise AppError(400, ErrorCode.MARKET_ALREADY_RESOLVED, "Market is already resolved.", original=e) from e
        raise AppError(500, ErrorCode.INTERNAL_ERROR, "Backroll failed.", original=e) from e


@router.post(
    "/markets/{market_id}/resolve",
    response_model=ResolveMarketResponse,
    response_model_exclude_none=True,
    responses=error_responses(404),
)
async def admin_resolve_market(
    market_id: str,
    body: ResolveMarketRequest,
    current_user: Annotated[dict, Depends(require_admin)],
    supabase: Annotated[Client, Depends(get_supabase_client)],
    token: str | None = Depends(get_user_token),
):
    """Admin makes the final YES/NO/AMBIGUOUS call on an admin_review market.

    Settlement, refunds, replay rejection and creator exclusion happen in one SQL
    transaction; the forwarded JWT binds the RPC to this admin.
    """
    with user_auth(supabase, token):
        try:
            result = supabase.rpc("admin_resolve_market", {
                "p_market_id": market_id,
                "p_outcome": body.outcome,
                "p_admin_id": current_user["id"],
            }).execute()
            return result.data
        except APIError as exc:
            msg = exc.message.lower() if exc.code == "P0001" else ""
            if "not found" in msg:
                raise AppError(404, ErrorCode.MARKET_NOT_FOUND, "Market not found.", original=exc) from exc
            if "already resolved" in msg:
                raise AppError(400, ErrorCode.MARKET_ALREADY_RESOLVED, "Market is already resolved.", original=exc) from exc
            if "admin_review" in msg:
                raise AppError(400, ErrorCode.MARKET_NOT_ADMIN_REVIEW, "Market is not in admin review.", original=exc) from exc
            if "own admin proposal" in msg:
                raise AppError(403, ErrorCode.PROPOSER_RESTRICTED, "Another participant must review your proposal.", original=exc) from exc
            if "creators cannot resolve" in msg:
                raise AppError(
                    403,
                    ErrorCode.ADMIN_RESOLUTION_CREATOR_RESTRICTED,
                    "You cannot resolve a market you created.",
                    original=exc,
                ) from exc
            if "binary market" in msg:
                raise AppError(
                    400,
                    ErrorCode.MARKET_NOT_BINARY,
                    "Multiple-choice markets can only be resolved as ambiguous here.",
                    original=exc,
                ) from exc
            if "only admins" in msg:
                raise AppError(403, ErrorCode.ADMIN_REQUIRED, "Admin access required.", original=exc) from exc
            raise AppError(500, ErrorCode.INTERNAL_ERROR, "Failed to resolve market.", original=exc) from exc


def _submissions_by_market(supabase: Client, market_ids: list[str]) -> dict[str, list[dict]]:
    """Concerns with submitters and bettor context; the RPC refuses non-admins."""
    if not market_ids:
        return {}
    try:
        rows = supabase.rpc("admin_dispute_submissions", {"p_market_ids": market_ids}).execute().data or []
    except APIError as exc:
        raise AppError(
            500, ErrorCode.INTERNAL_ERROR, "Failed to load dispute submissions.", original=exc,
        ) from exc
    grouped: dict[str, list[dict]] = {}
    for row in rows:
        grouped.setdefault(row["market_id"], []).append({
            "id": row["id"],
            "explanation": row["explanation"],
            "created_at": row["created_at"],
            "submitter": {"andrew_id": row["andrew_id"], "display_name": row["display_name"]},
            "bettor_context": row["bettor_context"],
        })
    return grouped


@router.get("/markets/disputes", response_model=AdminDisputeCasePage)
async def list_dispute_cases(
    _current_user: Annotated[dict, Depends(require_admin)],
    supabase: Annotated[Client, Depends(get_supabase_client)],
    service: Annotated[Client, Depends(get_supabase_service_client)],
    token: str | None = Depends(get_user_token),
    market_status: Annotated[Literal["disputed", "admin_review"] | None, Query(alias="status")] = None,
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
    offset: Annotated[int, Query(ge=0)] = 0,
):
    """Dispute cases grouped by market, oldest first, with every submitted concern.

    Includes markets still in voting (`disputed`) so admins can read concerns before
    escalation. This is read-only: settlement stays on the admin resolve route, which
    only accepts `admin_review` markets.
    """
    statuses = [market_status] if market_status else ["disputed", "admin_review"]
    with user_auth(supabase, token):
        # Expired dispute votes escalate lazily; apply them before listing.
        advance_all_due_markets(service)
        # Creator Andrew IDs are readable only with the service credential.
        page = (
            service.table("disputes")
            .select(
                "id, market_id, voting_deadline, created_at, "
                "markets!inner(*, creator:profiles!creator_id(andrew_id, username, display_name))",
                count="exact",
            )
            .in_("markets.status", statuses)
            .order("created_at", desc=False)
            .range(offset, offset + limit - 1)
            .execute()
        )
        cases = page.data or []
        market_ids = [case["market_id"] for case in cases]
        if not market_ids:
            return {"items": [], "total": page.count or 0, "limit": limit, "offset": offset}

        dispute_votes = (
            supabase.table("resolution_votes").select("market_id, selected_outcome")
            .in_("market_id", market_ids).execute()
        ).data or []
        bets = (
            supabase.table("bets").select("market_id, user_id").in_("market_id", market_ids).execute()
        ).data or []
        option_market_ids = [
            case["market_id"] for case in cases if case["markets"].get("market_type") == "multichoice"
        ]
        options = (
            supabase.table("market_options").select("*").in_("market_id", option_market_ids)
            .order("sort_order").execute()
        ).data if option_market_ids else []
        submissions = _submissions_by_market(supabase, market_ids)

    tally = Counter((row["market_id"], row["selected_outcome"]) for row in dispute_votes)
    bettors: dict[str, set[str]] = {}
    for bet in bets:
        bettors.setdefault(bet["market_id"], set()).add(bet["user_id"])
    options_by_market: dict[str, list[dict]] = {}
    for option in options or []:
        options_by_market.setdefault(option["market_id"], []).append(option)

    items = []
    for case in cases:
        market_id = case["market_id"]
        market = case["markets"]
        creator = market.pop("creator", None)
        if market.get("market_type") == "multichoice":
            market["options"] = options_by_market.get(market_id, [])
        case_submissions = submissions.get(market_id, [])
        items.append({
            "dispute_id": case["id"],
            "opened_at": case["created_at"],
            "voting_deadline": case["voting_deadline"],
            "market": market,
            "creator": creator,
            "submission_count": len(case_submissions),
            "submissions": case_submissions,
            "dispute_votes": {"yes": tally[(market_id, "YES")], "no": tally[(market_id, "NO")]},
            "bettor_count": len(bettors.get(market_id, ())),
        })
    return {"items": items, "total": page.count or 0, "limit": limit, "offset": offset}


@router.get("/markets/admin-review", response_model=list[AdminReviewItem])
async def list_admin_review_queue(
    _current_user: Annotated[dict, Depends(require_admin)],
    supabase: Annotated[Client, Depends(get_supabase_client)],
    service: Annotated[Client, Depends(get_supabase_service_client)],
    token: str | None = Depends(get_user_token),
):
    """Escalated markets awaiting an admin decision, oldest close date first."""
    with user_auth(supabase, token):
        # Expired dispute and community votes escalate lazily; apply them before listing.
        advance_all_due_markets(service)

        # Creator Andrew IDs are readable only with the service credential.
        markets = (
            service.table("markets")
            .select("*, creator:profiles!creator_id(andrew_id, username, display_name)")
            .eq("status", "admin_review")
            .order("close_at", desc=False)
            .execute()
        ).data or []
        market_ids = [market["id"] for market in markets]
        if not market_ids:
            return []

        disputes = (
            supabase.table("disputes")
            .select("id, market_id, voting_deadline, created_at")
            .in_("market_id", market_ids)
            .execute()
        ).data or []
        submissions = _submissions_by_market(supabase, [row["market_id"] for row in disputes])
        dispute_votes = (
            supabase.table("resolution_votes")
            .select("market_id, selected_outcome")
            .in_("market_id", market_ids)
            .execute()
        ).data or []
        community_votes = (
            supabase.table("community_votes")
            .select("market_id, selected_outcome")
            .in_("market_id", market_ids)
            .execute()
        ).data or []
        bets = (
            supabase.table("bets")
            .select("market_id, user_id")
            .in_("market_id", market_ids)
            .execute()
        ).data or []
        options = (
            supabase.table("market_options")
            .select("*")
            .in_("market_id", market_ids)
            .order("sort_order")
            .execute()
        ).data or []

    disputes_by_market = {row["market_id"]: row for row in disputes}
    dispute_tally = Counter((row["market_id"], row["selected_outcome"]) for row in dispute_votes)
    community_tally = Counter((row["market_id"], row["selected_outcome"]) for row in community_votes)
    bettors: dict[str, set[str]] = {}
    for bet in bets:
        bettors.setdefault(bet["market_id"], set()).add(bet["user_id"])
    options_by_market: dict[str, list[dict]] = {}
    for option in options:
        options_by_market.setdefault(option["market_id"], []).append(option)

    queue = []
    for market in markets:
        market_id = market["id"]
        creator = market.pop("creator", None)
        if market.get("market_type") == "multichoice":
            market["options"] = options_by_market.get(market_id, [])
        dispute = disputes_by_market.get(market_id)
        if dispute:
            case_submissions = submissions.get(market_id, [])
            dispute = {**dispute, "submission_count": len(case_submissions), "submissions": case_submissions}
        queue.append({
            "market": market,
            "creator": creator,
            "escalation": "dispute" if dispute else "community",
            "dispute": dispute,
            "dispute_votes": {
                "yes": dispute_tally[(market_id, "YES")], "no": dispute_tally[(market_id, "NO")],
            },
            "community_votes": {
                "yes": community_tally[(market_id, "YES")], "no": community_tally[(market_id, "NO")],
            },
            "bettor_count": len(bettors.get(market_id, ())),
        })
    return queue


@router.get("/markets/review")
async def list_markets_for_review(
    _current_user: Annotated[dict, Depends(require_admin)],
    supabase: Annotated[Client, Depends(get_supabase_client)],
    service: Annotated[Client, Depends(get_supabase_service_client)],
    token: str | None = Depends(get_user_token),
):
    """List all markets organized by review status."""
    with user_auth(supabase, token):
        pending_for_normalization = (
            supabase.table("markets")
            .select("id")
            .eq("status", "pending_review")
            .execute()
        )
        pending_ids = [row["id"] for row in (pending_for_normalization.data or []) if row.get("id")]
        advance_selected_markets(service, pending_ids)

        # Andrew IDs are readable only with the service credential; admins see
        # every market, so it returns the same rows as the caller's session.
        review_select = (
            "*, profiles!creator_id(andrew_id, username, display_name),"
            " reviewer:profiles!reviewed_by(andrew_id, username, display_name)"
        )

        pending = (
            service.table("markets")
            .select(review_select)
            .eq("status", "pending_review")
            .order("created_at", desc=False)
            .execute()
        )

        # Every approved market, whatever happened after approval (closed,
        # disputed, resolved...). The page shows each one's current status.
        approved = (
            service.table("markets")
            .select(review_select)
            .not_.in_("status", ["pending_review", "denied"])
            .not_.is_("reviewed_by", "null")
            .order("review_date", desc=True)
            .limit(50)
            .execute()
        )

        denied = (
            service.table("markets")
            .select(review_select)
            .eq("status", "denied")
            .order("review_date", desc=True)
            .limit(50)
            .execute()
        )

        return {
            "pending": pending.data or [],
            "approved": approved.data or [],
            "denied": denied.data or [],
        }


@router.post("/markets/{market_id}/review", responses=error_responses(404, 409))
async def review_market(
    market_id: str,
    body: ReviewMarketRequest,
    current_user: Annotated[dict, Depends(require_admin)],
    supabase: Annotated[Client, Depends(get_supabase_service_client)],
):
    """Admin reviews a proposed market — approve or deny."""
    if body.action == "deny" and not body.notes:
        raise AppError(400, ErrorCode.VALIDATION_FAILED, "Notes are required when denying a market.")

    edits = body.model_dump(mode="json", exclude={"action", "notes"}, exclude_none=True)
    try:
        market = supabase.rpc("review_market", {
            "p_market_id": market_id,
            "p_admin_id": current_user["id"],
            "p_action": body.action,
            "p_notes": body.notes,
            "p_edits": edits,
        }).execute().data
    except APIError as exc:
        msg = exc.message.lower() if exc.code == "P0001" else ""
        if "not found" in msg:
            raise AppError(404, ErrorCode.MARKET_NOT_FOUND, "Market not found.", original=exc) from exc
        if "not pending" in msg:
            raise AppError(400, ErrorCode.MARKET_NOT_PENDING_REVIEW, "Market is not pending review.", original=exc) from exc
        if "close date has passed" in msg:
            raise AppError(409, ErrorCode.MARKET_CLOSE_DATE_PASSED, "Market close date has passed.", original=exc) from exc
        raise AppError(500, ErrorCode.INTERNAL_ERROR, "Failed to review market.", original=exc) from exc

    try:
        if body.action == "approve":
            notify_market_approved(supabase, market, body.notes)
        else:
            notify_market_denied(supabase, market, body.notes)
    except Exception:
        logger.warning("Review notification failed for market %s", market_id, exc_info=True)

    if body.action == "approve":
        try:
            supabase.rpc("check_and_award_badges", {"p_user_id": market["creator_id"]}).execute()
        except Exception:
            logger.warning("Badge check failed for creator %s", market["creator_id"], exc_info=True)
        return {"market_id": market_id, "status": market["status"], "reviewed_by": market["reviewed_by"]}
    return [market]

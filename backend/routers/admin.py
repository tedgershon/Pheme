import logging
from datetime import UTC, datetime
from typing import Annotated, Literal
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, Query, status
from postgrest.exceptions import APIError

from database import Database
from dependencies import (
    CallerDatabase,
    ServiceDatabase,
    require_admin,
    require_super_admin,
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
    ReviewMarketResponse,
)
from services.market_state_machine import (
    ID_BATCH_SIZE,
    advance_all_due_markets,
    advance_selected_markets,
    due_filters,
    normalize_market_state,
    parse_timestamp,
)
from services.market_totals import market_tallies

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/admin", tags=["admin"], responses=error_responses(400, 401, 403))
EASTERN_TZ = ZoneInfo("America/New_York")

# The review and Resolve Markets queues show at most this many markets, the
# oldest first. The dashboard counts every one (admin_market_queues).
QUEUE_LIMIT = 1000
# Concerns per read of admin_dispute_submissions, below PostgREST's row limit.
SUBMISSION_PAGE_SIZE = 500


@router.post("/markets/resolution-reminders/run")
def run_resolution_reminders(
    _current_user: Annotated[dict, Depends(require_admin)],
    service: ServiceDatabase,
):
    """Run reminder dispatch for unresolved closed markets (admin-only trigger)."""
    reminders_sent = service.rpc("send_resolution_reminders", {}).execute().data
    return {"status": "ok", "reminders_sent": reminders_sent}


def _to_eastern(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=UTC)
    return dt.astimezone(EASTERN_TZ)


@router.get("/stats", response_model=StatsResponse)
def get_stats(
    _current_user: Annotated[dict, Depends(require_admin)],
    caller: CallerDatabase,
):
    """Cumulative platform statistics, aggregated over every row in SQL (admin only)."""
    return _dashboard_rpc(caller, "admin_platform_stats", {})


def _dashboard_rpc(caller: Database, name: str, params: dict) -> dict:
    try:
        return caller.rpc(name, params).execute().data
    except APIError as exc:
        msg = exc.message.lower() if exc.code == "P0001" else ""
        if "only admins" in msg:
            raise AppError(403, ErrorCode.ADMIN_REQUIRED, "Admin access required.", original=exc) from exc
        raise AppError(
            500, ErrorCode.INTERNAL_ERROR, "Failed to load dashboard statistics.", original=exc,
        ) from exc


@router.get("/dashboard/activity", response_model=DashboardActivity)
def get_dashboard_activity(
    _current_user: Annotated[dict, Depends(require_admin)],
    caller: CallerDatabase,
    period: DashboardPeriod = "weekly",
):
    """Users, markets, bets and Tartan Coins traded, aggregated over every row in SQL.

    The period uses the leaderboard's Eastern calendar boundaries (week from Monday)
    and applies to closed markets, bets, bettors and coins traded.
    """
    return _dashboard_rpc(caller, "admin_dashboard_activity", {"p_period": period})


@router.get("/dashboard/queues", response_model=MarketQueues)
def get_market_queues(
    _current_user: Annotated[dict, Depends(require_admin)],
    caller: CallerDatabase,
    service: ServiceDatabase,
):
    """Current approval, dispute, admin-resolution and creator follow-up queues.

    Applies expired transitions first, so each market is counted in the queue it
    has effectively reached.
    """
    advance_all_due_markets(service)
    return _dashboard_rpc(caller, "admin_market_queues", {})


@router.get("/creator-follow-up", response_model=CreatorFollowUpPage)
def list_creator_follow_up(
    _current_user: Annotated[dict, Depends(require_admin)],
    service: ServiceDatabase,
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
def propose_overdue_resolution(
    market_id: str,
    body: AdminProposalRequest,
    current_user: Annotated[dict, Depends(require_admin)],
    service: ServiceDatabase,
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
def list_users(
    _current_user: Annotated[dict, Depends(require_super_admin)],
    service: ServiceDatabase,
    q: Annotated[str | None, Query(max_length=64)] = None,
    after: Annotated[str | None, Query(min_length=1, max_length=255)] = None,
    limit: Annotated[int, Query(ge=1, le=500)] = 200,
):
    """List accounts by Andrew ID, A to Z ignoring case (super admin only).

    ``q`` keeps Andrew IDs that contain it, ignoring case. A page holds at most
    ``limit`` accounts; pass its ``next_cursor`` as ``after`` for the next one.
    API roles cannot read Andrew IDs, so the lookup uses the service credential.
    """
    rows = service.rpc("admin_list_users", {
        "p_query": (q or "").strip() or None, "p_after": after, "p_limit": limit + 1,
    }).execute().data or []
    users = rows[:limit]
    return {"users": users, "next_cursor": users[-1]["andrew_id"] if len(rows) > limit else None}


@router.put("/users/{user_id}/role", response_model=UpdateRoleResponse, responses=error_responses(404))
def update_user_role(
    user_id: str,
    body: UpdateRoleRequest,
    current_user: Annotated[dict, Depends(require_super_admin)],
    service: ServiceDatabase,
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
        target = service.table("profiles").select("id").eq("id", user_id).single().execute()
    except APIError as exc:
        # PostgREST uses the same code for zero rows and multiple rows.
        if exc.code != "PGRST116" or exc.details != "The result contains 0 rows":
            raise
        target = None

    if target is None or target.data is None:
        raise AppError(status.HTTP_404_NOT_FOUND, ErrorCode.NOT_FOUND, "User not found.")

    result = (
        service.table("profiles")
        .update({"role": body.role})
        .eq("id", user_id)
        .execute()
    )

    if result.data == []:
        raise AppError(status.HTTP_404_NOT_FOUND, ErrorCode.NOT_FOUND, "User not found.")

    updated_profile, = result.data
    return updated_profile


@router.post("/markets/{market_id}/backroll", responses=error_responses(404, 409))
def backroll_market(
    market_id: str,
    body: BackrollRequest,
    current_user: Annotated[dict, Depends(require_admin)],
    service: ServiceDatabase,
):
    """Admin backroll: cancel bets placed after a cutoff date and refund bettors."""
    try:
        result = service.rpc("admin_backroll_market", {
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
def admin_resolve_market(
    market_id: str,
    body: ResolveMarketRequest,
    current_user: Annotated[dict, Depends(require_admin)],
    caller: CallerDatabase,
):
    """Admin makes the final YES/NO/AMBIGUOUS call on an admin_review market.

    Settlement, refunds, replay rejection and creator exclusion happen in one SQL
    transaction; the forwarded JWT binds the RPC to this admin.
    """
    try:
        result = caller.rpc("admin_resolve_market", {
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


def _submissions_by_market(caller: Database, market_ids: list[str]) -> dict[str, list[dict]]:
    """Every concern with its submitter and bettor context, oldest first; the RPC refuses non-admins."""
    if not market_ids:
        return {}
    rows: list[dict] = []
    page: list[dict] = []
    try:
        # Page by ID: one read stops at PostgREST's row limit, and a concern
        # filed in the meantime cannot shift another past an offset.
        while not page or len(page) == SUBMISSION_PAGE_SIZE:
            query = caller.rpc("admin_dispute_submissions", {"p_market_ids": market_ids}).order("id")
            if page:
                query = query.gt("id", page[-1]["id"])
            page = query.limit(SUBMISSION_PAGE_SIZE).execute().data or []
            if not page:
                break
            rows += page
    except APIError as exc:
        raise AppError(
            500, ErrorCode.INTERNAL_ERROR, "Failed to load dispute submissions.", original=exc,
        ) from exc
    rows.sort(key=lambda row: (parse_timestamp(row["created_at"]), row["id"]))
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
def list_dispute_cases(
    _current_user: Annotated[dict, Depends(require_admin)],
    caller: CallerDatabase,
    service: ServiceDatabase,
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
        .order("id")
        .range(offset, offset + limit - 1)
        .execute()
    )
    cases = page.data or []
    market_ids = [case["market_id"] for case in cases]
    if not market_ids:
        return {"items": [], "total": page.count or 0, "limit": limit, "offset": offset}

    tallies = market_tallies(caller, market_ids)
    option_market_ids = [
        case["market_id"] for case in cases if case["markets"].get("market_type") == "multichoice"
    ]
    options = (
        caller.table("market_options").select("*").in_("market_id", option_market_ids)
        .order("sort_order").execute()
    ).data if option_market_ids else []
    submissions = _submissions_by_market(caller, market_ids)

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
            "dispute_votes": tallies[market_id]["dispute_votes"],
            "bettor_count": tallies[market_id]["bettor_count"],
        })
    return {"items": items, "total": page.count or 0, "limit": limit, "offset": offset}


@router.get("/markets/admin-review", response_model=list[AdminReviewItem])
def list_admin_review_queue(
    _current_user: Annotated[dict, Depends(require_admin)],
    caller: CallerDatabase,
    service: ServiceDatabase,
):
    """Escalated markets awaiting an admin decision, oldest close date first."""
    # Expired dispute and community votes escalate lazily; apply them before listing.
    advance_all_due_markets(service)

    # Creator Andrew IDs are readable only with the service credential.
    markets = (
        service.table("markets")
        .select("*, creator:profiles!creator_id(andrew_id, username, display_name)")
        .eq("status", "admin_review")
        .order("close_at", desc=False)
        .order("id")
        .limit(QUEUE_LIMIT)
        .execute()
    ).data or []
    market_ids = [market["id"] for market in markets]
    if not market_ids:
        return []

    disputes = (
        caller.table("disputes")
        .select("id, market_id, voting_deadline, created_at")
        .in_("market_id", market_ids)
        .execute()
    ).data or []
    submissions = _submissions_by_market(caller, [row["market_id"] for row in disputes])
    tallies = market_tallies(caller, market_ids)
    options = (
        caller.table("market_options")
        .select("*")
        .in_("market_id", market_ids)
        .order("sort_order")
        .execute()
    ).data or []

    disputes_by_market = {row["market_id"]: row for row in disputes}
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
            **tallies[market_id],
        })
    return queue


def _advance_due_proposals(caller: Database, service: Database) -> None:
    """Deny every proposal whose close date has passed.

    The caller's session selects them, so the service handle only touches
    markets this admin can see. Pages follow the last ID read: a denied proposal
    leaves the set without shifting another past an offset.
    """
    now = datetime.now(tz=UTC)
    for narrow in due_filters({"pending_review"}, now):
        page: list[str] = []
        while not page or len(page) == ID_BATCH_SIZE:
            query = narrow(caller.table("markets").select("id")).order("id")
            if page:
                query = query.gt("id", page[-1])
            page = [row["id"] for row in query.limit(ID_BATCH_SIZE).execute().data or []]
            if not page:
                break
            advance_selected_markets(service, page, now=now)


@router.get("/markets/review")
def list_markets_for_review(
    _current_user: Annotated[dict, Depends(require_admin)],
    caller: CallerDatabase,
    service: ServiceDatabase,
):
    """Markets by review status.

    Each list is one bounded page: the oldest 1,000 pending proposals and the
    latest 50 approved and 50 denied markets. Every due proposal is denied first,
    including those past the page.
    """
    _advance_due_proposals(caller, service)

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
        .order("id")
        .limit(QUEUE_LIMIT)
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


@router.post("/markets/{market_id}/review", response_model=ReviewMarketResponse,
             responses=error_responses(404, 409))
def review_market(
    market_id: str,
    body: ReviewMarketRequest,
    current_user: Annotated[dict, Depends(require_admin)],
    service: ServiceDatabase,
):
    """Admin reviews a proposed market — approve or deny."""
    if body.action == "deny" and not body.notes:
        raise AppError(400, ErrorCode.VALIDATION_FAILED, "Notes are required when denying a market.")

    edits = body.model_dump(mode="json", exclude={"action", "notes"}, exclude_none=True)
    try:
        market = service.rpc("review_market", {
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
            notify_market_approved(service, market, body.notes)
        else:
            notify_market_denied(service, market, body.notes)
    except Exception:
        logger.warning("Review notification failed for market %s", market_id, exc_info=True)

    if body.action == "approve":
        try:
            service.rpc("check_and_award_badges", {"p_user_id": market["creator_id"]}).execute()
        except Exception:
            logger.warning("Badge check failed for creator %s", market["creator_id"], exc_info=True)
        return {"market_id": market_id, "status": market["status"], "reviewed_by": market["reviewed_by"]}
    return [market]

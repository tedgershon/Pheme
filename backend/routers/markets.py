import logging
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from functools import partial
from typing import Annotated, Any
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Query, status
from postgrest.exceptions import APIError
from supabase import Client

from dependencies import (
    get_current_user,
    get_current_user_optional,
    get_supabase_client,
    get_supabase_service_client,
    get_user_token,
    user_auth,
)
from market_linter import lint_market_fields
from observability import AppError, ErrorCode
from schemas.dispute import (
    CastVoteRequest,
    CastVoteResponse,
    DisputeEligibility,
    DisputeResponse,
    DisputeSubmissionList,
    DisputeSubmissionResponse,
    FileDisputeRequest,
    VoteResponse,
)
from schemas.errors import error_responses
from schemas.market import (
    MARKET_CATEGORIES,
    CreateMarketRequest,
    MarketResponse,
    ProposeResolutionRequest,
    ProposeResolutionResponse,
    normalize_category,
)
from services.market_slugs import is_market_id
from services.market_state_machine import (
    advance_market_rows,
    advance_selected_markets,
    due_filters,
    due_markets,
    normalize_market_state,
    parse_timestamp,
    statuses_crossing,
)

router = APIRouter(prefix="/api/markets", tags=["markets"])
logger = logging.getLogger(__name__)
EASTERN_TZ = ZoneInfo("America/New_York")


def _to_eastern(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=UTC)
    return dt.astimezone(EASTERN_TZ)

def _current_rows(markets: list[dict], service: Client) -> list[dict]:
    """These markets after their due transitions, in order; a vanished one is left out.

    Pass only rows the caller may see: the selected path reads and writes with
    the service credential.
    """
    return advance_selected_markets(service, [market["id"] for market in markets])


# ── Market CRUD ──────────────────────────────────────────────


def _attach_options(markets: list[dict], supabase: Client) -> list[dict]:
    """For multichoice markets, fetch and attach their options."""
    mc_ids = [m["id"] for m in markets if m.get("market_type") == "multichoice"]
    if not mc_ids:
        return markets

    options_result = (
        supabase.table("market_options")
        .select("*")
        .in_("market_id", mc_ids)
        .order("sort_order")
        .execute()
    )
    options_by_market: dict[str, list[dict]] = {}
    for opt in options_result.data or []:
        options_by_market.setdefault(opt["market_id"], []).append(opt)

    for m in markets:
        if m.get("market_type") == "multichoice":
            m["options"] = options_by_market.get(m["id"], [])

    return markets


PRIVATE_STATUSES = {"pending_review", "denied"}


def _can_read_market(market: dict, user: dict | None) -> bool:
    return market.get("status") not in PRIVATE_STATUSES or bool(
        user and (market.get("creator_id") == user["id"] or user.get("role") in {"admin", "super_admin"})
    )


# Rows per read of due candidates; below PostgREST's 1,000-row cap, so a short
# read means there are no more.
CANDIDATE_READ_SIZE = 500


def _read_all(build: Callable[[], Any]) -> list[dict]:
    """Every row of a query, read in ranges; ``build`` returns a fresh ordered query."""
    rows: list[dict] = []
    while True:
        chunk = build().range(len(rows), len(rows) + CANDIDATE_READ_SIZE - 1).execute().data or []
        rows += chunk
        if len(chunk) < CANDIDATE_READ_SIZE:
            return rows


def _list_position(market: dict) -> tuple[timedelta, str]:
    """Sort key matching the list's database order: newest first, then ID."""
    return datetime.max.replace(tzinfo=UTC) - parse_timestamp(market["created_at"]), market["id"]


@router.get("", response_model=list[MarketResponse])
async def list_markets(
    market_status: str | None = Query(None, alias="status"),
    category: str | None = None,
    limit: int = Query(50, ge=1, le=100),
    offset: int = Query(0, ge=0),
    *,
    supabase: Annotated[Client, Depends(get_supabase_client)],
    service: Annotated[Client, Depends(get_supabase_service_client)],
    current_user: Annotated[dict | None, Depends(get_current_user_optional)],
    token: str | None = Depends(get_user_token),
):
    if category:
        category = normalize_category(category)
        if category not in MARKET_CATEGORIES:
            return []
    private = market_status in PRIVATE_STATUSES
    if private and current_user is None:
        return []
    owner_only = private and current_user.get("role") not in {"admin", "super_admin"}

    def is_listed(market: dict) -> bool:
        status = market.get("status")
        matches = status == market_status if market_status else status not in PRIVATE_STATUSES
        return matches and _can_read_market(market, current_user)

    # A page holds the markets whose current state matches the filter. Due
    # markets in these statuses can move into or out of it (an expired open
    # market is closed), so they are advanced before the page is final.
    crossing = statuses_crossing({market_status} if market_status else PRIVATE_STATUSES)
    now = datetime.now(tz=UTC)

    # Scope every read with the caller's session before any privileged read,
    # including when the server key bypasses RLS: only markets the caller can
    # see are planned and advanced with the service client.
    with user_auth(supabase, token if current_user else None):

        def scoped():
            query = supabase.table("markets").select("*")
            if owner_only:
                query = query.eq("creator_id", current_user["id"])
            if category:
                query = query.contains("categories", [category])
            return query

        def ordered(query):
            # The ID keeps pages stable when markets share a creation time.
            return query.order("created_at", desc=True).order("id")

        def read_page() -> list[dict]:
            query = scoped()
            if market_status:
                query = query.eq("status", market_status)
            else:
                query = query.not_.in_("status", sorted(PRIVATE_STATUSES))
            return ordered(query).range(offset, offset + limit - 1).execute().data or []

        def build_due_query(narrow, last: dict | None):
            query = narrow(scoped())
            if last is not None:
                query = query.gte("created_at", last["created_at"])
            return ordered(query)

        def due_through(last: dict | None) -> list[dict]:
            """Due markets in list order, up to the page's last market when it is full."""
            rows = [
                row
                for status in crossing
                for narrow in due_filters(status, now)
                for row in _read_all(partial(build_due_query, narrow, last))
                if last is None or _list_position(row) <= _list_position(last)
            ]
            return due_markets(service, sorted(rows, key=_list_position), now)

        # Advance the due markets that can change which markets fill the page and
        # read it again, until a check finds none and the page has not changed:
        # another request may advance one between the two reads. Going a page at
        # a time in list order leaves due markets after the page to later requests.
        page = read_page()
        attempted: set[str] = set()
        while crossing:
            due = [market for market in due_through(page[-1] if len(page) == limit else None)
                   if market["id"] not in attempted]
            for market in due[:limit]:
                attempted.add(market["id"])
                normalize_market_state(service, market["id"], now=now)
            checked, page = page, read_page()
            if not due and [market["id"] for market in page] == [market["id"] for market in checked]:
                break

        markets = [market for market in advance_market_rows(service, page, now) if is_listed(market)]
        return _attach_options(markets, supabase)


TRENDING_MIN_VOLUME = 100
TRENDING_RECENCY_DAYS = 7


def _pool_volume(market: dict) -> float:
    """Coins staked: option pools on legacy multichoice markets, else Yes plus No."""
    if market.get("market_type") == "multichoice":
        return sum(option["pool_total"] for option in market.get("options") or [])
    return market["yes_pool_total"] + market["no_pool_total"]


@router.get("/hot", response_model=list[MarketResponse])
async def get_hot_markets(
    limit: int = Query(5, ge=1, le=10),
    *,
    supabase: Annotated[Client, Depends(get_supabase_client)],
    service: Annotated[Client, Depends(get_supabase_service_client)],
    _current_user: Annotated[dict | None, Depends(get_current_user_optional)],
):
    """Top markets by total coin volume (yes_pool + no_pool)."""
    result = (
        supabase.table("markets")
        .select("*")
        .eq("status", "open")
        .execute()
    )
    markets = result.data or []
    markets.sort(key=lambda m: m["yes_pool_total"] + m["no_pool_total"], reverse=True)
    transitioned = _current_rows(markets[:limit], service)
    return _attach_options(transitioned, supabase)


@router.get("/trending", response_model=list[MarketResponse])
async def get_trending_markets(
    limit: int = Query(3, ge=1, le=10),
    *,
    supabase: Annotated[Client, Depends(get_supabase_client)],
    service: Annotated[Client, Depends(get_supabase_service_client)],
    _current_user: Annotated[dict | None, Depends(get_current_user_optional)],
):
    """Trending markets, falling back so the list is empty only without public markets.

    1. Open markets from the last seven days: those with at least
       ``TRENDING_MIN_VOLUME`` coins in the Yes/No pool first (newest, then
       volume), then the other recent ones, newest first.
    2. When there are none, older open markets by pool size, then newest, then ID.
    3. When no market is open, the newest publicly listed markets in their
       current lifecycle state, then ID.
    """
    now = datetime.now(tz=UTC)
    # An open market past close_at is closed in effect; it moves on when normalized.
    open_markets = [
        market for market in (supabase.table("markets").select("*").eq("status", "open").execute().data or [])
        if (close_at := parse_timestamp(market.get("close_at"))) is None or close_at > now
    ]

    cutoff = now - timedelta(days=TRENDING_RECENCY_DAYS)
    recent = [market for market in open_markets if parse_timestamp(market["created_at"]) >= cutoff]
    if recent:
        qualified = [m for m in recent if (m["yes_pool_total"] + m["no_pool_total"]) >= TRENDING_MIN_VOLUME]
        qualified.sort(key=lambda m: (m["created_at"], m["yes_pool_total"] + m["no_pool_total"]), reverse=True)
        remaining = [m for m in recent if m not in qualified]
        remaining.sort(key=lambda m: m["created_at"], reverse=True)
        picks = (qualified + remaining)[:limit]
    elif open_markets:
        _attach_options(open_markets, supabase)
        picks = sorted(open_markets, key=lambda m: m["id"])
        picks.sort(key=lambda m: parse_timestamp(m["created_at"]), reverse=True)
        picks.sort(key=_pool_volume, reverse=True)
        picks = picks[:limit]
    else:
        picks = (
            supabase.table("markets")
            .select("*")
            .not_.in_("status", sorted(PRIVATE_STATUSES))
            .order("created_at", desc=True)
            .order("id")
            .limit(limit)
            .execute()
            .data
            or []
        )

    markets = [m for m in _current_rows(picks, service) if m.get("status") not in PRIVATE_STATUSES]
    return _attach_options(markets, supabase)


@router.get("/top", response_model=list[MarketResponse])
async def get_top_markets(
    limit: int = Query(3, ge=1, le=10),
    *,
    supabase: Annotated[Client, Depends(get_supabase_client)],
    service: Annotated[Client, Depends(get_supabase_service_client)],
    _current_user: Annotated[dict | None, Depends(get_current_user_optional)],
):
    """Top markets by total coin investment volume."""
    result = (
        supabase.table("markets")
        .select("*")
        .eq("status", "open")
        .execute()
    )
    markets = result.data or []
    markets.sort(key=lambda m: m["yes_pool_total"] + m["no_pool_total"], reverse=True)
    transitioned = _current_rows(markets[:limit], service)
    return _attach_options(transitioned, supabase)


@router.get("/{market_id}", response_model=MarketResponse, responses=error_responses(404))
async def get_market(
    market_id: str,
    supabase: Annotated[Client, Depends(get_supabase_client)],
    service: Annotated[Client, Depends(get_supabase_service_client)],
    current_user: Annotated[dict | None, Depends(get_current_user_optional)],
    token: str | None = Depends(get_user_token),
):
    """One market by its UUID or its slug, with the same visibility for both."""
    column = "id" if is_market_id(market_id) else "slug"
    with user_auth(supabase, token if current_user else None):
        try:
            result = supabase.table("markets").select("*").eq(column, market_id).single().execute()
        except APIError as exc:
            if exc.code == "PGRST116":
                raise AppError(404, ErrorCode.MARKET_NOT_FOUND, "Market not found.") from exc
            raise

        if not result.data or not _can_read_market(result.data, current_user):
            raise AppError(404, ErrorCode.MARKET_NOT_FOUND, "Market not found.")

        markets = _current_rows([result.data], service)
        if not markets or not _can_read_market(markets[0], current_user):
            raise AppError(404, ErrorCode.MARKET_NOT_FOUND, "Market not found.")
        return _attach_options(markets, supabase)[0]


@router.post(
    "", response_model=MarketResponse, status_code=status.HTTP_201_CREATED, responses=error_responses(400, 401)
)
async def create_market(
    body: CreateMarketRequest,
    current_user: Annotated[dict, Depends(get_current_user)],
    service: Annotated[Client, Depends(get_supabase_service_client)],
    supabase: Annotated[Client, Depends(get_supabase_client)],
    token: str | None = Depends(get_user_token),
):
    if body.market_type == "multichoice":
        raise AppError(400, ErrorCode.MULTICHOICE_DISABLED, "Only binary YES/NO markets are supported.")

    linted = lint_market_fields(body)

    market_row = {
        "title": linted.title,
        "description": linted.description,
        "creator_id": current_user["id"],
        "close_at": _to_eastern(linted.close_at).isoformat(),
        "resolution_criteria": linted.resolution_criteria,
        "categories": linted.categories,
        "official_source": linted.official_source,
        "yes_criteria": linted.yes_criteria,
        "no_criteria": linted.no_criteria,
        "ambiguity_criteria": linted.ambiguity_criteria,
        "link": linted.link,
        "status": "pending_review",
        "market_type": linted.market_type,
    }

    result = service.table("markets").insert(market_row).execute()
    if not result.data:
        raise AppError(500, ErrorCode.INTERNAL_ERROR, "Failed to create market.")

    market = result.data[0]
    with user_auth(supabase, token):
        try:
            supabase.rpc(
                "notify_admins_market_submitted",
                {"p_market_id": market["id"]},
            ).execute()
        except Exception:
            logger.exception("notify_admins_market_submitted RPC failed")

    return market


# ── Resolution Flow ──────────────────────────────────────────


@router.post(
    "/{market_id}/resolve", response_model=ProposeResolutionResponse, responses=error_responses(400, 401, 403, 404)
)
async def propose_resolution(
    market_id: str,
    body: ProposeResolutionRequest,
    current_user: Annotated[dict, Depends(get_current_user)],
    service: Annotated[Client, Depends(get_supabase_service_client)],
):
    """Creator proposes an outcome. Starts 24h dispute window — no payout yet."""
    normalize_market_state(service, market_id)
    try:
        result = service.rpc("propose_resolution", {
            "p_market_id": market_id,
            "p_outcome": body.outcome,
            "p_proposer_id": current_user["id"],
        }).execute()
        return result.data
    except APIError as exc:
        msg = exc.message.lower() if exc.code == "P0001" else ""
        extras = {"market_id": market_id, "outcome": body.outcome}
        if "not found" in msg:
            raise AppError(
                404, ErrorCode.MARKET_NOT_FOUND, "Market not found.",
                original=exc, extras=extras,
            ) from exc
        if "creator" in msg:
            raise AppError(
                403, ErrorCode.RESOLUTION_NOT_CREATOR, "Only the market creator can do this.",
                original=exc, extras=extras,
            ) from exc
        if "closed" in msg:
            raise AppError(
                400, ErrorCode.MARKET_NOT_CLOSED, "Market must be closed before it can be resolved.",
                original=exc, extras=extras,
            ) from exc
        raise AppError(
            500, ErrorCode.INTERNAL_ERROR, "Failed to propose resolution.",
            original=exc, extras=extras,
        ) from exc


@router.post(
    "/{market_id}/community-resolution", response_model=MarketResponse, responses=error_responses(400, 401, 403, 404)
)
async def start_community_resolution(
    market_id: str,
    current_user: Annotated[dict, Depends(get_current_user)],
    service: Annotated[Client, Depends(get_supabase_service_client)],
):
    """Creator starts the 24h community-resolution flow on a just-closed market."""
    market = normalize_market_state(service, market_id)
    if not market or not _can_read_market(market, current_user):
        raise AppError(404, ErrorCode.MARKET_NOT_FOUND, "Market not found.")

    if market.get("creator_id") != current_user.get("id"):
        raise AppError(403, ErrorCode.RESOLUTION_NOT_CREATOR, "Only the market creator can do this.")

    if market.get("status") == "pending_resolution" and not market.get("proposed_outcome"):
        return market

    if market.get("status") != "closed":
        raise AppError(
            400, ErrorCode.MARKET_NOT_CLOSED,
            "Market must be closed before it can be resolved.",
        )

    update_payload: dict[str, str | None] = {
        "status": "pending_resolution",
        "proposed_outcome": None,
        "admin_proposer_id": None, "admin_proposer_name": None, "proposal_evidence": None,
        "proposed_at": None,
        "dispute_deadline": None,
        "resolution_window_end": (
            datetime.now(tz=UTC) + timedelta(hours=24)
        ).isoformat(),
    }

    # Creators have no UPDATE policy on markets, so the checked transition is
    # a trusted server write; the status guard keeps it from racing another.
    updated = (
        service.table("markets")
        .update(update_payload)
        .eq("id", market_id)
        .eq("status", "closed")
        .execute()
    )
    if not updated.data:
        # A proposal or another community start may have won the guarded update.
        current = normalize_market_state(service, market_id)
        if current and current.get("status") != "closed":
            if current["status"] == "pending_resolution" and not current.get("proposed_outcome"):
                return current
            raise AppError(400, ErrorCode.MARKET_NOT_CLOSED, "Market must be closed before it can be resolved.")
        raise AppError(500, ErrorCode.INTERNAL_ERROR, "Failed to start community resolution.")
    return updated.data[0]


# ── Disputes ─────────────────────────────────────────────────


@router.post(
    "/{market_id}/dispute", response_model=DisputeSubmissionResponse, responses=error_responses(400, 401, 403, 404, 409)
)
async def file_dispute(
    market_id: str,
    body: FileDisputeRequest,
    current_user: Annotated[dict, Depends(get_current_user)],
    supabase: Annotated[Client, Depends(get_supabase_client)],
    service: Annotated[Client, Depends(get_supabase_service_client)],
    token: str | None = Depends(get_user_token),
):
    """Submit a concern. The first one opens the market's dispute case; later ones
    join it until its voting deadline. One submission per user, never amended."""
    normalize_market_state(service, market_id)
    with user_auth(supabase, token):
        try:
            result = supabase.rpc("file_dispute", {
                "p_market_id": market_id,
                "p_submitter_id": current_user["id"],
                "p_explanation": body.explanation,
            }).execute()

            rpc_data = result.data
            if not isinstance(rpc_data, dict) or not rpc_data.get("id"):
                raise AppError(500, ErrorCode.INTERNAL_ERROR, "Failed to file dispute.")
            return rpc_data
        except Exception as exc:
            if isinstance(exc, HTTPException):
                raise
            msg = str(exc).lower()
            extras = {"market_id": market_id}
            if "own admin proposal" in msg:
                raise AppError(403, ErrorCode.PROPOSER_RESTRICTED, "Another participant must review your proposal.", original=exc) from exc
            if "creator cannot" in msg:
                raise AppError(403, ErrorCode.DISPUTE_CREATOR_RESTRICTED, "Market creators cannot vote on disputes for their own market, and can file a concern only against an admin's proposal.", original=exc, extras=extras) from exc
            if "signed-in user" in msg:
                raise AppError(403, ErrorCode.FORBIDDEN, "Disputes can only be filed as yourself.", original=exc, extras=extras) from exc
            if "explanation must be" in msg:
                raise AppError(422, ErrorCode.VALIDATION_FAILED, "Explanation must be 1 to 1000 characters.", original=exc, extras=extras) from exc
            if "proposal and dispute deadline" in msg:
                raise AppError(400, ErrorCode.MARKET_NOT_PENDING_RESOLUTION, "Market is not in its resolution period.", original=exc, extras=extras) from exc
            if "already submitted" in msg:
                raise AppError(
                    409, ErrorCode.DISPUTE_ALREADY_FILED, "You have already submitted a concern for this market.",
                    original=exc, extras=extras,
                ) from exc
            if "dispute not found" in msg:
                raise AppError(404, ErrorCode.DISPUTE_NOT_FOUND, "No dispute found for this market.", original=exc, extras=extras) from exc
            if "not found" in msg:
                raise AppError(
                    404, ErrorCode.MARKET_NOT_FOUND, "Market not found.",
                    original=exc, extras=extras,
                ) from exc
            if "pending_resolution" in msg:
                raise AppError(
                    400, ErrorCode.MARKET_NOT_PENDING_RESOLUTION, "Market is not in its resolution period.",
                    original=exc, extras=extras,
                ) from exc
            if "expired" in msg:
                raise AppError(
                    409, ErrorCode.RESOLUTION_WINDOW_EXPIRED, "The resolution window has expired.",
                    original=exc, extras=extras,
                ) from exc
            if "unique" in msg or "duplicate" in msg:
                raise AppError(
                    409, ErrorCode.DISPUTE_ALREADY_FILED, "You have already submitted a concern for this market.",
                    original=exc, extras=extras,
                ) from exc
            raise AppError(
                500, ErrorCode.INTERNAL_ERROR, "Failed to file dispute.",
                original=exc, extras=extras,
            ) from exc


def _market_dispute(supabase: Client, market_id: str, columns: str) -> dict:
    try:
        row = supabase.table("disputes").select(columns).eq("market_id", market_id).single().execute().data
    except APIError as exc:
        if exc.code != "PGRST116":
            raise
        row = None
    if not row:
        raise AppError(404, ErrorCode.DISPUTE_NOT_FOUND, "No dispute found for this market.")
    return row


@router.get("/{market_id}/dispute", response_model=DisputeResponse, responses=error_responses(404))
async def get_dispute(
    market_id: str,
    supabase: Annotated[Client, Depends(get_supabase_client)],
    _current_user: Annotated[dict | None, Depends(get_current_user_optional)],
):
    """Get the active dispute for a market."""
    return _market_dispute(supabase, market_id, "*")


@router.get("/{market_id}/dispute/submissions", response_model=DisputeSubmissionList)
async def list_dispute_submissions(
    market_id: str,
    supabase: Annotated[Client, Depends(get_supabase_client)],
    _current_user: Annotated[dict | None, Depends(get_current_user_optional)],
    token: str | None = Depends(get_user_token),
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
):
    """Public concerns filed under a market's dispute, oldest first. Explanations are
    visible to everyone; submitters are not. `is_mine` flags the caller's own row."""
    with user_auth(supabase, token):
        try:
            result = supabase.rpc("list_dispute_submissions", {
                "p_market_id": market_id, "p_limit": limit, "p_offset": offset,
            }).execute()
        except APIError as exc:
            raise AppError(
                500, ErrorCode.INTERNAL_ERROR, "Failed to load dispute submissions.",
                original=exc, extras={"market_id": market_id},
            ) from exc
    return result.data


@router.get(
    "/{market_id}/dispute/eligibility", response_model=DisputeEligibility, responses=error_responses(400, 401, 404)
)
async def get_dispute_eligibility(
    market_id: str,
    current_user: Annotated[dict, Depends(get_current_user)],
    supabase: Annotated[Client, Depends(get_supabase_client)],
    token: str | None = Depends(get_user_token),
):
    """Whether the caller may vote on this market's dispute. Reports only the caller's
    own relationship to the market; the vote RPC remains the gate."""
    user_id = current_user["id"]
    with user_auth(supabase, token):
        market = (
            supabase.table("markets").select("creator_id,admin_proposer_id").eq("id", market_id).limit(1).execute()
        )
        if not market.data:
            raise AppError(404, ErrorCode.MARKET_NOT_FOUND, "Market not found.")
        is_creator = market.data[0].get("creator_id") == user_id

        # Same rule as cast_dispute_vote: a current bet, or a bet-placement ledger
        # entry left behind by a refund. Users can read their own transactions.
        is_bettor = bool(
            supabase.table("bets").select("id")
            .eq("market_id", market_id).eq("user_id", user_id).limit(1).execute().data
        ) or bool(
            supabase.table("transactions").select("id")
            .eq("market_id", market_id).eq("user_id", user_id)
            .eq("transaction_type", "bet_placement").limit(1).execute().data
        )

        votes = (
            supabase.table("resolution_votes").select("selected_outcome")
            .eq("market_id", market_id).eq("voter_id", user_id).limit(1).execute()
        )
    vote = votes.data[0]["selected_outcome"] if votes.data else None
    return {
        "is_creator": is_creator,
        "is_bettor": is_bettor,
        "vote": vote,
        "can_vote": not (is_creator or market.data[0].get("admin_proposer_id") == user_id or is_bettor or vote),
    }


@router.post(
    "/{market_id}/dispute/vote", response_model=CastVoteResponse, responses=error_responses(400, 401, 403, 404, 409)
)
async def cast_vote(
    market_id: str,
    body: CastVoteRequest,
    current_user: Annotated[dict, Depends(get_current_user)],
    supabase: Annotated[Client, Depends(get_supabase_client)],
    service: Annotated[Client, Depends(get_supabase_service_client)],
):
    """Cast a vote on a dispute. Only neutral users (not creator, not bettors) can vote."""
    normalize_market_state(service, market_id)
    # Look up the dispute for this market
    dispute = _market_dispute(supabase, market_id, "id")

    try:
        result = service.rpc("cast_dispute_vote", {
            "p_dispute_id": dispute["id"],
            "p_voter_id": current_user["id"],
            "p_vote": body.vote,
        }).execute()
        return result.data
    except APIError as exc:
        msg = exc.message.lower() if exc.code == "P0001" else ""
        extras = {"market_id": market_id, "dispute_id": dispute["id"], "vote": body.vote}
        if "own admin proposal" in msg:
            raise AppError(403, ErrorCode.PROPOSER_RESTRICTED, "Another participant must review your proposal.", original=exc) from exc
        if "creator" in msg:
            raise AppError(
                403, ErrorCode.DISPUTE_CREATOR_RESTRICTED, "Market creators cannot vote on disputes for their own market, and can file a concern only against an admin's proposal.",
                original=exc, extras=extras,
            ) from exc
        if "bets" in msg or "bettor" in msg:
            raise AppError(
                403, ErrorCode.DISPUTE_BETTOR_RESTRICTED,
                "Bettors cannot vote on disputes for markets they bet on.",
                original=exc, extras=extras,
            ) from exc
        if "expired" in msg:
            raise AppError(
                409, ErrorCode.RESOLUTION_WINDOW_EXPIRED, "The resolution window has expired.",
                original=exc, extras=extras,
            ) from exc
        if exc.code == "23505" or "unique" in msg or "duplicate" in msg:
            raise AppError(
                409, ErrorCode.DISPUTE_VOTE_DUPLICATE, "You've already voted.",
                original=exc, extras=extras,
            ) from exc
        raise AppError(
            500, ErrorCode.INTERNAL_ERROR, "Failed to cast vote.",
            original=exc, extras=extras,
        ) from exc


@router.get("/{market_id}/dispute/votes", response_model=list[VoteResponse], responses=error_responses(404))
async def list_votes(
    market_id: str,
    supabase: Annotated[Client, Depends(get_supabase_client)],
    _current_user: Annotated[dict | None, Depends(get_current_user_optional)],
):
    """List all votes on a market's dispute."""
    dispute = _market_dispute(supabase, market_id, "id")

    result = (
        supabase.table("resolution_votes")
        .select("*")
        .eq("dispute_id", dispute["id"])
        .order("created_at", desc=False)
        .execute()
    )
    return result.data or []

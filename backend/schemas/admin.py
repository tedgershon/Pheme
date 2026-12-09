from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, StringConstraints

from schemas.market import MarketResponse


class BackrollRequest(BaseModel):
    cutoff_date: datetime
    close_market: bool = True


class StatsResponse(BaseModel):
    total_users: int
    users_by_role: dict[str, int]
    total_markets: int
    markets_by_status: dict[str, int]
    total_tartan_coins_traded: float
    total_active_bets: int


DashboardPeriod = Literal["weekly", "monthly", "all_time"]


class DashboardUsers(BaseModel):
    total: int
    users: int
    # Admins and super admins.
    admins: int


class DashboardMarkets(BaseModel):
    """`total` covers every status and `open_now` is current; only the closed count uses the period."""

    total: int
    open_now: int
    closed_in_period: int


class DashboardBets(BaseModel):
    """Bets placed in the period, split by current state: `active` + `past` = `total`."""

    total: int
    active: int
    past: int
    bettors: int


class DashboardActivity(BaseModel):
    period: DashboardPeriod
    # Eastern start of the week (Monday) or month; null for all time.
    period_start: datetime | None = None
    generated_at: datetime
    users: DashboardUsers
    markets: DashboardMarkets
    bets: DashboardBets
    tartan_coins_traded: float


class QueueAge(BaseModel):
    count: int
    # When the longest wait started; null for an empty queue.
    oldest_at: datetime | None = None


class DisputeQueue(BaseModel):
    count: int
    # The earliest running dispute vote's deadline.
    next_deadline_at: datetime | None = None


class MarketQueues(BaseModel):
    """Current queue sizes; independent of the activity period."""

    generated_at: datetime
    awaiting_approval: QueueAge
    disputes_to_monitor: DisputeQueue
    awaiting_resolution: QueueAge
    creator_follow_up: QueueAge
    awaiting_creator: QueueAge
    # The next deadline that can move a market between queues.
    next_change_at: datetime | None = None


class CreatorFollowUpItem(BaseModel):
    id: str
    slug: str
    title: str
    close_at: datetime
    resolution_criteria: str


class CreatorFollowUpPage(BaseModel):
    items: list[CreatorFollowUpItem]
    total: int


class AdminProposalRequest(BaseModel):
    outcome: Literal["YES", "NO"]
    evidence: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]


class DirectoryUser(BaseModel):
    id: str
    andrew_id: str
    username: str | None = None
    display_name: str | None = None
    role: str
    created_at: str


class UserDirectoryPage(BaseModel):
    users: list[DirectoryUser]
    # The last Andrew ID on this page, to pass as ``after``; null on the last page.
    next_cursor: str | None = None


class UpdateRoleRequest(BaseModel):
    role: str


class UpdateRoleResponse(BaseModel):
    id: str
    andrew_id: str
    username: str | None = None
    display_name: str | None = None
    role: str


class AdminReviewPerson(BaseModel):
    andrew_id: str | None = None
    username: str | None = None
    display_name: str | None = None


class AdminDisputeSubmission(BaseModel):
    """A concern with its submitter, visible only to admins."""

    id: str
    explanation: str
    created_at: datetime
    submitter: AdminReviewPerson
    # active: still holds a bet; refunded: bet-placement ledger entry but no bet left.
    bettor_context: Literal["none", "active", "refunded"]


class AdminReviewDispute(BaseModel):
    id: str
    voting_deadline: datetime
    created_at: datetime
    submission_count: int = 0
    submissions: list[AdminDisputeSubmission] = []


class VoteTally(BaseModel):
    yes: int = 0
    no: int = 0


class AdminReviewItem(BaseModel):
    """One escalated market with the evidence an admin needs to adjudicate it."""

    market: MarketResponse
    creator: AdminReviewPerson | None = None
    escalation: Literal["dispute", "community"]
    dispute: AdminReviewDispute | None = None
    dispute_votes: VoteTally
    community_votes: VoteTally
    bettor_count: int


class AdminDisputeCase(BaseModel):
    """One market-level dispute case with every submitted concern."""

    dispute_id: str
    opened_at: datetime
    voting_deadline: datetime
    market: MarketResponse
    creator: AdminReviewPerson | None = None
    submission_count: int
    submissions: list[AdminDisputeSubmission]
    dispute_votes: VoteTally
    bettor_count: int


class AdminDisputeCasePage(BaseModel):
    items: list[AdminDisputeCase]
    total: int
    limit: int
    offset: int

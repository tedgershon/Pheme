import re
from datetime import UTC, datetime, timedelta
from enum import Enum
from typing import Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    ValidationError,
    field_validator,
    model_validator,
)

MAX_MARKET_TITLE_LENGTH = 120
MAX_MARKET_DESCRIPTION_LENGTH = 800
MAX_MARKET_RESOLUTION_LENGTH = 800
MAX_MARKET_OFFICIAL_SOURCE_LENGTH = 200
MAX_MARKET_CRITERIA_LENGTH = 400
MAX_MARKET_LINK_LENGTH = 500
MAX_MARKET_OPTION_LENGTH = 80
MAX_MARKET_REVIEW_NOTES_LENGTH = 1000

# The only categories a market may have; the markets_categories_check database
# constraint holds the same list. "All" means no specific topic, so it is the
# default and is never combined with another category.
MARKET_CATEGORIES = (
    "All",
    "Buggy",
    "Academics",
    "Greek Life",
    "Sports",
    "Carnival",
    "Clubs",
    "Events",
    "Dining",
)
DEFAULT_MARKET_CATEGORY = MARKET_CATEGORIES[0]
# Categories that name a topic, and so can be ranked on their own.
TOPIC_CATEGORIES = MARKET_CATEGORIES[1:]
# Existing clients still send the name that "All" replaced.
_CATEGORY_ALIASES = {"General": DEFAULT_MARKET_CATEGORY}

# Every close date the API accepts, on creation or as a review edit, must fall
# within [now + MIN, now + MAX_CLOSE_AT_YEARS calendar years]. A review that leaves
# the date unchanged keeps it.
MIN_CLOSE_AT_DELTA = timedelta(hours=1)
MAX_CLOSE_AT_YEARS = 2

_URL_PATTERN = re.compile(r"^https?://[^\s/$.?#].[^\s]*$")
# A leading "name:" is a scheme unless digits follow, as in a "host:8080" port.
_SCHEME_PREFIX = re.compile(r"^[A-Za-z][A-Za-z0-9+.-]*:(?!\d)")


def _normalize_link(v: str | None) -> str | None:
    """Trim, add https:// to scheme-less input, then enforce the http(s) format and length."""
    if v is None or v.strip() == "":
        return None
    v = v.strip()
    if not _SCHEME_PREFIX.match(v):
        v = f"https://{v}"
    if len(v) > MAX_MARKET_LINK_LENGTH:
        raise ValueError(f"Link must be {MAX_MARKET_LINK_LENGTH} characters or fewer")
    if not _URL_PATTERN.match(v):
        raise ValueError("Invalid URL format. Must start with http:// or https://")
    return v


def normalize_category(v: str) -> str:
    """Trim a category name and replace a retired name with its current one."""
    v = v.strip()
    return _CATEGORY_ALIASES.get(v, v)


def _validate_category(v: str) -> str:
    v = v.strip()
    if v not in MARKET_CATEGORIES:
        raise ValueError(f"Category must be one of: {', '.join(MARKET_CATEGORIES)}")
    return v


def validate_topic_category(v: str) -> str:
    v = normalize_category(v)
    if v not in TOPIC_CATEGORIES:
        raise ValueError(f"Category must be one of: {', '.join(TOPIC_CATEGORIES)}")
    return v


def add_calendar_years(moment: datetime, years: int) -> datetime:
    """Return the same UTC month, day and time `years` later (the anniversary).

    February 29 has no anniversary in a non-leap year, so it falls back to
    February 28. The frontend (`addCalendarYears`) uses the same rule.
    """
    try:
        return moment.replace(year=moment.year + years)
    except ValueError:
        return moment.replace(year=moment.year + years, day=28)


def _validate_close_at_window(v: datetime) -> datetime:
    # Normalize to UTC so the window matches DB timestamptz regardless of server TZ.
    if v.tzinfo is None:
        v = v.replace(tzinfo=UTC)
    else:
        v = v.astimezone(UTC)
    now = datetime.now(UTC)
    if v < now + MIN_CLOSE_AT_DELTA:
        raise ValueError("close_at must be at least 1 hour in the future")
    if v > add_calendar_years(now, MAX_CLOSE_AT_YEARS):
        raise ValueError(
            f"close_at must be no more than {MAX_CLOSE_AT_YEARS} years in the future"
        )
    return v


class MarketStatus(str, Enum):
    PENDING_REVIEW = "pending_review"
    OPEN = "open"
    CLOSED = "closed"
    PENDING_RESOLUTION = "pending_resolution"
    DISPUTED = "disputed"
    ADMIN_REVIEW = "admin_review"
    RESOLVED = "resolved"
    DENIED = "denied"


class _CategorySelection(BaseModel):
    """A market's categories, sent as a list or as the older single value.

    After validation only ``categories`` is set; the first entry is the one
    older clients see as ``category``.
    """

    category: str | None = None
    categories: list[str] | None = None

    @model_validator(mode="before")
    @classmethod
    def require_one_category_input(cls, data):
        if isinstance(data, dict) and "category" in data and "categories" in data:
            raise ValidationError.from_exception_data(cls.__name__, [{
                "type": "value_error",
                "loc": ("categories",),
                "input": data["categories"],
                "ctx": {"error": ValueError("Send either categories or category, not both")},
            }])
        return data

    @field_validator("category")
    @classmethod
    def validate_category(cls, v: str | None) -> str | None:
        return None if v is None else _validate_category(normalize_category(v))

    @field_validator("categories")
    @classmethod
    def validate_categories(cls, v: list[str] | None) -> list[str]:
        if not v:
            raise ValueError("Select at least one category")
        categories = [_validate_category(item) for item in v]
        if len(set(categories)) != len(categories):
            raise ValueError("Categories must not repeat")
        if DEFAULT_MARKET_CATEGORY in categories and len(categories) > 1:
            raise ValueError(f'"{DEFAULT_MARKET_CATEGORY}" cannot be combined with other categories')
        return categories

    @model_validator(mode="after")
    def fold_single_category(self):
        if self.category is not None:
            self.categories, self.category = [self.category], None
        return self


class CreateMarketRequest(_CategorySelection):
    title: str
    description: str
    close_at: datetime
    close_timezone: str | None = None
    resolution_criteria: str
    official_source: str
    yes_criteria: str | None = None
    no_criteria: str | None = None
    ambiguity_criteria: str | None = None
    link: str | None = None
    market_type: Literal["binary", "multichoice"]
    multichoice_type: Literal["exclusive", "non_exclusive"] | None = None
    options: list[str] | None = None

    @field_validator("title", "official_source")
    @classmethod
    def not_empty(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("Field must not be empty")
        return v.strip()

    @field_validator("title")
    @classmethod
    def validate_title(cls, v: str) -> str:
        if len(v) > MAX_MARKET_TITLE_LENGTH:
            raise ValueError(f"Title must be {MAX_MARKET_TITLE_LENGTH} characters or fewer")
        return v

    @field_validator("description")
    @classmethod
    def validate_description(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Description must not be empty")
        if len(v) > MAX_MARKET_DESCRIPTION_LENGTH:
            raise ValueError(
                f"Description must be {MAX_MARKET_DESCRIPTION_LENGTH} characters or fewer"
            )
        return v

    @field_validator("resolution_criteria")
    @classmethod
    def validate_resolution_criteria(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Resolution criteria must not be empty")
        if len(v) > MAX_MARKET_RESOLUTION_LENGTH:
            raise ValueError(
                f"Resolution criteria must be {MAX_MARKET_RESOLUTION_LENGTH} characters or fewer"
            )
        return v

    @field_validator("official_source")
    @classmethod
    def validate_official_source(cls, v: str) -> str:
        if len(v) > MAX_MARKET_OFFICIAL_SOURCE_LENGTH:
            raise ValueError(
                f"Official source must be {MAX_MARKET_OFFICIAL_SOURCE_LENGTH} characters or fewer"
            )
        return v

    @field_validator("category")
    @classmethod
    def require_named_category(cls, v: str | None) -> str:
        if v is None:
            raise ValueError("Select a category")
        return v

    @model_validator(mode="after")
    def default_categories(self):
        if self.categories is None:
            self.categories = [DEFAULT_MARKET_CATEGORY]
        return self

    @field_validator("yes_criteria", "no_criteria", "ambiguity_criteria")
    @classmethod
    def not_empty_if_present(cls, v: str | None) -> str | None:
        if v is not None and not v.strip():
            raise ValueError("Field must not be empty if provided")
        return v.strip() if v else v

    @field_validator("yes_criteria", "no_criteria", "ambiguity_criteria")
    @classmethod
    def validate_optional_criteria_length(cls, v: str | None) -> str | None:
        if v is None:
            return None
        if len(v) > MAX_MARKET_CRITERIA_LENGTH:
            raise ValueError(
                f"Criteria fields must be {MAX_MARKET_CRITERIA_LENGTH} characters or fewer"
            )
        return v

    @field_validator("close_at")
    @classmethod
    def close_at_in_window(cls, v: datetime) -> datetime:
        return _validate_close_at_window(v)

    @field_validator("link")
    @classmethod
    def validate_link(cls, v: str | None) -> str | None:
        return _normalize_link(v)

    @field_validator("options")
    @classmethod
    def validate_options(cls, v, info):
        if info.data.get("market_type") == "multichoice":
            if v is None or len(v) < 2:
                raise ValueError("Multichoice markets require at least 2 options")
            if len(v) > 10:
                raise ValueError("Maximum 10 options allowed")
            normalized = []
            for option in v:
                cleaned = option.strip()
                if not cleaned:
                    raise ValueError("Option labels must not be empty")
                if len(cleaned) > MAX_MARKET_OPTION_LENGTH:
                    raise ValueError(
                        f"Option labels must be {MAX_MARKET_OPTION_LENGTH} characters or fewer"
                    )
                normalized.append(cleaned)

            if len({opt.lower() for opt in normalized}) != len(normalized):
                raise ValueError("Option labels must be unique")
            return normalized
        return v

    @field_validator("multichoice_type")
    @classmethod
    def validate_multichoice_type(cls, v, info):
        if info.data.get("market_type") == "multichoice" and v is None:
            raise ValueError("multichoice_type is required for multichoice markets")
        return v


class MarketOptionResponse(BaseModel):
    id: str
    market_id: str
    label: str
    pool_total: float
    sort_order: int
    is_winner: bool | None = None
    created_at: datetime


class MarketResponse(BaseModel):
    id: str
    # Unique and fixed at creation; the market page is /markets/<slug>.
    slug: str
    title: str
    description: str
    creator_id: str
    created_at: datetime
    close_at: datetime
    status: MarketStatus
    resolution_criteria: str
    category: str
    categories: list[str]
    yes_pool_total: float
    no_pool_total: float
    official_source: str | None = None
    yes_criteria: str | None = None
    no_criteria: str | None = None
    ambiguity_criteria: str | None = None
    proposed_outcome: Literal["YES", "NO"] | None = None
    proposed_at: datetime | None = None
    admin_proposer_id: str | None = None
    admin_proposer_name: str | None = None
    proposal_evidence: str | None = None
    dispute_deadline: datetime | None = None
    resolved_outcome: Literal["YES", "NO", "AMBIGUOUS"] | None = None
    resolved_at: datetime | None = None
    disputed_at: datetime | None = None
    disputed_by: str | None = None
    voting_ends_at: datetime | None = None
    link: str | None = None
    reviewed_by: str | None = None
    review_date: datetime | None = None
    review_notes: str | None = None
    resolution_window_end: datetime | None = None
    # Set by the market's one successful admin backroll.
    backrolled_at: datetime | None = None
    backroll_cutoff_at: datetime | None = None
    backroll_bets_cancelled: int | None = None
    backroll_total_refunded: float | None = None
    market_type: Literal["binary", "multichoice"]
    multichoice_type: Literal["exclusive", "non_exclusive"] | None = None
    options: list[MarketOptionResponse] | None = None


class PositionMarketResponse(BaseModel):
    """What a portfolio position needs to be named, filtered and sorted.

    The pools are the whole market's, not the owner's stake.
    """

    id: str
    slug: str
    title: str
    status: MarketStatus
    created_at: datetime
    close_at: datetime
    categories: list[str]
    market_type: Literal["binary", "multichoice"]
    yes_pool_total: float
    no_pool_total: float
    # Empty unless the market is a legacy multichoice one.
    options: list[MarketOptionResponse] = []


class ReviewMarketRequest(_CategorySelection):
    action: Literal["approve", "deny"]
    notes: str | None = None
    title: str | None = None
    description: str | None = None
    resolution_criteria: str | None = None
    close_at: datetime | None = None
    link: str | None = None

    @field_validator("notes")
    @classmethod
    def notes_required_for_deny(cls, v, info):
        if info.data.get("action") == "deny" and (v is None or v.strip() == ""):
            raise ValueError("Notes are required when denying a market")
        if v is None:
            return None
        v = v.strip()
        if len(v) > MAX_MARKET_REVIEW_NOTES_LENGTH:
            raise ValueError(
                f"Notes must be {MAX_MARKET_REVIEW_NOTES_LENGTH} characters or fewer"
            )
        return v

    @field_validator("close_at")
    @classmethod
    def review_close_at_in_window(cls, v: datetime | None) -> datetime | None:
        if v is None:
            return None
        return _validate_close_at_window(v)

    @field_validator("title")
    @classmethod
    def validate_review_title(cls, v: str | None) -> str | None:
        if v is None:
            return None
        v = v.strip()
        if not v:
            raise ValueError("Title must not be empty")
        if len(v) > MAX_MARKET_TITLE_LENGTH:
            raise ValueError(f"Title must be {MAX_MARKET_TITLE_LENGTH} characters or fewer")
        return v

    @field_validator("description")
    @classmethod
    def validate_review_description(cls, v: str | None) -> str | None:
        if v is None:
            return None
        v = v.strip()
        if not v:
            raise ValueError("Description must not be empty")
        if len(v) > MAX_MARKET_DESCRIPTION_LENGTH:
            raise ValueError(
                f"Description must be {MAX_MARKET_DESCRIPTION_LENGTH} characters or fewer"
            )
        return v

    @field_validator("resolution_criteria")
    @classmethod
    def validate_review_resolution_criteria(cls, v: str | None) -> str | None:
        if v is None:
            return None
        v = v.strip()
        if not v:
            raise ValueError("Resolution criteria must not be empty")
        if len(v) > MAX_MARKET_RESOLUTION_LENGTH:
            raise ValueError(
                f"Resolution criteria must be {MAX_MARKET_RESOLUTION_LENGTH} characters or fewer"
            )
        return v

    @field_validator("link")
    @classmethod
    def validate_review_link(cls, v: str | None) -> str | None:
        return _normalize_link(v)


class ReviewApprovalResponse(BaseModel):
    """What approving a proposed market returns: a summary, not the market."""

    market_id: str
    # "open" in practice; typed as any status so a database change cannot turn a
    # committed review into a failed response.
    status: MarketStatus
    reviewed_by: str


class ReviewedMarket(BaseModel):
    """The markets row that denying a proposal returns, one per call.

    This is the row `review_market` serializes with `to_jsonb`, not a
    `MarketResponse`: it has no options and no dispute timestamps, and it keeps
    the table's bookkeeping columns. A new `markets` column reaches this
    response only when it is added here. Every field is always present, null when
    the column is empty.
    """

    model_config = ConfigDict(json_schema_serialization_defaults_required=True)

    id: str
    slug: str
    title: str
    description: str
    creator_id: str
    created_at: datetime
    close_at: datetime
    # "denied" in practice; see ReviewApprovalResponse.
    status: MarketStatus
    resolution_criteria: str
    yes_pool_total: float
    no_pool_total: float
    # Generated from the first of `categories`.
    category: str | None = None
    categories: list[str]
    resolved_outcome: Literal["YES", "NO", "AMBIGUOUS"] | None = None
    resolved_at: datetime | None = None
    resolved_automatically: bool
    resolution_reminder_sent_at: datetime | None = None
    official_source: str | None = None
    yes_criteria: str | None = None
    no_criteria: str | None = None
    ambiguity_criteria: str | None = None
    proposed_outcome: Literal["YES", "NO"] | None = None
    proposed_at: datetime | None = None
    admin_proposer_id: str | None = None
    admin_proposer_name: str | None = None
    proposal_evidence: str | None = None
    dispute_deadline: datetime | None = None
    reviewed_by: str
    review_date: datetime
    review_notes: str
    link: str | None = None
    market_type: Literal["binary", "multichoice"]
    multichoice_type: Literal["exclusive", "non_exclusive"] | None = None
    resolution_window_end: datetime | None = None
    backrolled_at: datetime | None = None
    backrolled_by: str | None = None
    backroll_cutoff_at: datetime | None = None
    backroll_bets_cancelled: int | None = None
    backroll_total_refunded: float | None = None


# `POST /api/admin/markets/{id}/review` answers an approval with the summary and
# a denial with a one-element list of the denied market.
ReviewMarketResponse = ReviewApprovalResponse | list[ReviewedMarket]


class ProposeResolutionRequest(BaseModel):
    outcome: Literal["YES", "NO"]


class ProposeResolutionResponse(BaseModel):
    market_id: str
    status: str
    proposed_outcome: str
    dispute_deadline: datetime


class ResolveMarketRequest(BaseModel):
    """Admin adjudication of an admin_review market; AMBIGUOUS refunds every stake."""

    outcome: Literal["YES", "NO", "AMBIGUOUS"]


class ResolveMarketResponse(BaseModel):
    market_id: str
    status: str
    outcome: str
    refunded_total: float | None = None
    refunded_users: int | None = None


class DisputeMarketResponse(BaseModel):
    market_id: str
    status: str
    voting_ends_at: datetime | None = None


class ResolutionVoteRequest(BaseModel):
    outcome: Literal["YES", "NO"]
    amount: float

    @field_validator("amount")
    @classmethod
    def amount_positive(cls, v: float) -> float:
        if v <= 0:
            raise ValueError("Stake amount must be positive")
        return v


class ResolutionVoteResponse(BaseModel):
    vote_id: str
    new_balance: float


class ResolutionTotalsResponse(BaseModel):
    yes_total: float
    no_total: float
    total_staked: float
    total_voters: int


class FinalizeDisputeResponse(BaseModel):
    market_id: str
    status: str
    outcome: str
    yes_total: float
    no_total: float
    total_voters: int


from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, computed_field

BADGE_TRACKS = ("steel_baron", "oracle", "architect", "degen", "whale")


USERNAME_PATTERN = r"^[a-z0-9]{3,32}$"


class UserProfileResponse(BaseModel):
    """The caller's own profile. ``andrew_id`` is private: no other route returns it to other users."""

    id: str
    andrew_id: str
    username: str
    # Optional; null when the user has not set one.
    display_name: str | None = None
    username_confirmed_at: datetime | None = Field(default=None, exclude=True)
    tartan_coin_balance: float
    created_at: datetime
    claimed_today: bool = False
    role: str = "user"
    claim_eligible: bool = True
    claim_amount: float = 1000
    above_cap: bool = False
    equipped_badges: dict[str, str] = Field(default_factory=dict)
    avatar_url: str | None = None
    # Login streaks, returned by GET /auth/me; null means they were not looked up
    # or could not be, never a streak of zero.
    current_streak: int | None = None
    longest_streak: int | None = None

    @computed_field
    @property
    def username_confirmed(self) -> bool:
        """False until a new user confirms their username after first sign-in."""
        return self.username_confirmed_at is not None


class CreateProfileRequest(BaseModel):
    """First sign-in setup: confirm the suggested username or choose another."""

    # The Andrew ID comes from the sign-in email and cannot be set or changed.
    model_config = ConfigDict(extra="forbid")

    username: str
    # Optional; blank or null leaves it unset.
    display_name: str | None = None


class UpdateProfileRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    username: str | None = None
    # Blank or null clears it.
    display_name: str | None = None
    # The complete track -> badge ID map; omit a track to unequip it.
    equipped_badges: dict[str, str] | None = None
    avatar_url: str | None = None


# Public rankings identify people by username and an optional display name: an
# Andrew ID is private to its owner (#160). Response models drop any field not
# listed here.

DISPLAY_BADGES = (
    "Badge definition IDs shown beside the name, in track order: the equipped "
    "selection, or with none, the highest tier earned on each track."
)


class PointsLeaderboardEntry(BaseModel):
    """Public profile fields and net profit from bets; users with equal points share a rank."""

    rank: int
    id: str
    username: str
    display_name: str | None = None
    points: float
    equipped_badges: dict[str, str] = Field(default_factory=dict)
    display_badges: list[str] = Field(default_factory=list, description=DISPLAY_BADGES)
    avatar_url: str | None = None


class ClimberEntry(BaseModel):
    """Places gained on the cumulative points ranking since the period began."""

    id: str
    username: str
    display_name: str | None = None
    starting_rank: int
    current_rank: int
    places_gained: int
    equipped_badges: dict[str, str] = Field(default_factory=dict)
    display_badges: list[str] = Field(default_factory=list, description=DISPLAY_BADGES)
    avatar_url: str | None = None


class WinStreakResponse(BaseModel):
    """Consecutive resolved markets with a positive net; zero-net markets are ignored."""

    current_streak: int
    longest_streak: int


class WinStreakEntry(WinStreakResponse):
    """A running win streak with public profile fields; equal streaks share a rank."""

    rank: int
    id: str
    username: str
    display_name: str | None = None
    equipped_badges: dict[str, str] = Field(default_factory=dict)
    display_badges: list[str] = Field(default_factory=list, description=DISPLAY_BADGES)
    avatar_url: str | None = None


class LeaderboardEntry(BaseModel):
    id: str
    username: str
    display_name: str | None = None
    tartan_coin_balance: float
    gain: float
    equipped_badges: dict[str, str] = Field(default_factory=dict)
    avatar_url: str | None = None


class WeeklyLeaderboardEntry(BaseModel):
    id: str
    username: str
    display_name: str | None = None
    tartan_coin_balance: float
    gains: float


class WeeklyLeaderboardResponse(BaseModel):
    """Payout gains over the last 7 days, or 30 days or all time when fewer than five users qualify."""

    period: Literal["7d", "30d", "all_time"]
    entries: list[WeeklyLeaderboardEntry]

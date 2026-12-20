import math
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, field_validator

from schemas.market import MarketStatus, PositionMarketResponse


class PlaceBetRequest(BaseModel):
    side: Literal["YES", "NO"]
    amount: float

    @field_validator("amount")
    @classmethod
    def amount_positive(cls, v: float) -> float:
        # Python's JSON parser accepts NaN and Infinity, and `nan <= 0` is False,
        # so a finite check must come first. Positive fractions stay valid.
        if not math.isfinite(v) or v <= 0:
            raise ValueError("Bet amount must be positive")
        return v


class PlaceMultichoiceBetRequest(BaseModel):
    option_id: str
    amount: float

    @field_validator("amount")
    @classmethod
    def amount_positive(cls, v: float) -> float:
        if v <= 0:
            raise ValueError("Bet amount must be positive")
        return v


class BetResponse(BaseModel):
    id: str
    user_id: str
    market_id: str
    side: Literal["YES", "NO"] | None = None
    option_id: str | None = None
    amount: float
    created_at: datetime


class PortfolioBetResponse(BetResponse):
    # The bet's market page is /markets/<market_slug>.
    market_slug: str | None = None
    market_title: str | None = None
    market_status: MarketStatus | None = None
    # Null when the caller cannot read the market.
    market: PositionMarketResponse | None = None


class PlaceBetResponse(BaseModel):
    bet_id: str
    new_balance: float

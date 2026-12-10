from datetime import datetime
from enum import Enum

from pydantic import BaseModel


class TransactionType(str, Enum):
    INITIAL_GRANT = "initial_grant"
    BET_PLACEMENT = "bet_placement"
    PAYOUT = "payout"
    DAILY_CLAIM = "daily_claim"
    RESOLUTION_VOTE_REWARD = "resolution_vote_reward"
    REFUND = "refund"


class TransactionCategory(str, Enum):
    """Groups of ledger types offered by the history filter.

    ``other`` is every type the two lists below leave out, so a new ledger
    type is always in exactly one group.
    """

    CLAIMS = "claims"
    MARKETS = "markets"
    OTHER = "other"


CLAIM_TRANSACTION_TYPES = (TransactionType.DAILY_CLAIM,)
MARKET_TRANSACTION_TYPES = (
    TransactionType.BET_PLACEMENT,
    TransactionType.PAYOUT,
    TransactionType.REFUND,
    TransactionType.RESOLUTION_VOTE_REWARD,
)


class TransactionResponse(BaseModel):
    id: str
    user_id: str
    market_id: str | None = None
    # Null when there is no market or the caller cannot read it.
    market_title: str | None = None
    # A ledger type added later must not fail the whole history.
    transaction_type: TransactionType | str
    amount: float
    created_at: datetime

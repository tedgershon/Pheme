"""Readable market URL segments (#138).

The database gives every market a unique slug from its title when it is
created (supabase/migrations/20261201000000_market_slugs.sql). A market page
path names a market by that slug or, for links made before slugs, by its UUID.
Slugs are never UUID-shaped, so the form of the segment says which it is.
"""

import re
from collections.abc import Iterable

from database import Database

_MARKET_ID = re.compile(
    r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", re.IGNORECASE
)


def is_market_id(value: str) -> bool:
    """Whether a market reference is a UUID rather than a slug."""
    return _MARKET_ID.fullmatch(value) is not None


def market_slugs(supabase: Database, market_ids: Iterable[object]) -> dict[str, str]:
    """Slugs by market ID for the given IDs the caller can read.

    Pass the caller's database so row-level security hides private markets.
    Values that are not market IDs are ignored.
    """
    ids = sorted({value for value in market_ids if isinstance(value, str) and is_market_id(value)})
    if not ids:
        return {}
    rows = supabase.table("markets").select("id, slug").in_("id", ids).execute().data or []
    return {row["id"]: row["slug"] for row in rows}

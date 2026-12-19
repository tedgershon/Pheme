"""The badges shown beside each name on the leaderboards.

Worked out whenever a board is read, from each user's equipped selection and
earned badges, so existing profiles and awards need no backfill.
"""

from collections import defaultdict

from database import Database
from schemas.user import BADGE_TRACKS


def displayed_badge_ids(
    equipped: dict,
    earned: list[dict],
    catalog: dict[str, dict],
) -> list[str]:
    """Badge definition IDs to show beside one user's name, in track order.

    ``earned`` is the user's ``user_badges`` rows: one per track, holding the
    highest tier earned there. A selection made on Rewards is shown as chosen,
    including a tier below the highest. Entries the user has not earned, or that
    are no longer in the catalog, are ignored. A user with no selection shows
    the highest tier earned on each track.
    """
    earned_tier = {row["track"]: int(row["tier"]) for row in earned}
    selected = {}
    for track, badge_id in (equipped or {}).items():
        badge = catalog.get(badge_id) if isinstance(badge_id, str) else None
        if (
            badge
            and badge["track"] == track
            and int(badge["tier"]) <= earned_tier.get(track, 0)
        ):
            selected[track] = badge_id
    shown = selected or {row["track"]: row["badge_id"] for row in earned}
    return [shown[track] for track in BADGE_TRACKS if track in shown]


def with_display_badges(supabase: Database, entries: list[dict]) -> list[dict]:
    """Add ``display_badges`` (see ``displayed_badge_ids``) to each leaderboard row."""
    user_ids = sorted({entry["id"] for entry in entries})
    if not user_ids:
        return entries

    earned = (
        supabase.table("user_badges")
        .select("user_id,badge_id,track,tier")
        .in_("user_id", user_ids)
        .execute()
    )
    catalog = {}
    if any(entry.get("equipped_badges") for entry in entries):
        definitions = supabase.table("badge_definitions").select("id,track,tier").execute()
        catalog = {row["id"]: row for row in definitions.data or []}
    earned_by_user: dict[str, list[dict]] = defaultdict(list)
    for row in earned.data or []:
        earned_by_user[row["user_id"]].append(row)

    return [
        entry | {
            "display_badges": displayed_badge_ids(
                entry.get("equipped_badges") or {},
                earned_by_user[entry["id"]],
                catalog,
            ),
        }
        for entry in entries
    ]

"""Badges beside leaderboard names: the equipped selection, else the highest tier earned per track."""

import copy

import pytest

from services.leaderboard_badges import displayed_badge_ids

TRACKS = ("steel_baron", "oracle", "architect", "degen", "whale")
CATALOG = {
    f"{track}-{tier}": {"id": f"{track}-{tier}", "track": track, "tier": tier}
    for track in TRACKS
    for tier in range(1, 6)
}

NEWCOMER = "92000000-0000-0000-0000-000000000001"
EARNER = "92000000-0000-0000-0000-000000000002"
BOOTH_BUILDER = "92000000-0000-0000-0000-000000000003"


def earned(user_id, track, tier):
    """A user_badges row: one per track, at the highest tier earned."""
    return {"user_id": user_id, "badge_id": f"{track}-{tier}", "track": track, "tier": tier}


def test_no_earned_badges_shows_nothing():
    assert displayed_badge_ids({}, [], CATALOG) == []


def test_no_selection_shows_the_highest_tier_on_each_track_in_track_order():
    rows = [earned(EARNER, "whale", 2), earned(EARNER, "steel_baron", 2), earned(EARNER, "architect", 1)]

    assert displayed_badge_ids({}, rows, CATALOG) == ["steel_baron-2", "architect-1", "whale-2"]


def test_a_lower_tier_kept_after_promotion_is_shown_as_chosen():
    rows = [earned(BOOTH_BUILDER, "architect", 4), earned(BOOTH_BUILDER, "degen", 1)]

    assert displayed_badge_ids({"architect": "architect-3"}, rows, CATALOG) == ["architect-3"]


def test_a_selection_shows_only_the_chosen_tracks():
    rows = [earned(EARNER, "steel_baron", 2), earned(EARNER, "oracle", 3), earned(EARNER, "whale", 1)]
    selection = {"whale": "whale-1", "oracle": "oracle-2"}

    assert displayed_badge_ids(selection, rows, CATALOG) == ["oracle-2", "whale-1"]


@pytest.mark.parametrize(
    "selection",
    [
        {"architect": "architect-5"},  # above the tier earned
        {"oracle": "oracle-1"},  # a track with nothing earned
        {"degen": "architect-3"},  # under another track
        {"architect": "retired-badge"},  # no longer in the catalog
        {"architect": 3},  # not an ID
    ],
)
def test_a_selection_the_user_has_not_earned_falls_back_to_earned_badges(selection):
    rows = [earned(EARNER, "architect", 4), earned(EARNER, "degen", 1)]

    assert displayed_badge_ids(selection, rows, CATALOG) == ["architect-4", "degen-1"]


def test_an_unearned_entry_is_dropped_from_an_otherwise_valid_selection():
    rows = [earned(EARNER, "architect", 4), earned(EARNER, "degen", 1)]

    assert displayed_badge_ids({"architect": "architect-2", "degen": "degen-5"}, rows, CATALOG) == ["architect-2"]


def profile(user_id, equipped=None):
    return {
        "id": user_id,
        "username": f"player{user_id[-1]}",
        "display_name": f"Player {user_id[-1]}",
        "equipped_badges": equipped or {},
        "avatar_url": None,
    }


PROFILES = [
    profile(NEWCOMER),
    profile(EARNER),
    profile(BOOTH_BUILDER, {"architect": "architect-3"}),
]
EXPECTED = {
    NEWCOMER: [],
    EARNER: ["steel_baron-2", "whale-1"],
    BOOTH_BUILDER: ["architect-3"],
}


@pytest.fixture
def awards(fixture_database, monkeypatch):
    """The catalog and the earned rows behind EXPECTED; no backfilled selections."""
    monkeypatch.setitem(fixture_database.rows, "badge_definitions", list(CATALOG.values()))
    monkeypatch.setitem(
        fixture_database.rows,
        "user_badges",
        [
            earned(EARNER, "whale", 1),
            earned(EARNER, "steel_baron", 2),
            earned(BOOTH_BUILDER, "architect", 4),
            # Another user's award must not reach these rows.
            earned("92000000-0000-0000-0000-000000000009", "oracle", 5),
        ],
    )
    return fixture_database


@pytest.mark.parametrize(
    "url, rpc, extra",
    [
        ("/api/leaderboard/points", "get_points_leaderboard", {"rank": 1, "points": 10}),
        (
            "/api/leaderboard/climbers",
            "get_top_climbers",
            {"starting_rank": 4, "current_rank": 2, "places_gained": 2},
        ),
        (
            "/api/leaderboard/win-streaks",
            "get_win_streak_leaderboard",
            {"rank": 1, "current_streak": 3, "longest_streak": 3},
        ),
    ],
)
def test_each_board_lists_the_badges_to_show(as_role, awards, monkeypatch, url, rpc, extra):
    rows = [entry | extra for entry in PROFILES]
    monkeypatch.setitem(awards.rpc_handlers, rpc, lambda _db, _params: rows)
    stored = copy.deepcopy({table: awards.rows[table] for table in ("profiles", "user_badges")})

    response = as_role("anon").get(url)

    assert response.status_code == 200
    body = response.json()
    assert [entry["id"] for entry in body] == [entry["id"] for entry in PROFILES]
    assert {entry["id"]: entry["display_badges"] for entry in body} == EXPECTED
    # Worked out on read: the selection is returned as stored and nothing is written.
    assert [entry["equipped_badges"] for entry in body] == [entry["equipped_badges"] for entry in PROFILES]
    assert {table: awards.rows[table] for table in stored} == stored


def test_an_empty_board_skips_the_badge_lookup(as_role, fixture_database, monkeypatch):
    monkeypatch.setitem(fixture_database.rpc_handlers, "get_points_leaderboard", lambda _db, _params: [])
    monkeypatch.setitem(fixture_database.rows, "user_badges", None)  # any read would fail

    response = as_role("anon").get("/api/leaderboard/points")

    assert response.status_code == 200
    assert response.json() == []

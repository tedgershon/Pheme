"""Andrew IDs never leave the API on public rankings (#160).

The database functions no longer return the field (see
supabase/tests/private_andrew_ids.sql). These tests feed rows that still carry
it, as an older database would, and check that every public response drops it.
"""

import pytest
from conftest import ROLE_IDS

PEER = {
    "id": "92000000-0000-0000-0000-000000000001",
    "andrew_id": "peerid",
    "display_name": "Pheme member",
    "tartan_coin_balance": 1000,
    "equipped_badges": {},
    "avatar_url": None,
}

ROWS = {
    "get_networth_leaderboard": [PEER | {"gain": 10}],
    "get_points_leaderboard": [PEER | {"rank": 1, "points": 10}],
    "get_top_climbers": [PEER | {"starting_rank": 3, "current_rank": 1, "places_gained": 2}],
    "get_win_streak_leaderboard": [PEER | {"rank": 1, "current_streak": 2, "longest_streak": 2}],
}

PUBLIC_ROUTES = [
    ("/api/leaderboard", {}),
    ("/api/leaderboard/points", {}),
    ("/api/leaderboard/points", {"period": "weekly", "category": "Buggy"}),
    ("/api/leaderboard/climbers", {}),
    ("/api/leaderboard/climbers", {"period": "monthly", "category": "Clubs"}),
    ("/api/leaderboard/win-streaks", {}),
]


@pytest.fixture
def rankings(fixture_database):
    handlers = fixture_database.rpc_handlers
    for name, rows in ROWS.items():
        handlers[name] = lambda _database, _params, rows=rows: [dict(row) for row in rows]
    yield
    for name in ROWS:
        handlers.pop(name, None)


@pytest.fixture
def gains(fixture_database):
    """Weekly gains: ``gains.counts`` rows for the 7-day, 30-day and all-time calls."""

    state = {"counts": [5]}

    def handler(_database, _params):
        count = state["counts"].pop(0) if state["counts"] else 0
        return [PEER | {"id": f"{PEER['id'][:-1]}{index}", "gains": 5} for index in range(count)]

    fixture_database.rpc_handlers["get_gains_leaderboard"] = handler
    yield state
    del fixture_database.rpc_handlers["get_gains_leaderboard"]


def leaked(payload) -> bool:
    """True if any object in the JSON payload has an andrew_id key."""
    if isinstance(payload, dict):
        return "andrew_id" in payload or any(leaked(value) for value in payload.values())
    if isinstance(payload, list):
        return any(leaked(item) for item in payload)
    return False


@pytest.mark.usefixtures("rankings")
@pytest.mark.parametrize("role", ["anon", "user", "admin"])
@pytest.mark.parametrize(("url", "params"), PUBLIC_ROUTES)
def test_public_rankings_omit_andrew_ids(as_role, role, url, params):
    response = as_role(role).get(url, params=params)

    assert response.status_code == 200
    body = response.json()
    assert body and body[0]["display_name"] == "Pheme member"
    assert not leaked(body)
    assert "peerid" not in response.text


@pytest.mark.parametrize(("counts", "period"), [([5], "7d"), ([1, 5], "30d"), ([1, 2, 3], "all_time")])
@pytest.mark.parametrize("role", ["anon", "user"])
def test_weekly_gains_omit_andrew_ids_in_every_fallback_period(as_role, gains, role, counts, period):
    gains["counts"] = list(counts)

    response = as_role(role).get("/api/leaderboard/weekly")

    assert response.status_code == 200
    body = response.json()
    assert body["period"] == period
    assert len(body["entries"]) == counts[-1]
    assert not leaked(body)
    assert "peerid" not in response.text


def test_the_owner_still_receives_their_own_andrew_id(as_role, test_profiles):
    response = as_role("user").get("/api/auth/me")

    assert response.status_code == 200
    assert response.json()["andrew_id"] == test_profiles["user"]["andrew_id"]


def test_a_super_admin_can_still_look_up_users_by_andrew_id(as_role, test_profiles):
    response = as_role("super_admin").get("/api/admin/users/search", params={"q": "test-user"})

    assert response.status_code == 200
    assert [row["andrew_id"] for row in response.json() if row["id"] == ROLE_IDS["user"]] == [
        test_profiles["user"]["andrew_id"]
    ]

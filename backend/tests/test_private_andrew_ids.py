"""Public usernames, optional display names and private Andrew IDs (#160).

The database functions no longer return Andrew IDs (see
supabase/tests/private_andrew_ids.sql). These tests feed rows that still carry
one, as an older database would, and check that every public response drops it
while carrying the username and optional display name. SQL constraints, such as
username uniqueness under concurrent claims, are exercised in the disposable
database suite; here the in-memory fixture stands in.
"""

import pytest
from _matrix_rpc import admin_list_users
from conftest import ROLE_IDS
from postgrest.exceptions import APIError

PEER = {
    "id": "92000000-0000-0000-0000-000000000001",
    "andrew_id": "peerid",
    "username": "peername",
    "display_name": None,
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

PROFILE = "/api/auth/profile"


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
    """Weekly gains: ``gains["counts"]`` rows for the 7-day, 30-day and all-time calls."""

    state = {"counts": [5]}

    def handler(_database, _params):
        count = state["counts"].pop(0) if state["counts"] else 0
        return [
            PEER | {"id": f"{PEER['id'][:-1]}{index}", "username": f"peer{index}", "gains": 5}
            for index in range(count)
        ]

    fixture_database.rpc_handlers["get_gains_leaderboard"] = handler
    yield state
    del fixture_database.rpc_handlers["get_gains_leaderboard"]


@pytest.fixture
def own_profile(fixture_database, test_profiles):
    """Restore the user's profile row after a test changes it."""
    row = next(row for row in fixture_database.rows["profiles"] if row["id"] == ROLE_IDS["user"])
    saved = dict(row)
    yield row
    row.clear()
    row.update(saved)
    fixture_database.rows["profiles"] = [
        row for row in fixture_database.rows["profiles"] if row.get("email") != "taken@andrew.cmu.edu"
    ]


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
def test_public_rankings_carry_the_username_not_the_andrew_id(as_role, role, url, params):
    response = as_role(role).get(url, params=params)

    assert response.status_code == 200
    body = response.json()
    assert body[0]["username"] == "peername"
    assert body[0]["display_name"] is None
    assert not leaked(body)
    assert "peerid" not in response.text


@pytest.mark.parametrize(("counts", "period"), [([5], "7d"), ([1, 5], "30d"), ([1, 2, 3], "all_time")])
@pytest.mark.parametrize("role", ["anon", "user"])
def test_weekly_gains_carry_the_username_in_every_fallback_period(as_role, gains, role, counts, period):
    gains["counts"] = list(counts)

    response = as_role(role).get("/api/leaderboard/weekly")

    assert response.status_code == 200
    body = response.json()
    assert body["period"] == period
    assert [entry["username"] for entry in body["entries"]] == [f"peer{i}" for i in range(counts[-1])]
    assert not leaked(body)
    assert "peerid" not in response.text


def test_the_owner_still_receives_their_own_andrew_id(as_role, test_profiles):
    response = as_role("user").get("/api/auth/me")

    assert response.status_code == 200
    body = response.json()
    assert body["andrew_id"] == test_profiles["user"]["andrew_id"]
    assert body["username"] == test_profiles["user"]["username"]
    assert body["username_confirmed"] is True
    assert "username_confirmed_at" not in body


def test_a_super_admin_can_still_look_up_users_by_andrew_id(as_role, test_profiles, fixture_database,
                                                            monkeypatch):
    monkeypatch.setitem(fixture_database.rpc_handlers, "admin_list_users", admin_list_users)
    response = as_role("super_admin").get("/api/admin/users", params={"q": "test-user"})

    assert response.status_code == 200
    assert [row["andrew_id"] for row in response.json()["users"] if row["id"] == ROLE_IDS["user"]] == [
        test_profiles["user"]["andrew_id"]
    ]


def test_setup_confirms_the_suggested_username_with_a_blank_display_name(as_role, own_profile):
    own_profile.update(username="user123", username_confirmed_at=None, display_name=None)
    assert as_role("user").get("/api/auth/me").json()["username_confirmed"] is False

    response = as_role("user").post(PROFILE, json={"username": "user123", "display_name": "  "})

    assert response.status_code == 201
    body = response.json()
    assert (body["username"], body["display_name"], body["username_confirmed"]) == ("user123", None, True)


@pytest.mark.parametrize("method", ["POST", "PATCH"])
def test_uppercase_usernames_are_saved_in_lowercase(as_role, own_profile, method):
    response = as_role("user").request(method, PROFILE, json={"username": " TarTan42 "})

    assert response.status_code == (201 if method == "POST" else 200)
    assert response.json()["username"] == "tartan42"
    assert own_profile["username"] == "tartan42"


def test_a_twenty_character_username_is_the_longest_allowed(as_role, own_profile):
    response = as_role("user").patch(PROFILE, json={"username": "a" * 20})

    assert response.status_code == 200
    assert response.json()["username"] == "a" * 20


def test_setup_accepts_a_custom_username_and_display_name(as_role, own_profile):
    own_profile.update(username="user124", username_confirmed_at=None)

    response = as_role("user").post(PROFILE, json={"username": " tartan42 ", "display_name": " Scotty  Dog "})

    assert response.status_code == 201
    assert (response.json()["username"], response.json()["display_name"]) == ("tartan42", "Scotty Dog")


@pytest.mark.parametrize("method", ["POST", "PATCH"])
@pytest.mark.parametrize(
    ("username", "message"),
    [
        *((short, "Your username must be at least 3 characters") for short in ["ab", "AB", " a ", ""]),
        *(
            (invalid, "Username must be 3 to 20 characters, using only letters and numbers.")
            for invalid in ["tar tan", "tar.tan", "tar_tan", "tartañ", "a" * 21]
        ),
    ],
)
def test_usernames_outside_the_rule_are_refused(as_role, own_profile, method, username, message):
    response = as_role("user").request(method, PROFILE, json={"username": username})

    assert response.status_code == 400
    detail = response.json()["detail"]
    assert detail["code"] == "VALIDATION_FAILED"
    assert detail["message"] == message
    assert own_profile["username"] == "testuser"


@pytest.mark.parametrize("method", ["POST", "PATCH"])
def test_a_username_held_by_someone_else_is_a_conflict(as_role, fixture_database, own_profile, method):
    fixture_database.rows["profiles"].append({
        "id": "92000000-0000-0000-0000-000000000009", "email": "taken@andrew.cmu.edu",
        "andrew_id": "taken", "username": "takenname", "display_name": None,
    })

    response = as_role("user").request(method, PROFILE, json={"username": "takenname"})

    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "USERNAME_TAKEN"
    assert response.json()["detail"]["message"] == "That username is taken. Choose another."
    assert own_profile["username"] == "testuser"


def test_a_concurrent_claim_that_loses_the_unique_constraint_is_a_conflict(
    as_role, fixture_database, own_profile, monkeypatch,
):
    """The pre-check passes, then the database's unique constraint refuses the write."""
    real_table = fixture_database.table

    def table(name):
        query = real_table(name)
        if name == "profiles":
            def refuse():
                if query.operation == "update":
                    raise APIError({
                        "code": "23505",
                        "message": 'duplicate key value violates unique constraint "profiles_username_key"',
                    })
                return type(query).execute(query)
            query.execute = refuse
        return query

    monkeypatch.setattr(fixture_database, "table", table)

    response = as_role("user").patch(PROFILE, json={"username": "racedname"})

    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "USERNAME_TAKEN"


def test_an_owner_can_change_their_username_and_clear_their_display_name(as_role, own_profile):
    renamed = as_role("user").patch(PROFILE, json={"username": "newname"})
    assert renamed.status_code == 200
    assert renamed.json()["username"] == "newname"

    cleared = as_role("user").patch(PROFILE, json={"display_name": None})
    assert cleared.status_code == 200
    assert cleared.json()["display_name"] is None

    blank = as_role("user").patch(PROFILE, json={"display_name": "   "})
    assert blank.status_code == 200
    assert blank.json()["display_name"] is None


@pytest.mark.parametrize("method", ["POST", "PATCH"])
def test_the_andrew_id_cannot_be_set_through_the_profile_api(as_role, own_profile, method):
    response = as_role("user").request(method, PROFILE, json={"username": "fixture", "andrew_id": "someoneelse"})

    assert response.status_code == 422
    assert own_profile["andrew_id"] == "test-user"

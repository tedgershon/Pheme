"""HTTP contract for win streaks; the streak rules are tested in SQL."""

from types import SimpleNamespace

import pytest
from conftest import ROLE_IDS

RANKING = "/api/leaderboard/win-streaks"
OWN = "/api/portfolio/win-streak"
ENTRY = {
    "rank": 1,
    "id": "91000000-0000-0000-0000-000000000001",
    "username": "player",
    "display_name": "Player",
    "current_streak": 3,
    "longest_streak": 5,
    "equipped_badges": {},
    "avatar_url": None,
}


@pytest.fixture
def streaks(fixture_database):
    """Record each call and answer it with ``ranking`` or ``own``."""
    state = SimpleNamespace(ranking=[], own={"current_streak": 2, "longest_streak": 4}, calls=[])

    def answer(name, attribute):
        def handler(_database, params):
            state.calls.append((name, params))
            return getattr(state, attribute)

        fixture_database.rpc_handlers[name] = handler

    answer("get_win_streak_leaderboard", "ranking")
    answer("get_user_win_streak", "own")
    yield state
    for name in ("get_win_streak_leaderboard", "get_user_win_streak"):
        del fixture_database.rpc_handlers[name]


def test_ranking_is_public_and_returns_only_public_fields(as_role, streaks):
    streaks.ranking = [ENTRY | {"tartan_coin_balance": 5000, "role": "admin", "andrew_id": "player"}]

    response = as_role("anon").get(RANKING, params={"limit": 5})

    assert response.status_code == 200
    # No earned badges, so nothing is shown beside the name.
    assert response.json() == [ENTRY | {"display_badges": []}]
    assert streaks.calls == [("get_win_streak_leaderboard", {"p_limit": 5})]


def test_ranking_defaults_to_25_and_may_be_empty(as_role, streaks):
    response = as_role("user").get(RANKING)

    assert response.json() == []
    assert streaks.calls == [("get_win_streak_leaderboard", {"p_limit": 25})]


@pytest.mark.parametrize("limit", [0, 101, "many"])
def test_ranking_rejects_an_invalid_limit(as_role, streaks, limit):
    response = as_role("anon").get(RANKING, params={"limit": limit})

    assert response.status_code == 422
    assert [error["field"] for error in response.json()["detail"]["errors"]] == ["query.limit"]
    assert streaks.calls == []


@pytest.mark.parametrize("role", ["user", "admin", "super_admin"])
def test_own_streak_is_always_the_callers(as_role, streaks, role):
    # A client-supplied user ID is ignored, for admins too.
    response = as_role(role).get(OWN, params={"p_user_id": ROLE_IDS["user"], "user_id": "someone"})

    assert response.status_code == 200
    assert response.json() == {"current_streak": 2, "longest_streak": 4}
    assert streaks.calls == [("get_user_win_streak", {"p_user_id": ROLE_IDS[role]})]


def test_own_streak_requires_sign_in(as_role, streaks):
    assert as_role("anon").get(OWN).status_code == 401
    assert streaks.calls == []

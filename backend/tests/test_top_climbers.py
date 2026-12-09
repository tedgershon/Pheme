"""HTTP contract for top climbers; the rank comparison is tested in SQL."""

from types import SimpleNamespace

import pytest

URL = "/api/leaderboard/climbers"
ENTRY = {
    "id": "91000000-0000-0000-0000-000000000001",
    "username": "player",
    "display_name": "Player",
    "starting_rank": 5,
    "current_rank": 2,
    "places_gained": 3,
    "equipped_badges": {},
    "avatar_url": None,
}


@pytest.fixture
def climbers(fixture_database):
    """Record each call and answer it with ``climbers.rows``."""
    state = SimpleNamespace(rows=[], calls=[])

    def handler(_database, params):
        state.calls.append(params)
        return state.rows

    fixture_database.rpc_handlers["get_top_climbers"] = handler
    yield state
    del fixture_database.rpc_handlers["get_top_climbers"]


def test_defaults_to_this_weeks_climbers_across_all_markets(as_role, climbers):
    response = as_role("anon").get(URL)

    assert response.status_code == 200
    assert response.json() == []
    assert climbers.calls == [{"p_period": "weekly", "p_category": None, "p_limit": 25}]


@pytest.mark.parametrize("period", ["daily", "weekly", "monthly"])
@pytest.mark.parametrize("category", ["Buggy", "Academics", "Greek Life", "Sports", "Carnival", "Clubs", "Events", "Dining"])
def test_passes_period_category_and_limit_to_the_database(as_role, climbers, period, category):
    response = as_role("user").get(URL, params={"period": period, "category": category, "limit": 5})

    assert response.status_code == 200
    assert climbers.calls == [{"p_period": period, "p_category": category, "p_limit": 5}]


def test_returns_ranks_and_only_public_fields(as_role, climbers):
    climbers.rows = [ENTRY | {"tartan_coin_balance": 5000, "points": 12, "andrew_id": "player"}]

    response = as_role("anon").get(URL)

    assert response.status_code == 200
    # No earned badges, so nothing is shown beside the name.
    assert response.json() == [ENTRY | {"display_badges": []}]


@pytest.mark.parametrize(
    "params, field",
    [
        ({"period": "all_time"}, "period"),
        ({"period": "yearly"}, "period"),
        ({"category": "All"}, "category"),
        ({"category": "Other"}, "category"),
        ({"limit": 0}, "limit"),
        ({"limit": 101}, "limit"),
    ],
)
def test_invalid_parameters_are_rejected_before_the_database(as_role, climbers, params, field):
    response = as_role("anon").get(URL, params=params)

    assert response.status_code == 422
    detail = response.json()["detail"]
    assert detail["code"] == "VALIDATION_FAILED"
    assert [error["field"] for error in detail["errors"]] == [f"query.{field}"]
    assert climbers.calls == []

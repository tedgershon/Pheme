"""HTTP contract for the points rankings; the aggregation is tested in SQL."""

from types import SimpleNamespace

import pytest

URL = "/api/leaderboard/points"
ENTRY = {
    "rank": 1,
    "id": "91000000-0000-0000-0000-000000000001",
    "username": "player",
    "display_name": "Player",
    "points": -12.5,
    "equipped_badges": {},
    "avatar_url": None,
}


@pytest.fixture
def ranking(fixture_database):
    """Record each ranking call and answer it with ``ranking.rows``."""

    state = SimpleNamespace(rows=[], calls=[])

    def handler(_database, params):
        state.calls.append(params)
        return state.rows

    fixture_database.rpc_handlers["get_points_leaderboard"] = handler
    yield state
    del fixture_database.rpc_handlers["get_points_leaderboard"]


def test_defaults_to_the_overall_all_time_ranking(as_role, ranking):
    response = as_role("anon").get(URL)

    assert response.status_code == 200
    assert response.json() == []
    assert ranking.calls == [{"p_period": "all_time", "p_category": None, "p_limit": 25}]


@pytest.mark.parametrize("period", ["daily", "weekly", "monthly", "all_time"])
@pytest.mark.parametrize("category", ["Buggy", "Academics", "Greek Life", "Sports", "Carnival", "Clubs", "Events", "Dining"])
def test_passes_period_category_and_limit_to_the_database(as_role, ranking, period, category):
    response = as_role("user").get(URL, params={"period": period, "category": f" {category} ", "limit": 5})

    assert response.status_code == 200
    assert ranking.calls == [{"p_period": period, "p_category": category, "p_limit": 5}]


def test_returns_only_public_fields(as_role, ranking):
    ranking.rows = [ENTRY | {"tartan_coin_balance": 5000, "role": "admin", "andrew_id": "player"}]

    response = as_role("anon").get(URL)

    assert response.status_code == 200
    # No earned badges, so nothing is shown beside the name.
    assert response.json() == [ENTRY | {"display_badges": []}]


@pytest.mark.parametrize(
    "params, field",
    [
        ({"period": "yearly"}, "period"),
        ({"period": ""}, "period"),
        # "All" and its older name mean no topic; omit the category for the overall ranking.
        ({"category": "All"}, "category"),
        ({"category": "General"}, "category"),
        ({"category": "Other"}, "category"),
        ({"category": ""}, "category"),
        ({"limit": 0}, "limit"),
        ({"limit": 101}, "limit"),
    ],
)
def test_invalid_parameters_are_rejected_before_the_database(as_role, ranking, params, field):
    response = as_role("anon").get(URL, params=params)

    assert response.status_code == 422
    detail = response.json()["detail"]
    assert detail["code"] == "VALIDATION_FAILED"
    assert [error["field"] for error in detail["errors"]] == [f"query.{field}"]
    assert ranking.calls == []

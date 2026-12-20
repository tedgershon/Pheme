"""HTTP contract for login streaks; the streak rules are tested in SQL."""

import logging

import pytest
from conftest import ROLE_IDS

ME = "/api/auth/me"


@pytest.fixture
def check_in(fixture_database):
    """Install a check-in answer and record the calls made for it."""
    calls = []

    def install(answer):
        def handler(_database, params):
            calls.append(params)
            if isinstance(answer, Exception):
                raise answer
            return answer

        fixture_database.rpc_handlers["record_login_check_in"] = handler
        return calls

    yield install
    fixture_database.rpc_handlers.pop("record_login_check_in", None)


@pytest.mark.parametrize("role", ["user", "admin", "super_admin"])
def test_profile_request_checks_in_the_caller_and_returns_streaks(as_role, check_in, role):
    calls = check_in({"current_streak": 3, "longest_streak": 8, "last_active_date": "2026-11-30"})

    # A client-supplied user ID is ignored.
    response = as_role(role).get(ME, params={"p_user_id": ROLE_IDS["user"], "user_id": "someone"})

    assert response.status_code == 200
    assert calls == [{"p_user_id": ROLE_IDS[role]}]
    body = response.json()
    assert (body["current_streak"], body["longest_streak"]) == (3, 8)
    assert "last_active_date" not in body


def test_anonymous_request_records_nothing(as_role, check_in):
    calls = check_in({"current_streak": 1, "longest_streak": 1})

    assert as_role("anon").get(ME).status_code == 401
    assert calls == []


@pytest.mark.parametrize(
    "answer",
    [RuntimeError("private database diagnostic"), None, {}, {"current_streak": 1}, []],
    ids=["error", "empty", "no-values", "partial", "wrong-shape"],
)
def test_failed_check_in_is_logged_and_the_profile_still_loads(as_role, check_in, caplog, answer):
    check_in(answer)

    with caplog.at_level(logging.WARNING, logger="routers.auth"):
        response = as_role("user").get(ME)

    assert response.status_code == 200
    body = response.json()
    assert body["current_streak"] is None
    assert body["longest_streak"] is None
    assert body["display_name"]
    assert "private" not in response.text
    assert [record.message for record in caplog.records if record.name == "routers.auth"] == [
        f"Login check-in failed for user {ROLE_IDS['user']}"
    ]


def test_profile_updates_do_not_check_in(as_role, check_in):
    calls = check_in({"current_streak": 1, "longest_streak": 1})

    response = as_role("user").patch("/api/auth/profile", json={"display_name": "Test user"})

    assert response.status_code == 200
    # A save is not the account snapshot: it carries no streak, not a null one.
    assert "current_streak" not in response.json()
    assert "longest_streak" not in response.json()
    assert calls == []

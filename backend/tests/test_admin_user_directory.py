"""The Manage User Roles directory route (#161).

The in-memory fixture stands in for ``admin_list_users``; the SQL ordering,
cursor and grants are checked in supabase/tests/admin_user_directory.sql.
These tests check that the route pages through the whole directory, filters,
and only answers super admins.
"""

import pytest
from _matrix_rpc import admin_list_users

USERS = "/api/admin/users"
# Inserted out of order, with mixed-case spellings and a pair differing in case.
EXTRA = ["zeta", "Mike", "alpha", "BRAVO", "bravo", "x-ray", "Echo", "delta", "golf", "Hotel",
         "india", "Juliet", "kilo", "lima", "November", "oscar", "papa", "Quebec", "romeo",
         "sierra", "tango", "Uniform", "victor", "whiskey", "yankee", "charlie"]


@pytest.fixture
def directory(fixture_database, monkeypatch):
    monkeypatch.setitem(fixture_database.rpc_handlers, "admin_list_users", admin_list_users)
    rows = [{"id": f"93000000-0000-0000-0000-{n:012d}", "andrew_id": andrew_id, "username": f"dir{n}",
             "display_name": None, "role": "admin" if n % 5 == 0 else "user",
             "created_at": "2026-01-01T00:00:00+00:00"} for n, andrew_id in enumerate(EXTRA)]
    profiles = fixture_database.rows["profiles"]
    profiles.extend(rows)
    yield sorted([row["andrew_id"] for row in profiles], key=lambda a: (a.lower(), a))
    for row in rows:
        profiles.remove(row)


def walk(client, **params):
    seen, after, pages = [], None, 0
    while True:
        response = client.get(USERS, params={**params, **({"after": after} if after else {})})
        assert response.status_code == 200, response.text
        body = response.json()
        seen += body["users"]
        pages += 1
        if body["next_cursor"] is None:
            return seen, pages
        assert body["next_cursor"] == body["users"][-1]["andrew_id"]
        after = body["next_cursor"]


def test_without_a_query_every_account_is_listed_a_to_z_across_pages(as_role, directory):
    assert len(directory) > 20

    users, pages = walk(as_role("super_admin"), limit=7)

    assert [u["andrew_id"] for u in users] == directory
    assert users[-1]["andrew_id"] == "zeta"
    assert pages == -(-len(directory) // 7)
    assert {u["role"] for u in users} == {"user", "admin", "super_admin"}
    assert set(users[0]) == {"id", "andrew_id", "username", "display_name", "role", "created_at"}


def test_the_default_page_holds_the_whole_small_directory(as_role, directory):
    body = as_role("super_admin").get(USERS).json()

    assert [u["andrew_id"] for u in body["users"]] == directory
    assert body["next_cursor"] is None


def test_a_page_that_exactly_fills_the_limit_is_the_last(as_role, directory):
    body = as_role("super_admin").get(USERS, params={"limit": len(directory)}).json()

    assert len(body["users"]) == len(directory)
    assert body["next_cursor"] is None


def test_a_partial_andrew_id_filters_ignoring_case_in_the_same_order(as_role, directory):
    users, _ = walk(as_role("super_admin"), q="  BRA ", limit=1)

    assert [u["andrew_id"] for u in users] == ["BRAVO", "bravo"]


@pytest.mark.parametrize("q", ["", "   "])
def test_a_blank_query_lists_everyone(as_role, directory, q):
    body = as_role("super_admin").get(USERS, params={"q": q}).json()

    assert [u["andrew_id"] for u in body["users"]] == directory


@pytest.mark.parametrize("params", [{"limit": 0}, {"limit": 501}, {"after": ""}, {"q": "x" * 65}])
def test_out_of_range_parameters_are_refused(as_role, directory, params):
    response = as_role("super_admin").get(USERS, params=params)

    assert response.status_code == 422
    assert response.json()["detail"]["code"] == "VALIDATION_FAILED"


@pytest.mark.parametrize(("role", "status", "code"), [
    ("anon", 401, "UNAUTHORIZED"),
    ("user", 403, "SUPER_ADMIN_REQUIRED"),
    ("admin", 403, "SUPER_ADMIN_REQUIRED"),
])
def test_only_super_admins_can_list_accounts(as_role, directory, role, status, code):
    response = as_role(role).get(USERS)

    assert response.status_code == status
    assert response.json()["detail"]["code"] == code
    assert "andrew_id" not in response.text

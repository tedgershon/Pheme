"""A profile save and the account snapshot are different responses (#222).

``GET /api/auth/me`` computes the wallet, today's claim and the login streaks
for the request. The two profile save routes return only the stored profile,
so a save can never present a default claim status or streak as the account's.
``PATCH`` also names the photo the save replaced (#228).
"""

import pytest
from conftest import ROLE_IDS

from schemas.user import ProfileSaveResponse, ProfileUpdateResponse, UserProfileResponse

ME = "/api/auth/me"
PROFILE = "/api/auth/profile"

# Stored on the profile row, so the same on both responses.
STORED_FIELDS = {
    "id", "andrew_id", "username", "display_name", "username_confirmed", "created_at",
    "role", "equipped_badges", "avatar_url",
}
# Computed for each GET /me, so absent from a save.
SNAPSHOT_FIELDS = {
    "tartan_coin_balance", "claimed_today", "claim_eligible", "claim_amount", "above_cap",
    "current_streak", "longest_streak",
}
# What each save route returns: the stored fields, and for PATCH the photo it replaced.
PHOTO_REVISION = {"avatar_revision"}
SAVE_FIELDS = {"POST": STORED_FIELDS, "PATCH": STORED_FIELDS | PHOTO_REVISION | {"replaced_avatar_url"}}

ACCOUNTS = {
    "claimed": {
        "balance": 1800,
        "claim": {"claimed_today": True, "eligible": False, "claim_amount": 0, "above_cap": False},
    },
    "capped": {
        "balance": 5200,
        "claim": {"claimed_today": False, "eligible": False, "claim_amount": 0, "above_cap": True},
    },
}
STREAKS = {"current_streak": 4, "longest_streak": 9, "last_active_date": "2026-01-01"}
SAVES = {
    "POST": (PROFILE, {"username": "testuser", "display_name": "After"}, 201),
    "PATCH": (PROFILE, {"display_name": "After"}, 200),
}


@pytest.fixture(params=list(ACCOUNTS))
def account(request, fixture_database, test_profiles):
    """The user's account as claimed today or capped; records the computed calls the API makes."""
    spec = ACCOUNTS[request.param]  # the account's name is the test id
    row = next(row for row in fixture_database.rows["profiles"] if row["id"] == ROLE_IDS["user"])
    saved = dict(row)
    row["tartan_coin_balance"] = spec["balance"]
    calls = []

    def computed(name, answer):
        def handler(_database, params):
            calls.append(name)
            return answer

        return handler

    handlers = fixture_database.rpc_handlers
    handlers["check_claim_eligibility"] = computed("check_claim_eligibility", spec["claim"])
    handlers["record_login_check_in"] = computed("record_login_check_in", STREAKS)
    yield {"balance": spec["balance"], "claim": spec["claim"], "calls": calls}
    row.clear()
    row.update(saved)
    handlers.pop("check_claim_eligibility")
    handlers.pop("record_login_check_in")


def snapshot_of(account):
    return {
        "tartan_coin_balance": account["balance"],
        "claimed_today": account["claim"]["claimed_today"],
        "claim_eligible": account["claim"]["eligible"],
        "claim_amount": account["claim"]["claim_amount"],
        "above_cap": account["claim"]["above_cap"],
        "current_streak": 4,
        "longest_streak": 9,
    }


def computed_fields(body):
    return {field: body[field] for field in SNAPSHOT_FIELDS}


def test_snapshot_reports_every_computed_field(as_role, account):
    response = as_role("user").get(ME)

    assert response.status_code == 200
    body = response.json()
    assert set(body) == STORED_FIELDS | SNAPSHOT_FIELDS | PHOTO_REVISION
    assert computed_fields(body) == snapshot_of(account)
    assert body["andrew_id"] == "test-user"
    assert account["calls"] == ["check_claim_eligibility", "record_login_check_in"]


@pytest.mark.parametrize("method", SAVES)
def test_save_returns_only_the_stored_profile(as_role, account, method):
    path, payload, status = SAVES[method]

    response = as_role("user").request(method, path, json=payload)

    assert response.status_code == status
    body = response.json()
    assert set(body) == SAVE_FIELDS[method]
    assert body.get("replaced_avatar_url") is None
    assert body["display_name"] == "After"
    assert body["andrew_id"] == "test-user"
    assert body["username_confirmed"] is True
    # Computing the claim or recording a visit belongs to GET /me only.
    assert account["calls"] == []


@pytest.mark.parametrize("method", SAVES)
@pytest.mark.parametrize("role", ["user", "admin", "super_admin"])
def test_save_keeps_the_callers_role_and_private_fields(as_role, account, method, role):
    _, payload, status = SAVES[method]
    payload = {**payload, "username": f"test{role.replace('_', '')}"}

    response = as_role(role).request(method, PROFILE, json=payload)

    assert response.status_code == status
    body = response.json()
    assert (body["id"], body["role"]) == (ROLE_IDS[role], role)
    assert body["andrew_id"] == f"test-{role.replace('_', '-')}"
    assert not SNAPSHOT_FIELDS & set(body)


@pytest.mark.parametrize("method", SAVES)
def test_snapshot_after_a_save_still_reports_the_account(as_role, account, method):
    path, payload, _ = SAVES[method]
    client = as_role("user")
    before = client.get(ME).json()

    assert client.request(method, path, json=payload).status_code in (200, 201)
    after = client.get(ME).json()

    assert after["display_name"] == "After"
    assert computed_fields(after) == computed_fields(before) == snapshot_of(account)


@pytest.mark.parametrize(
    ("method", "payload", "status", "code"),
    [
        ("PATCH", {"username": "testadmin"}, 409, "USERNAME_TAKEN"),
        ("POST", {"username": "testadmin"}, 409, "USERNAME_TAKEN"),
        ("PATCH", {"username": "no"}, 400, "VALIDATION_FAILED"),
        ("PATCH", {}, 400, "VALIDATION_FAILED"),
    ],
)
def test_failed_save_changes_nothing_and_carries_no_account_fields(
    as_role, account, method, payload, status, code
):
    client = as_role("user")
    before = client.get(ME).json()
    account["calls"].clear()

    response = client.request(method, PROFILE, json=payload)

    assert response.status_code == status
    assert response.json()["detail"]["code"] == code
    assert set(response.json()) == {"detail"}
    assert not (SNAPSHOT_FIELDS | STORED_FIELDS) & set(response.json()["detail"])
    assert account["calls"] == []
    assert client.get(ME).json() == before


def test_anonymous_save_is_refused(as_role, account):
    assert as_role("anon").patch(PROFILE, json={"display_name": "After"}).status_code == 401
    assert as_role("anon").post(PROFILE, json={"username": "testuser"}).status_code == 401


def test_openapi_documents_the_two_contracts(app_client):
    import main

    spec = main.app.openapi()
    schemas = spec["components"]["schemas"]

    def response_schema(method, path, status):
        content = spec["paths"][path][method]["responses"][status]["content"]
        return content["application/json"]["schema"]["$ref"].rsplit("/", 1)[1]

    assert response_schema("get", ME, "200") == "UserProfileResponse"
    assert response_schema("post", PROFILE, "201") == "ProfileSaveResponse"
    assert response_schema("patch", PROFILE, "200") == "ProfileUpdateResponse"

    snapshot, save = schemas["UserProfileResponse"], schemas["ProfileSaveResponse"]
    assert set(snapshot["properties"]) == STORED_FIELDS | SNAPSHOT_FIELDS | PHOTO_REVISION
    assert set(save["properties"]) == SAVE_FIELDS["POST"]
    assert set(schemas["ProfileUpdateResponse"]["properties"]) == SAVE_FIELDS["PATCH"]
    # A snapshot is never partly defaulted: every computed field is required.
    assert SNAPSHOT_FIELDS <= set(snapshot["required"])
    assert "username_confirmed" in save["required"]
    assert set(save["required"]) <= STORED_FIELDS
    assert STORED_FIELDS - {"display_name", "avatar_url", "equipped_badges", "role"} <= set(save["required"])


def test_models_match_the_documented_fields():
    assert set(ProfileSaveResponse.model_fields) - {"username_confirmed_at"} == STORED_FIELDS - {"username_confirmed"}
    assert set(ProfileUpdateResponse.model_fields) - {"username_confirmed_at"} == (
        SAVE_FIELDS["PATCH"] - {"username_confirmed"}
    )
    assert set(UserProfileResponse.model_fields) - {"username_confirmed_at"} == (
        STORED_FIELDS - {"username_confirmed"} | SNAPSHOT_FIELDS | PHOTO_REVISION
    )

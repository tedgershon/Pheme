"""POST /api/admin/markets/{id}/review answers an approval and a denial differently.

An approval returns a summary object and a denial returns an array holding the
denied market. These tests drive both actions through the HTTP entry point and
hold three descriptions of the answer to the data it returns: the OpenAPI
success schema, the TypeScript declarations in frontend/src/lib/types.ts and the
rows the stored function leaves behind. The frontend file is read as text, so
this runs in the backend CI job without a frontend build.
"""

import json
import re
from pathlib import Path

import jsonschema
import pytest
from _matrix_rpc import review_market
from conftest import ROLE_IDS

import main

PATH = "/api/admin/markets/{}/review"
FRONTEND_LIB = Path(__file__).resolve().parents[2] / "frontend" / "src" / "lib"
ADMIN_ID = ROLE_IDS["admin"]
CREATOR_ID = ROLE_IDS["user"]

OPENAPI = main.app.openapi()
SUCCESS_SCHEMA = OPENAPI["paths"]["/api/admin/markets/{market_id}/review"]["post"][
    "responses"]["200"]["content"]["application/json"]["schema"]
COMPONENTS = OPENAPI["components"]


def conforms(body, schema=SUCCESS_SCHEMA) -> bool:
    """Whether the body matches the schema FastAPI publishes, with its references resolved."""
    validator = jsonschema.Draft202012Validator(
        {**schema, "components": COMPONENTS}, format_checker=jsonschema.FormatChecker(),
    )
    return validator.is_valid(body)


@pytest.fixture
def review(as_role, seed_market, fixture_database, monkeypatch):
    """Review a fresh proposal as the admin; the stored function and its side effects are recorded."""
    calls = {"review": [], "notifications": [], "badges": []}
    handlers = fixture_database.rpc_handlers

    def stored_review(db, params):
        calls["review"].append(params)
        return review_market(db, params)

    monkeypatch.setitem(handlers, "review_market", stored_review)
    monkeypatch.setitem(handlers, "create_market_notification", lambda _db, p: calls["notifications"].append(p))
    monkeypatch.setitem(handlers, "check_and_award_badges", lambda _db, p: calls["badges"].append(p) or [])

    def act(body, **market_fields):
        market = seed_market("pending_review", **market_fields)
        response = as_role("admin").post(PATH.format(market["id"]), json=body)
        return market, response

    act.calls = calls
    return act


def stored(fixture_database, market_id):
    return next(row for row in fixture_database.rows["markets"] if row["id"] == market_id)


def test_approval_returns_the_summary(review, fixture_database):
    edits = {"title": "Sharper title", "categories": ["Academics"]}
    market, response = review({"action": "approve", "notes": "Looks good", **edits})

    assert response.status_code == 200
    body = response.json()
    assert body == {"market_id": market["id"], "status": "open", "reviewed_by": ADMIN_ID}
    assert conforms(body)

    row = stored(fixture_database, market["id"])
    assert (row["status"], row["title"], row["categories"]) == ("open", "Sharper title", ["Academics"])
    assert (row["reviewed_by"], row["review_notes"]) == (ADMIN_ID, "Looks good")
    [params] = review.calls["review"]
    assert params["p_action"] == "approve"
    assert params["p_notes"] == "Looks good"
    assert params["p_edits"] == edits
    [notice] = review.calls["notifications"]
    assert (notice["p_type"], notice["p_user_id"], notice["p_market_id"]) == (
        "market_approved", CREATOR_ID, market["id"],
    )
    assert "Admin Notes: Looks good" in notice["p_body"]
    assert "Sharper title" in notice["p_body"]
    assert review.calls["badges"] == [{"p_user_id": CREATOR_ID}]


def test_denial_returns_the_denied_market_in_an_array(review, fixture_database):
    market, response = review({"action": "deny", "notes": "  Needs sharper criteria.  ", "title": "Edited"})

    assert response.status_code == 200
    body = response.json()
    assert isinstance(body, list) and len(body) == 1
    assert conforms(body)
    [denied] = body
    assert denied["id"] == market["id"]
    assert (denied["status"], denied["title"]) == ("denied", "Edited")
    assert (denied["reviewed_by"], denied["review_notes"]) == (ADMIN_ID, "Needs sharper criteria.")
    assert denied["category"] == "All"
    assert denied["resolved_automatically"] is False
    assert denied["link"] is None

    assert stored(fixture_database, market["id"])["status"] == "denied"
    [notice] = review.calls["notifications"]
    assert (notice["p_type"], notice["p_user_id"]) == ("market_denied", CREATOR_ID)
    assert "Admin Feedback: Needs sharper criteria." in notice["p_body"]
    # Only an approval can earn the creator a badge.
    assert review.calls["badges"] == []


def test_the_published_schema_names_both_responses():
    members = SUCCESS_SCHEMA["anyOf"]
    assert {"$ref": "#/components/schemas/ReviewApprovalResponse"} in members
    assert {"type": "array", "items": {"$ref": "#/components/schemas/ReviewedMarket"}} in members
    assert len(members) == 2


def test_the_schema_rejects_what_neither_action_returns(review):
    _market, approved = review({"action": "approve"})
    _market, denied = review({"action": "deny", "notes": "No."})
    summary, [row] = approved.json(), denied.json()

    assert not conforms(row)
    assert not conforms([summary])
    assert not conforms({**summary, "status": "approved"})
    assert not conforms({key: value for key, value in summary.items() if key != "reviewed_by"})
    assert not conforms([{**row, "status": "rejected"}])
    assert not conforms([{key: value for key, value in row.items() if key != "review_notes"}])
    assert not conforms("not a market")


def test_a_refused_review_keeps_its_documented_error(as_role, seed_market, fixture_database, monkeypatch):
    monkeypatch.setitem(fixture_database.rpc_handlers, "review_market", review_market)
    expired = seed_market("pending_review", close_at="2020-01-01T00:00:00+00:00")
    response = as_role("admin").post(PATH.format(expired["id"]), json={"action": "approve"})
    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "MARKET_CLOSE_DATE_PASSED"
    assert stored(fixture_database, expired["id"])["status"] == "pending_review"

    open_market = seed_market("open")
    response = as_role("admin").post(PATH.format(open_market["id"]), json={"action": "deny", "notes": "No."})
    assert response.status_code == 400
    assert response.json()["detail"]["code"] == "MARKET_NOT_PENDING_REVIEW"


def test_a_user_cannot_review(as_role, seed_market):
    market = seed_market("pending_review")
    response = as_role("user").post(PATH.format(market["id"]), json={"action": "approve"})
    assert response.status_code == 403
    assert response.json()["detail"]["code"] == "ADMIN_REQUIRED"


# --- the TypeScript declarations ------------------------------------------------

def _ts_source(name):
    return (FRONTEND_LIB / name).read_text(encoding="utf-8")


def _ts_aliases(source):
    """`export type Name = A | "b";` as {name: {members}}, with every alias left unresolved."""
    aliases = {}
    for match in re.finditer(r"^export type (\w+) =\s*([^;]+);", source, re.MULTILINE):
        aliases[match.group(1)] = _members(match.group(2))
    return aliases


def _members(declared):
    return {part.strip() for part in re.split(r"\s*\|\s*", declared.strip()) if part.strip()}


def _resolve(members, aliases):
    resolved = set()
    for member in members:
        resolved |= _resolve(aliases[member], aliases) if member in aliases else {member}
    return resolved


def ts_interface(name):
    """The fields of `export interface name { ... }` as {field: (optional, {type members})}."""
    source = _ts_source("types.ts")
    match = re.search(rf"^export interface {name} \{{(.*?)^\}}", source, re.MULTILINE | re.DOTALL)
    assert match, f"types.ts declares no interface {name}"
    body = re.sub(r"/\*.*?\*/", "", match.group(1), flags=re.DOTALL)
    body = re.sub(r"//[^\n]*", "", body)
    fields = {}
    for field, optional, declared in re.findall(r"^\s*(\w+)(\??):\s*([^;]+);", body, re.MULTILINE):
        fields[field] = (bool(optional), _resolve(_members(declared), _ts_aliases(source)))
    return fields


def schema_type(schema):
    """The TypeScript type members a JSON schema property corresponds to."""
    if "anyOf" in schema:
        return set().union(*(schema_type(member) for member in schema["anyOf"]))
    if "$ref" in schema:
        return schema_type(COMPONENTS["schemas"][schema["$ref"].rsplit("/", 1)[1]])
    if "const" in schema:
        return {json.dumps(schema["const"])}
    if "enum" in schema:
        return {json.dumps(value) for value in schema["enum"]}
    kind = schema["type"]
    if kind == "array":
        (item,) = schema_type(schema["items"])
        return {f"{item}[]"}
    return {{"integer": "number"}.get(kind, kind)}


@pytest.mark.parametrize("model, interface", [
    ("ReviewApprovalResponse", "ReviewApprovalResponse"),
    ("ReviewedMarket", "ReviewedMarket"),
])
def test_the_typescript_interface_matches_the_published_schema(model, interface):
    schema = COMPONENTS["schemas"][model]
    declared = ts_interface(interface)

    assert set(declared) == set(schema["properties"]), "fields differ between types.ts and the OpenAPI schema"
    for field, (optional, members) in declared.items():
        assert not optional, f"{interface}.{field} is optional but the response always carries it"
        assert field in schema["required"], f"{model}.{field} is not required in the OpenAPI schema"
        assert members == schema_type(schema["properties"][field]), f"{interface}.{field} has a different type"


def test_the_interfaces_describe_the_data_returned_over_http(review):
    _market, approved = review({"action": "approve"})
    _market, denied = review({"action": "deny", "notes": "No."})

    assert set(ts_interface("ReviewApprovalResponse")) == set(approved.json())
    assert set(ts_interface("ReviewedMarket")) == set(denied.json()[0])


def test_the_client_declares_each_response():
    signatures = re.findall(
        r"export function reviewMarket\([^)]*\):\s*Promise<([^>{;]+)>", _ts_source("api.ts"),
    )

    # Two overloads by action, one for a runtime action, and the implementation.
    assert sorted(signatures) == sorted([
        "ReviewApprovalResponse", "ReviewedMarket[]", "ReviewMarketResponse", "ReviewMarketResponse",
    ])
    declared = _ts_aliases(_ts_source("types.ts"))["ReviewMarketResponse"]
    assert declared == {"ReviewApprovalResponse", "ReviewedMarket[]"}

"""Opt-in OpenAPI and anonymous access checks against the in-process API."""

import os

import pytest

# Skip before importing the optional packages, so that ordinary collection
# works in an environment without them.
if os.environ.get("SCHEMATHESIS") != "1":
    pytest.skip("schemathesis is opt-in via SCHEMATHESIS=1", allow_module_level=True)

from copy import deepcopy
from urllib.parse import unquote

import schemathesis
from _matrix_cells import MATRIX_CELLS, UNKNOWN_ID
from _matrix_rpc import RPC_HANDLERS
from conftest import FakeGateway, RecordingMailer, UnlimitedContactLimiter
from conftest import TestDatabase as FixtureDatabase
from hypothesis import assume, settings
from schemathesis.checks import (
    content_type_conformance,
    not_a_server_error,
    response_schema_conformance,
    status_code_conformance,
)
from starlette.applications import Starlette
from starlette.responses import JSONResponse
from starlette.routing import Mount, Route

from dependencies import get_supabase_gateway
from services.contact_delivery import get_contact_limiter, get_contact_mailer

# Hand-maintained. Mirror successful anonymous cells in docs/AUTHZ_MATRIX.md
# section 7. The health check sits outside the matrix.
PUBLIC_ENDPOINTS = {
    ("GET", "/"),
    ("GET", "/api/leaderboard"),
    ("GET", "/api/leaderboard/climbers"),
    ("GET", "/api/leaderboard/points"),
    ("GET", "/api/leaderboard/weekly"),
    ("GET", "/api/leaderboard/win-streaks"),
    ("GET", "/api/markets"),
    ("GET", "/api/markets/hot"),
    ("GET", "/api/markets/resolutions"),
    ("GET", "/api/markets/top"),
    ("GET", "/api/markets/trending"),
    ("GET", "/api/markets/{market_id}"),
    ("GET", "/api/markets/{market_id}/bets"),
    ("GET", "/api/markets/{market_id}/community-votes"),
    ("GET", "/api/markets/{market_id}/community-votes/tally"),
    ("GET", "/api/markets/{market_id}/dispute"),
    ("GET", "/api/markets/{market_id}/dispute/submissions"),
    ("GET", "/api/markets/{market_id}/dispute/votes"),
    ("GET", "/api/markets/{market_id}/dispute/votes/tally"),
    ("GET", "/api/rewards/badges"),
    ("GET", "/api/rewards/badges/{user_id}"),
    ("POST", "/api/contact"),
}


@pytest.fixture
def isolated_app(monkeypatch, test_profiles, sentry_events):
    import main

    def fresh_gateway():
        db = FixtureDatabase(deepcopy(test_profiles))
        db.rpc_handlers.update(RPC_HANDLERS)
        return FakeGateway(db)

    def unexpected_gateway(*_args, **_kwargs):
        raise AssertionError("Schemathesis requests must use the in-memory Supabase fixture")

    monkeypatch.setattr("dependencies.SupabaseGateway", unexpected_gateway)
    monkeypatch.setitem(main.app.dependency_overrides, get_supabase_gateway, fresh_gateway)
    # Generated contact requests are recorded, never sent, and never rate limited.
    mailer = RecordingMailer()
    monkeypatch.setitem(main.app.dependency_overrides, get_contact_mailer, lambda: mailer)
    monkeypatch.setitem(main.app.dependency_overrides, get_contact_limiter, UnlimitedContactLimiter)

    # Serve the actual app's schema on a test-only route even when production
    # settings have disabled /openapi.json on main.app.
    async def openapi(_request):
        return JSONResponse(main.app.openapi())

    return Starlette(routes=[Route("/openapi.json", openapi), Mount("/", main.app)])


@pytest.fixture
def api_schema(isolated_app):
    config = schemathesis.Config.from_dict({"generation": {"mode": "positive"}})
    return schemathesis.openapi.from_asgi("/openapi.json", isolated_app, config=config)


schema = schemathesis.pytest.from_fixture("api_schema")


def assume_routable_path(case):
    # ASGI decodes path segments before routing. These values can select a
    # different route (or no route), so its response cannot test this operation.
    for raw_value in (case.path_parameters or {}).values():
        value = unquote(str(raw_value))
        assume(value not in {"", ".", ".."} and not any(char in value for char in "/\r\n"))


@schema.exclude(path="/api/__sentry-test").parametrize()
@settings(max_examples=20)
def test_api_does_not_crash(case):
    assume_routable_path(case)
    # Use a real fixture identity so protected cases can reach their handlers.
    role = "super_admin" if case.operation.path.startswith("/api/admin/") else "user"
    response = case.call(headers={"Authorization": f"Bearer fixture-{role}"})
    case.validate_response(
        response,
        checks=(
            not_a_server_error,
            status_code_conformance,
            content_type_conformance,
            response_schema_conformance,
        ),
    )


@schema.parametrize()
@settings(max_examples=20)
def test_unauth_endpoints_correctly_gated(case):
    assume_routable_path(case)
    if case.headers:
        case.headers.pop("Authorization", None)
    response = case.call()
    operation = (case.method, case.operation.path)
    if operation not in PUBLIC_ENDPOINTS:
        assert response.status_code in (401, 403, 404, 422), (
            f"Anonymous {case.method} {case.operation.path} returned {response.status_code}; "
            "possible unauth bypass"
        )


@pytest.mark.parametrize(
    "cell",
    [cell for cell in MATRIX_CELLS if cell.role == "anon" and cell.expected_status in (401, 403)],
    ids=lambda cell: f"{cell.method} {cell.path}",
)
def test_valid_unauth_requests_are_denied(api_schema, cell):
    # A generated request can miss the route or fail validation before auth.
    # Replay each protected operation with the matrix's known request shape.
    operation = api_schema[cell.path][cell.method]
    body = cell.body({}) if callable(cell.body) else cell.body
    request = operation.Case(
        path_parameters={param.name: UNKNOWN_ID for param in operation.path_parameters},
        query=cell.params,
        **({"body": body} if body is not None else {}),
    )
    response = request.call()
    assert response.status_code in (401, 403), (
        f"Anonymous {cell.method} {cell.path} returned {response.status_code}; "
        "expected 401/403 for a valid request"
    )


def test_public_allowlist_matches_matrix():
    assert PUBLIC_ENDPOINTS == {("GET", "/")} | {
        (cell.method, cell.path)
        for cell in MATRIX_CELLS
        if cell.role == "anon" and 200 <= cell.expected_status < 300
    }

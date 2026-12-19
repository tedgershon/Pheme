"""Role-update HTTP tests with the real Supabase gateway and a scripted transport."""

import json

import httpx
import pytest
from fastapi.testclient import TestClient

from database import SupabaseGateway
from dependencies import get_current_user, get_supabase_gateway

TARGET = "b580900f-ac44-499c-9cef-3455417ecf3f"
PATH = f"/api/admin/users/{TARGET}/role"
UPDATED = {
    "id": TARGET, "andrew_id": "test-target", "username": "target",
    "display_name": "Test Target", "role": "admin",
}
NOT_FOUND = {"detail": {"code": "NOT_FOUND", "message": "User not found."}}
INTERNAL_ERROR = {"detail": {"code": "INTERNAL_ERROR", "message": "Internal server error."}}


def singular_error(rows):
    # Captured from local PostgREST for a missing profiles primary key.
    return httpx.Response(406, json={
        "code": "PGRST116", "message": "Cannot coerce the result to a single JSON object",
        "details": f"The result contains {rows} rows", "hint": None,
    })


@pytest.fixture
def update_role(monkeypatch, test_profiles):
    import main

    def send(read_response, write_response=None):
        def respond(request):
            requests.append(request)
            if request.method == "GET":
                return read_response
            if request.method == "PATCH" and write_response is not None:
                return write_response
            raise AssertionError(f"Unexpected PostgREST request: {request.method}")

        requests = []
        gateway = SupabaseGateway(
            "https://supabase.test", "public-key", "service-key", transport=httpx.MockTransport(respond),
        )
        monkeypatch.setattr(main.app, "dependency_overrides", {
            get_current_user: lambda: test_profiles["super_admin"],
            get_supabase_gateway: lambda: gateway,
        })
        with TestClient(main.app, raise_server_exceptions=False) as client:
            response = client.put(PATH, json={"role": "admin"})

        expected_methods = ["GET"] if write_response is None else ["GET", "PATCH"]
        assert [request.method for request in requests] == expected_methods
        for request in requests:
            assert request.url.path == "/rest/v1/profiles"
            assert request.url.params["id"] == f"eq.{TARGET}"
            # Only the service role may change a role.
            assert request.headers["apikey"] == "service-key"
            assert request.headers["authorization"] == "Bearer service-key"
        assert requests[0].headers["accept"] == "application/vnd.pgrst.object+json"
        if write_response is not None:
            assert "return=representation" in requests[1].headers["prefer"]
            assert json.loads(requests[1].content) == {"role": "admin"}
        return response

    return send


def test_missing_target_returns_safe_404(update_role):
    response = update_role(singular_error(0))
    assert response.status_code == 404
    assert response.json() == NOT_FOUND


def test_target_disappears_before_update(update_role):
    response = update_role(httpx.Response(200, json={"id": TARGET}), httpx.Response(200, json=[]))
    assert response.status_code == 404
    assert response.json() == NOT_FOUND


def test_existing_target_returns_updated_profile(update_role):
    response = update_role(httpx.Response(200, json={"id": TARGET}), httpx.Response(200, json=[UPDATED]))
    assert response.status_code == 200
    assert response.json() == UPDATED


@pytest.mark.parametrize("phase", ["read", "write"])
def test_unexpected_storage_error_remains_observable(update_role, sentry_events, phase):
    db_error = httpx.Response(500, json={
        "code": "XX000", "message": "private database diagnostic", "details": None, "hint": None,
    })
    if phase == "write":
        response = update_role(httpx.Response(200, json={"id": TARGET}), db_error)
    else:
        response = update_role(db_error)
    assert response.status_code == 500
    assert response.json() == INTERNAL_ERROR
    assert len(sentry_events) == 1


def test_multiple_target_rows_remain_observable(update_role, sentry_events):
    response = update_role(singular_error(2))
    assert response.status_code == 500
    assert response.json() == INTERNAL_ERROR
    assert len(sentry_events) == 1


def test_multiple_updated_rows_remain_observable(update_role, sentry_events):
    response = update_role(httpx.Response(200, json={"id": TARGET}), httpx.Response(200, json=[UPDATED, UPDATED]))
    assert response.status_code == 500
    assert response.json() == INTERNAL_ERROR
    assert len(sentry_events) == 1

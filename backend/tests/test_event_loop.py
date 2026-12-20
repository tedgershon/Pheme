"""Blocking Supabase calls must not hold up other requests, or lose their context.

The app runs on one event loop, as under uvicorn, with the real gateway on an
in-memory transport. The transport holds one chosen call until the test has
seen an unrelated request answered, so the order of events decides the result.
The timeout only ends a run in which the held call has stopped the loop.

The shared fixtures in conftest.py enforce the same rule for Auth and
for table and RPC execution.
"""

import asyncio
import logging
import socket
import threading
import uuid
from types import SimpleNamespace

import httpx
import pytest
from conftest import FakeGateway
from fastapi import Depends
from fastapi.testclient import TestClient
from starlette.concurrency import run_in_threadpool

import dependencies
import observability
from database import SupabaseGateway
from dependencies import ServiceDatabase, get_supabase_gateway

TIMEOUT = 5
USER_ID = str(uuid.uuid4())
MARKET_ID = str(uuid.uuid4())
BETS = f"/api/markets/{MARKET_ID}/bets"
AUTH_PATH = "/auth/v1/user"
PROFILE_PATH = "/rest/v1/profiles"
PLACE_BET_PATH = "/rest/v1/rpc/place_bet"
BADGES_PATH = "/rest/v1/rpc/check_and_award_badges"
BET = {"side": "YES", "amount": 10}
ANSWERS = {
    AUTH_PATH: {
        "id": USER_ID, "aud": "authenticated", "role": "authenticated",
        "app_metadata": {}, "user_metadata": {}, "created_at": "2026-01-01T00:00:00Z",
    },
    PROFILE_PATH: {"id": USER_ID, "role": "user", "username": "fixture"},
    PLACE_BET_PATH: {"bet_id": str(uuid.uuid4()), "new_balance": 990},
}


class HeldSupabase:
    """Auth and PostgREST in memory. Calls to ``held_path`` wait for ``release``."""

    def __init__(self):
        self.held_path = None
        self.broken_path = None
        self.reached = threading.Event()
        self.release = threading.Event()
        self.events = []

    def __call__(self, request):
        path = request.url.path
        if path == self.held_path:
            self.events.append("held call started")
            self.reached.set()
            released = self.release.wait(TIMEOUT)
            self.events.append("held call finished" if released else "held call gave up")
        else:
            self.events.append(path)
        if path == self.broken_path:
            return httpx.Response(500, json={"message": "synthetic failure", "code": "XX000"})
        return httpx.Response(200, json=ANSWERS.get(path, []))


@pytest.fixture
def supabase(monkeypatch):
    import main

    held = HeldSupabase()
    gateway = SupabaseGateway("http://supabase.test", "public", "service", transport=httpx.MockTransport(held))
    monkeypatch.setattr(main.app, "dependency_overrides", {get_supabase_gateway: lambda: gateway})
    yield held
    held.release.set()


def one_loop_client():
    """A client whose overlapping requests share the test's event loop."""
    import main

    return httpx.AsyncClient(transport=httpx.ASGITransport(main.app), base_url="http://api.test")


async def test_first_requests_share_one_gateway_without_blocking_health_checks(monkeypatch):
    started = threading.Event()
    release = threading.Event()
    created = []

    def build_gateway(*args):
        gateway = object()
        created.append(gateway)
        started.set()
        assert release.wait(TIMEOUT), "Gateway construction blocked the event loop"
        return gateway

    settings = SimpleNamespace(
        supabase_url="http://supabase.test", supabase_key="public", supabase_service_role_key="service",
    )
    monkeypatch.setattr(dependencies, "_gateway", None)
    monkeypatch.setattr(dependencies, "get_settings", lambda: settings)
    monkeypatch.setattr(dependencies, "SupabaseGateway", build_gateway)

    async with one_loop_client() as client:
        first = asyncio.create_task(get_supabase_gateway())
        try:
            assert await asyncio.to_thread(started.wait, TIMEOUT)
            second = asyncio.create_task(get_supabase_gateway())
            health = await client.get("/")
        finally:
            release.set()
        gateways = await asyncio.gather(first, second)

    assert health.status_code == 200
    assert len(created) == 1
    assert gateways == [created[0], created[0]]
    assert await get_supabase_gateway() is created[0]


@pytest.mark.parametrize(("method", "path", "signed_in", "held_path"), [
    pytest.param("GET", "/api/notifications", True, AUTH_PATH, id="required auth"),
    pytest.param("GET", "/api/notifications", True, PROFILE_PATH, id="profile read"),
    pytest.param("GET", BETS, True, AUTH_PATH, id="optional auth"),
    pytest.param("GET", BETS, False, "/rest/v1/bets", id="handler read"),
    pytest.param("POST", BETS, True, PLACE_BET_PATH, id="bet placement"),
])
async def test_unrelated_request_completes_while_supabase_is_slow(supabase, method, path, signed_in, held_path):
    supabase.held_path = held_path
    async with one_loop_client() as client:
        slow = asyncio.create_task(client.request(
            method, path, json=BET if method == "POST" else None,
            headers={"Authorization": "Bearer fixture"} if signed_in else {},
        ))
        assert await asyncio.to_thread(supabase.reached.wait, TIMEOUT)
        unrelated = await client.get("/api/leaderboard")
        supabase.events.append("unrelated request answered")
        supabase.release.set()
        answered = await slow

    assert unrelated.status_code == 200
    assert answered.is_success, answered.text
    order = [event for event in supabase.events if not event.startswith("/")]
    assert order == ["held call started", "unrelated request answered", "held call finished"]


@pytest.mark.parametrize(("held_path", "before", "after"), [
    pytest.param(AUTH_PATH, [], [PROFILE_PATH], id="cancel during token check"),
    pytest.param(PROFILE_PATH, [AUTH_PATH], [], id="cancel during profile lookup"),
    pytest.param(PLACE_BET_PATH, [AUTH_PATH, PROFILE_PATH], [BADGES_PATH], id="cancel during bet"),
])
async def test_task_cancellation_finishes_only_the_started_worker(supabase, held_path, before, after):
    """A cancelled task can finish authentication without placing a bet.

    Once the bet handler starts, its badge check must run too.
    """
    supabase.held_path = held_path
    async with one_loop_client() as client:
        bet = asyncio.create_task(client.post(BETS, json=BET, headers={"Authorization": "Bearer fixture"}))
        assert await asyncio.to_thread(supabase.reached.wait, TIMEOUT)
        bet.cancel()
        await asyncio.sleep(0)  # Deliver the cancellation while the call is held.
        supabase.release.set()
        with pytest.raises(asyncio.CancelledError):
            await bet

    assert supabase.events == [*before, "held call started", "held call finished", *after]


async def test_logs_from_a_handler_name_its_request_and_user(supabase, caplog):
    """Context set on a worker thread would be lost before the handler runs on another."""
    supabase.broken_path = BADGES_PATH
    caplog.handler.addFilter(observability._ContextFilter())
    caplog.set_level(logging.WARNING, logger="routers.bets")
    async with one_loop_client() as client:
        response = await client.post(
            BETS, json=BET, headers={"Authorization": "Bearer fixture", "x-request-id": "bet-request"},
        )

    assert response.status_code == 201
    warning, = [record for record in caplog.records if record.name == "routers.bets"]
    assert (warning.request_id, warning.user_id) == ("bet-request", USER_ID)


@pytest.mark.parametrize("build", [
    pytest.param(lambda db: db.table("profiles").select("id"), id="table"),
    pytest.param(lambda db: db.rpc("check_claim_eligibility"), id="rpc"),
])
async def test_only_query_execution_requires_a_worker(fixture_database, build):
    service = FakeGateway(fixture_database).service()
    query = build(service)
    assert (await run_in_threadpool(query.execute)).data is not None

    query = await run_in_threadpool(build, service)
    with pytest.raises(AssertionError, match="blocks the event loop"):
        query.execute()


def test_the_fake_gateway_accepts_async_handlers_that_move_blocking_calls(monkeypatch, fixture_database):
    """The README's async example passes; the same call made on the event loop does not."""
    import main

    monkeypatch.setattr(main.app.router, "routes", list(main.app.router.routes))
    monkeypatch.setattr(main.app, "dependency_overrides", {
        get_supabase_gateway: lambda: FakeGateway(fixture_database),
    })

    def count_profiles(service):
        return len(service.table("profiles").select("id").execute().data)

    @main.app.get("/__test/offloaded")
    async def offloaded(service: ServiceDatabase):
        await asyncio.sleep(0)
        return await run_in_threadpool(count_profiles, service)

    @main.app.get("/__test/blocking")
    async def blocking(service: ServiceDatabase):
        return count_profiles(service)

    def blocking_dependency(service: ServiceDatabase):
        return count_profiles(service)

    @main.app.get("/__test/dependency")
    async def dependency(count: int = Depends(blocking_dependency)):
        return count

    with TestClient(main.app, raise_server_exceptions=False) as client:
        statuses = [client.get(f"/__test/{name}").status_code for name in ("offloaded", "dependency", "blocking")]
    assert statuses == [200, 200, 500]


def test_connections_carry_one_request_at_a_time():
    """httpcore's HTTP/2 connection is not safe to share between threads, so never offer it.

    Reads the TLS hello both pools send. Local Supabase is plain HTTP/1.1, so
    only the hosted project would otherwise negotiate HTTP/2.
    """
    hellos = []

    with socket.create_server(("127.0.0.1", 0)) as server:
        def hang_up():
            for _ in range(2):
                connection, _address = server.accept()
                with connection:
                    hellos.append(connection.recv(65536))

        listener = threading.Thread(target=hang_up, daemon=True)
        listener.start()
        gateway = SupabaseGateway(f"https://127.0.0.1:{server.getsockname()[1]}", "public", "service")
        with pytest.raises(httpx.TransportError):
            gateway.anonymous().table("markets").select("id").execute()
        with pytest.raises(httpx.TransportError):
            gateway.get_user("token")
        listener.join(TIMEOUT)

    assert [(b"\x08http/1.1" in hello, b"\x02h2" in hello) for hello in hellos] == [(True, False)] * 2

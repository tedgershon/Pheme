"""Each request's database identity, observed where its credentials leave the API.

The real gateway and dependencies run against an in-memory httpx transport
that answers as Supabase Auth and PostgREST. The transport records, for every
request it receives, the identity its credentials name (anonymous, the service
role, or which synthetic caller) and the API request that sent it, by
``x-request-id``. In the overlap test each API request runs on its own event
loop, as on its own worker thread, and waits at a barrier inside its first data
request until every other one is there too, so all of them are in flight at
once on the gateway's shared pools.

Keys, tokens and user IDs are random for each test. Recorded operations and
assertion messages name identities, never credentials, and httpx's request log
is kept quiet because its URLs carry PostgREST filters such as user IDs.
"""

import contextvars
import itertools
import json
import logging
import secrets
import threading
import uuid
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import httpx
import pytest
from fastapi.testclient import TestClient

import observability
from database import SupabaseGateway
from dependencies import Caller, get_supabase_gateway

SUPABASE_URL = "http://supabase.test"
SINGLE_ROW = "application/vnd.pgrst.object+json"
MARKET_ID = str(uuid.uuid4())
MARKET = {
    "id": MARKET_ID, "slug": "fixture-market", "title": "Fixture market", "description": "In memory",
    "creator_id": str(uuid.uuid4()), "created_at": "2026-01-01T00:00:00+00:00",
    "close_at": "2099-01-01T00:00:00+00:00", "status": "open", "resolution_criteria": "Published result",
    "category": "All", "categories": ["All"], "yes_pool_total": 0, "no_pool_total": 0, "market_type": "binary",
}


class Supabase:
    """Auth and PostgREST in memory, recording who sent each request.

    A caller named in ``revoked`` has a token that Auth refuses, like the token
    of a session that has ended. Data requests by identities in ``failing``
    break off with a connection error.
    """

    def __init__(self, callers, revoked=()):
        self.public_key = secrets.token_urlsafe(24)
        self.service_key = secrets.token_urlsafe(24)
        self.tokens = {name: secrets.token_urlsafe(32) for name in (*callers, *revoked)}
        self.user_ids = {name: str(uuid.uuid4()) for name in callers}
        self.operations = []
        self.expected_users = {}
        self.wrong_targets = []
        self.failing = set()
        self.barrier = None
        self._held = set()
        self._lock = threading.Lock()

    def secrets(self):
        return [self.public_key, self.service_key, *self.tokens.values(), *self.user_ids.values()]

    def caller_named(self, user_id):
        return next(name for name, known in self.user_ids.items() if known == user_id)

    def identity(self, request):
        key = request.headers.get("apikey")
        bearer = request.headers.get("authorization", "").removeprefix("Bearer ")
        if key == bearer == self.service_key:
            return "service"
        if key == self.public_key:
            if bearer == self.public_key:
                return "anonymous"
            for name, token in self.tokens.items():
                if bearer == token:
                    return f"caller {name}"
        return "unknown"

    def by_request(self):
        assert self.wrong_targets == [], "service operation targeted a different user"
        found = {}
        for request_id, identity, method, path in self.operations:
            found.setdefault(request_id, []).append((identity, method, path))
        return found

    def __call__(self, request):
        identity = self.identity(request)
        request_id = observability.current_request_id()
        path = request.url.path
        data = not path.startswith("/auth/") and not (identity == "service" and path == "/rest/v1/profiles")
        with self._lock:
            self.operations.append((request_id, identity, request.method, path))
            # Service credentials alone don't say whose profile or badges are touched.
            if path in ("/rest/v1/profiles", "/rest/v1/rpc/check_and_award_badges"):
                target = (
                    request.url.params.get("id", "").removeprefix("eq.")
                    if path == "/rest/v1/profiles"
                    else json.loads(request.content).get("p_user_id")
                )
                if not target or target != self.expected_users.get(request_id):
                    self.wrong_targets.append((request_id, path))
            hold = data and self.barrier is not None and request_id not in self._held
            if hold:
                self._held.add(request_id)
        if hold:
            self.barrier.wait(timeout=10)
        if data and identity in self.failing:
            raise httpx.ReadError("synthetic connection failure", request=request)
        return self.respond(request, identity, path)

    def respond(self, request, identity, path):
        name = identity.removeprefix("caller ")
        if path == "/auth/v1/user":
            if name not in self.user_ids:
                return httpx.Response(401, json={"code": 401, "error_code": "bad_jwt", "msg": "invalid JWT"})
            return httpx.Response(200, json={
                "id": self.user_ids[name], "aud": "authenticated", "role": "authenticated",
                "app_metadata": {}, "user_metadata": {}, "created_at": "2026-01-01T00:00:00Z",
            })
        if path == "/rest/v1/profiles":
            user_id = request.url.params["id"].removeprefix("eq.")
            return rows(request, [{"id": user_id, "role": "user", "username": "fixture"}])
        if path == "/rest/v1/markets":
            return rows(request, [MARKET])
        if path == "/rest/v1/notifications":
            return rows(request, [{
                "id": str(uuid.uuid4()), "user_id": self.user_ids[name], "type": "market_closed",
                "title": "Closed", "body": "Closed", "is_read": False,
                "created_at": "2026-01-01T00:00:00+00:00", "metadata": {"market_id": MARKET_ID},
            }])
        if path == "/rest/v1/rpc/check_and_award_badges":
            return httpx.Response(200, json=[])
        raise AssertionError(f"Unexpected request: {request.method} {path}")


def rows(request, found):
    """PostgREST's answer: one object for ``.single()``, otherwise a list."""
    return httpx.Response(200, json=found[0] if request.headers.get("accept") == SINGLE_ROW else found)


@pytest.fixture
def supabase(monkeypatch, caplog):
    import main

    caplog.set_level(logging.DEBUG)
    caplog.set_level(logging.WARNING, logger="httpx")
    fake = Supabase(callers=["a", "b", "c", "d", "e"], revoked=["revoked"])
    gateway = SupabaseGateway(SUPABASE_URL, fake.public_key, fake.service_key, transport=httpx.MockTransport(fake))
    monkeypatch.setattr(main.app, "dependency_overrides", {get_supabase_gateway: lambda: gateway})
    with TestClient(main.app) as client:
        client.get("/")  # Build the middleware stack before requests race to.
    yield fake
    records = [*caplog.get_records("setup"), *caplog.get_records("call")]
    leaked = [record.name for record in records if any(s in record.getMessage() for s in fake.secrets())]
    assert leaked == [], "a log record carried a key, token or user ID"


def headers(supabase, request_id, caller=None):
    sent = {"x-request-id": request_id}
    if caller:
        sent["Authorization"] = f"Bearer {supabase.tokens[caller]}"
        if caller in supabase.user_ids:
            supabase.expected_users[request_id] = supabase.user_ids[caller]
    return sent


def send_together(requests):
    """Send every request at once, each through its own TestClient and event loop."""
    import main

    with ExitStack() as stack:
        clients = [stack.enter_context(TestClient(main.app, raise_server_exceptions=False)) for _ in requests]
        with ThreadPoolExecutor(len(requests)) as pool:
            futures = [
                # Copy this test's context so Sentry captures into sentry_events.
                pool.submit(contextvars.copy_context().run, client.request, method, path, headers=sent)
                for client, (method, path, sent) in zip(clients, requests, strict=True)
            ]
            return [future.result(timeout=30) for future in futures]


def test_overlapping_requests_each_keep_their_own_identity(supabase, sentry_events):
    supabase.failing = {"caller c"}
    # Both b and e read market slugs after the barrier. A shared last-writer
    # token cannot be correct for both, regardless of arrival order.
    supabase.barrier = threading.Barrier(6)
    market = f"/api/markets/{MARKET_ID}"
    responses = send_together([
        ("GET", market, headers(supabase, "anonymous-market")),
        ("GET", market, headers(supabase, "a-market", "a")),
        ("GET", "/api/notifications", headers(supabase, "b-notifications", "b")),
        ("GET", "/api/notifications", headers(supabase, "c-notifications", "c")),
        ("POST", "/api/rewards/check", headers(supabase, "d-badges", "d")),
        ("GET", "/api/notifications", headers(supabase, "e-notifications", "e")),
        ("GET", "/api/notifications", headers(supabase, "revoked-notifications", "revoked")),
    ])

    assert [response.status_code for response in responses] == [200, 200, 200, 500, 200, 200, 401]
    auth = ("GET", "/auth/v1/user")
    profile = ("service", "GET", "/rest/v1/profiles")
    assert supabase.by_request() == {
        "anonymous-market": [
            ("anonymous", "GET", "/rest/v1/markets"),
            ("service", "GET", "/rest/v1/markets"),
        ],
        "a-market": [
            ("caller a", *auth), profile,
            ("caller a", "GET", "/rest/v1/markets"),
            ("service", "GET", "/rest/v1/markets"),
        ],
        "b-notifications": [
            ("caller b", *auth), profile,
            ("caller b", "GET", "/rest/v1/notifications"),
            ("caller b", "GET", "/rest/v1/markets"),
        ],
        "c-notifications": [
            ("caller c", *auth), profile,
            ("caller c", "GET", "/rest/v1/notifications"),
        ],
        "d-badges": [
            ("caller d", *auth), profile,
            ("service", "POST", "/rest/v1/rpc/check_and_award_badges"),
        ],
        "e-notifications": [
            ("caller e", *auth), profile,
            ("caller e", "GET", "/rest/v1/notifications"),
            ("caller e", "GET", "/rest/v1/markets"),
        ],
        # Auth refused the token, so PostgREST never received it.
        "revoked-notifications": [("caller revoked", *auth)],
    }
    assert responses[3].json() == {"detail": {"code": "INTERNAL_ERROR", "message": "Internal server error."}}

    # The failure is reported once, for the caller whose request failed.
    assert len(sentry_events) == 1
    event = sentry_events[0]
    assert event["extra"]["request_id"] == "c-notifications"
    assert supabase.caller_named(event["user"]["id"]) == "c"
    report = json.dumps(event, default=str)
    assert not [s for s in (supabase.public_key, supabase.service_key, *supabase.tokens.values()) if s in report]


def test_a_failed_request_leaves_no_identity_behind(supabase):
    import main

    supabase.failing = {"caller c"}
    with TestClient(main.app, raise_server_exceptions=False) as client:
        failed = client.get("/api/notifications", headers=headers(supabase, "c-fails", "c"))
        supabase.failing.clear()
        anonymous = client.get(f"/api/markets/{MARKET_ID}", headers=headers(supabase, "anonymous-after"))
        retried = client.get("/api/notifications", headers=headers(supabase, "c-retries", "c"))

    assert [failed.status_code, anonymous.status_code, retried.status_code] == [500, 200, 200]
    signed_in = [("caller c", "GET", "/auth/v1/user"), ("service", "GET", "/rest/v1/profiles")]
    assert supabase.by_request() == {
        "c-fails": [*signed_in, ("caller c", "GET", "/rest/v1/notifications")],
        "anonymous-after": [
            ("anonymous", "GET", "/rest/v1/markets"),
            ("service", "GET", "/rest/v1/markets"),
        ],
        "c-retries": [
            *signed_in,
            ("caller c", "GET", "/rest/v1/notifications"),
            ("caller c", "GET", "/rest/v1/markets"),
        ],
    }


def test_a_handle_names_only_its_identity():
    gateway = SupabaseGateway(
        SUPABASE_URL, "public-key", "service-key", transport=httpx.MockTransport(lambda _: httpx.Response(200)),
    )
    token = secrets.token_urlsafe(32)
    shown = [repr(gateway.anonymous()), repr(gateway.caller(token)), repr(gateway.service()), repr(Caller({}, token))]
    assert shown[:3] == ["<Database as anonymous>", "<Database as caller>", "<Database as service>"]
    assert not [text for text in shown if token in text or "key" in text]


def test_every_identity_reuses_one_connection_with_only_its_own_credentials():
    """Connections are shared; credentials and cookies are not."""
    seen = []
    numbers = itertools.count(1)

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def setup(self):
            super().setup()
            self.number = next(numbers)

        def do_GET(self):
            seen.append((self.number, self.headers["apikey"], self.headers["authorization"], self.headers["cookie"]))
            body = b"[]"
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Set-Cookie", "tracking=shared; Path=/")
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *_args):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        gateway = SupabaseGateway(f"http://127.0.0.1:{server.server_port}", "public-key", "service-key")
        for database in (gateway.anonymous(), gateway.caller("token-1"), gateway.service(), gateway.caller("token-2")):
            database.table("markets").select("id").execute()
    finally:
        server.shutdown()
        server.server_close()

    assert seen == [
        (1, "public-key", "Bearer public-key", None),
        (1, "public-key", "Bearer token-1", None),
        (1, "service-key", "Bearer service-key", None),
        (1, "public-key", "Bearer token-2", None),
    ]

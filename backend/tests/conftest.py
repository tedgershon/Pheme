"""Shared API fixtures. These stubs exercise HTTP/auth wiring, not SQL or RLS.

Database invariants are exercised by scripts/db/test_migrations.py against a
disposable Supabase instance. Never use these fixtures as evidence of SQL safety.
"""

import asyncio
import json
import sys
from collections import Counter, defaultdict
from pathlib import Path
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest
from _totals import (
    admin_platform_stats,
    caller_vote_tallies,
    market_participants,
    market_tallies,
    ranking_fields,
)
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import observability
from dependencies import get_supabase_gateway
from services.contact_delivery import get_contact_limiter, get_contact_mailer

# Shared with the browser fixtures in frontend/e2e/ so both suites use the same
# stable identities.
ROLE_IDS = json.loads(
    (Path(__file__).with_name("fixture_identities.json")).read_text(encoding="utf-8")
)


TABLE_DEFAULTS = {"markets": {"yes_pool_total": 0, "no_pool_total": 0}}


# PostgREST's row limit (max_rows in supabase/config.toml), for tables and functions.
MAX_ROWS = 1000

# The totals are computed from the stored rows. Every GET /api/auth/me makes the
# last two calls, so each has a plain default answer.
RPC_DEFAULTS = {
    "trending_market_ids": lambda _database, _params: [],
    "market_participants": lambda database, params: market_participants(database.rows, params["p_market_id"]),
    "market_tallies": lambda database, params: market_tallies(database.rows, params["p_market_ids"]),
    "caller_vote_tallies": lambda database, params: caller_vote_tallies(
        database.rows, params["p_market_id"], params["auth.uid()"]),
    "admin_platform_stats": lambda database, _params: admin_platform_stats(database.rows),
    "check_claim_eligibility": lambda _database, _params: {
        "claimed_today": False, "eligible": True, "claim_amount": 1000, "above_cap": False,
    },
    "record_login_check_in": lambda _database, _params: {
        "current_streak": 1, "longest_streak": 1, "last_active_date": "2026-01-01",
    },
}


class TestQuery:
    """In-memory table query for HTTP fixtures.

    Supports the filter/ordering/write calls the routers use, applied to plain
    rows. It deliberately has no SQL semantics: no constraints, joins, defaults
    beyond ``id``/``created_at``, triggers or RLS. Joined filters such as
    ``markets.status`` are ignored. Like PostgREST, a read returns at most
    ``MAX_ROWS`` rows; the database counts what each read returns.
    """

    def __init__(self, database, name):
        self.database = database
        self.name = name
        self.predicates = []
        self.operation = "select"
        self.payload = None
        self.one = False
        self.window = None
        self.negate = False
        self.want_count = False
        self.ordering = []

    @property
    def not_(self):
        self.negate = True
        return self

    def _where(self, test):
        if self.negate:
            self.negate, inner = False, test
            test = lambda row: not inner(row)
        self.predicates.append(test)
        return self

    def select(self, *_args, count=None, **_kwargs):
        self.want_count = count is not None
        return self

    def eq(self, key, value):
        if "." in key:
            return self
        return self._where(lambda row: row.get(key) == value)

    def neq(self, key, value):
        return self._where(lambda row: row.get(key) != value)

    def in_(self, key, values):
        if "." in key:
            return self
        values = list(values)
        return self._where(lambda row: row.get(key) in values)

    def gt(self, key, value):
        return self._where(lambda row: row.get(key) is not None and row[key] > value)

    def gte(self, key, value):
        return self._where(lambda row: row.get(key) is not None and row[key] >= value)

    def lt(self, key, value):
        return self._where(lambda row: row.get(key) is not None and row[key] < value)

    def lte(self, key, value):
        return self._where(lambda row: row.get(key) is not None and row[key] <= value)

    def is_(self, key, value):
        return self._where(lambda row: (row.get(key) is None) == (value == "null"))

    def contains(self, key, values):
        return self._where(lambda row: set(values) <= set(row.get(key) or ()))

    def ilike(self, key, pattern):
        needle = pattern.strip("%").lower()
        return self._where(lambda row: needle in str(row.get(key, "")).lower())

    def order(self, key, *, desc=False, **_kwargs):
        if "." not in key:
            self.ordering.append((key, desc))
        return self

    def range(self, start, end):
        self.window = (start, end + 1)
        return self

    def limit(self, count):
        self.window = (0, count)
        return self

    def single(self):
        self.one = True
        return self

    maybe_single = single

    def insert(self, payload):
        self.operation, self.payload = "insert", payload
        return self

    def update(self, payload):
        self.operation, self.payload = "update", dict(payload)
        return self

    def upsert(self, payload, **_kwargs):
        self.operation, self.payload = "upsert", dict(payload)
        return self

    def delete(self):
        self.operation = "delete"
        return self

    def _store(self, payload):
        row = {
            "id": str(uuid4()),
            "created_at": "2026-01-01T00:00:00+00:00",
            **TABLE_DEFAULTS.get(self.name, {}),
            **payload,
        }
        if self.name == "markets" and "categories" in row:
            # Stands in for the column generated from the first category.
            row["category"] = row["categories"][0]
        if self.name == "markets":
            # Stands in for the insert trigger that assigns a unique slug.
            row.setdefault("slug", f"fixture-market-{row['id']}")
        self.database.rows[self.name].append(row)
        return row

    def execute(self):
        _refuse_on_event_loop(f"table({self.name!r}).execute()")
        rows = self.database.rows[self.name]
        # Ranking fields can be filtered and sorted by, but are not returned.
        computed = {
            id(row): row | ranking_fields(self.database.rows, row) for row in rows
        } if self.name == "markets" and self.operation == "select" else {}
        matching = [row for row in rows if all(test(computed.get(id(row), row)) for test in self.predicates)]
        if self.operation == "insert":
            batch = self.payload if isinstance(self.payload, list) else [self.payload]
            return SimpleNamespace(data=[self._store(dict(item)) for item in batch], count=None)
        if self.operation == "upsert":
            existing = next((row for row in rows if row.get("id") == self.payload.get("id")), None)
            if existing is None:
                return SimpleNamespace(data=[self._store(self.payload)], count=None)
            existing.update(self.payload)
            return SimpleNamespace(data=[existing], count=None)
        if self.operation == "update":
            for row in matching:
                row.update(self.payload)
            return SimpleNamespace(data=matching, count=None)
        if self.operation == "delete":
            for row in matching:
                rows.remove(row)
            return SimpleNamespace(data=matching, count=None)
        total = len(matching)
        # Later keys break ties, so sort by them first; Python's sort is stable.
        for key, desc in reversed(self.ordering):
            value = lambda row, key=key: computed.get(id(row), row).get(key)
            present = [row for row in matching if value(row) is not None]
            absent = [row for row in matching if value(row) is None]
            present.sort(key=value, reverse=desc)
            # PostgreSQL puts nulls last ascending and first descending.
            matching = absent + present if desc else present + absent
        if self.window:
            matching = matching[self.window[0]:self.window[1]]
        found = [dict(row) for row in matching[:MAX_ROWS]]
        self.database.returned[self.name] += len(found)
        data = (found[0] if found else None) if self.one else found
        return SimpleNamespace(data=data, count=total if self.want_count else None)


class TestRpc:
    """A stored-function call. Filters apply to the rows a set-returning function gives."""

    def __init__(self, call):
        self.call = call
        self.after, self.ordering, self.window = None, None, MAX_ROWS

    def order(self, key):
        self.ordering = key
        return self

    def gt(self, key, value):
        self.after = (key, value)
        return self

    def limit(self, count):
        self.window = min(count, MAX_ROWS)
        return self

    def execute(self):
        data = self.call()
        # A set of rows is limited; one returned value, such as an array of IDs, is not.
        if isinstance(data, list) and data and isinstance(data[0], dict):
            if self.after:
                data = [row for row in data if row[self.after[0]] > self.after[1]]
            if self.ordering:
                data = sorted(data, key=lambda row: row[self.ordering])
            data = data[:self.window]
        return SimpleNamespace(data=data)


class TestDatabase:
    def __init__(self, profiles):
        self.returned = Counter()
        self.rows = defaultdict(list, {"profiles": list(profiles.values()), "markets": [], "bets": []})
        self.auth = SimpleNamespace(get_user=self.get_user)
        # name -> callable(database, params); installed per test by suites that
        # emulate stored-function preconditions (see _matrix_rpc.py).
        self.rpc_handlers = {}

    def get_user(self, token):
        role = token.removeprefix("fixture-")
        return SimpleNamespace(user=SimpleNamespace(id=ROLE_IDS[role])) if role in ROLE_IDS else SimpleNamespace(user=None)

    def table(self, name):
        return TestQuery(self, name)

    def rpc(self, name, params):
        def call():
            _refuse_on_event_loop(f"rpc({name!r}).execute()")
            handler = self.rpc_handlers.get(name) or RPC_DEFAULTS.get(name)
            if handler is None:
                raise AssertionError(f"Unexpected RPC in HTTP fixture: {name}")
            return handler(self, params)

        return TestRpc(call)


def _refuse_on_event_loop(call):
    """Fail a Supabase call made on the event loop, where it would stall every other request."""
    try:
        asyncio.get_running_loop()
    except RuntimeError:
        return
    raise AssertionError(f"{call} blocks the event loop; see 'Blocking calls' in backend/README.md")


class FakeGateway:
    """Stands in for ``database.SupabaseGateway`` with in-memory databases.

    Every identity reaches the same fake, which has no RLS; the service role can
    be given its own. Auth answers come from the fake's ``auth.get_user``.
    ``operations`` records each table or function a handle opens as
    ``(identity, token, name)``: "anonymous", "caller" or "service", and the
    caller's bearer token (None otherwise). The gateway checks the thread for
    Auth calls, and TestDatabase checks it when a query or RPC executes.
    """

    def __init__(self, database, service=None):
        self.database = database
        self.service_database = database if service is None else service
        self.operations = []

    def anonymous(self):
        return FakeDatabase(self, self.database, "anonymous")

    def caller(self, access_token):
        return FakeDatabase(self, self.database, "caller", access_token)

    def service(self):
        return FakeDatabase(self, self.service_database, "service")

    def get_user(self, access_token):
        _refuse_on_event_loop("gateway.get_user()")
        return self.database.auth.get_user(access_token)


class FakeDatabase:
    """One request's handle on a fake database, as one identity."""

    def __init__(self, gateway, database, identity, token=None):
        self._gateway, self._database = gateway, database
        self.identity, self.token = identity, token

    def table(self, name):
        self._gateway.operations.append((self.identity, self.token, name))
        return self._database.table(name)

    def rpc(self, fn, params=None):
        self._gateway.operations.append((self.identity, self.token, fn))
        params = {} if params is None else params
        if fn == "caller_vote_tallies":
            # SQL reads the voter from the token this handle sends; a guest has none.
            user = self._gateway.get_user(self.token).user if self.token else None
            params = {**params, "auth.uid()": user and user.id}
        return self._database.rpc(fn, params)


@pytest.fixture(scope="session")
def test_profiles():
    """Deterministic profile IDs and roles used by the HTTP fixture."""
    return {
        role: {
            "id": user_id,
            "email": f"test-{role.replace('_', '-')}@andrew.cmu.edu",
            "andrew_id": f"test-{role.replace('_', '-')}",
            "username": f"test{role.replace('_', '')}",
            "display_name": f"Test {role}",
            "username_confirmed_at": "2026-01-01T00:00:00+00:00",
            "avatar_url": None,
            "avatar_revision": 0,
            "tartan_coin_balance": 1000,
            "created_at": "2026-01-01T00:00:00+00:00",
            "role": role,
        }
        for role, user_id in ROLE_IDS.items()
    }


@pytest.fixture(scope="session")
def fixture_database(test_profiles):
    return TestDatabase(test_profiles)


class RecordingMailer:
    """Stands in for SMTP delivery: keeps each submission instead of sending it."""

    def __init__(self):
        self.sent = []

    def send(self, submission):
        self.sent.append(submission)


class UnlimitedContactLimiter:
    def allow(self, _client):
        return True


@pytest.fixture(scope="session")
def contact_outbox():
    return RecordingMailer()


@pytest.fixture(scope="session")
def app_client(fixture_database, contact_outbox):
    import main

    previous = main.app.dependency_overrides.copy()
    gateway = FakeGateway(fixture_database)
    main.app.dependency_overrides[get_supabase_gateway] = lambda: gateway
    # The contact form never sends email from the API tests (test_contact.py
    # covers SMTP delivery and the limiter directly).
    main.app.dependency_overrides[get_contact_mailer] = lambda: contact_outbox
    main.app.dependency_overrides[get_contact_limiter] = UnlimitedContactLimiter
    try:
        with TestClient(main.app) as client:
            yield client
    finally:
        main.app.dependency_overrides.clear()
        main.app.dependency_overrides.update(previous)


class RoleClient:
    def __init__(self, client, role):
        self.client = client
        self.headers = {} if role == "anon" else {"Authorization": f"Bearer fixture-{role}"}

    def request(self, method, url, **kwargs):
        headers = {**self.headers, **kwargs.pop("headers", {})}
        return self.client.request(method, url, headers=headers, **kwargs)

    def get(self, url, **kwargs):
        return self.request("GET", url, **kwargs)

    def post(self, url, **kwargs):
        return self.request("POST", url, **kwargs)

    def patch(self, url, **kwargs):
        return self.request("PATCH", url, **kwargs)

    def put(self, url, **kwargs):
        return self.request("PUT", url, **kwargs)

    def delete(self, url, **kwargs):
        return self.request("DELETE", url, **kwargs)


@pytest.fixture
def as_role(app_client):
    def select(role):
        if role not in {"anon", *ROLE_IDS}:
            raise ValueError(f"Unknown fixture role: {role}")
        return RoleClient(app_client, role)

    return select


@pytest.fixture
def seed_market(fixture_database):
    created = []

    def seed(status="open", creator_role="user", **fields):
        if creator_role not in ROLE_IDS:
            raise ValueError(f"Unknown creator role: {creator_role}")
        row = {
            "title": "Fixture market",
            "description": "API fixture",
            "creator_id": ROLE_IDS[creator_role],
            "close_at": "2099-01-01T00:00:00+00:00",
            "status": status,
            "resolution_criteria": "Published result",
            "categories": ["All"],
            "yes_pool_total": 0,
            "no_pool_total": 0,
            "market_type": "binary",
            "created_at": "2026-01-01T00:00:00+00:00",
            **fields,
        }
        result = fixture_database.table("markets").insert(row).execute().data[0]
        created.append(result)
        return result

    yield seed
    for row in created:
        fixture_database.rows["markets"].remove(row)


@pytest.fixture
def seed_bet(fixture_database):
    created = []

    def seed(market, role, side, amount=10):
        UUID(market["id"])
        if role not in ROLE_IDS:
            raise ValueError(f"Unknown bettor role: {role}")
        if side not in ("YES", "NO") or amount <= 0:
            raise ValueError("Fixture bet needs YES/NO and a positive amount")
        row = fixture_database.table("bets").insert({
            "market_id": market["id"], "user_id": ROLE_IDS[role],
            "side": side, "amount": amount,
        }).execute().data[0]
        created.append(row)
        return row

    yield seed
    for row in created:
        fixture_database.rows["bets"].remove(row)


@pytest.fixture
def sentry_events():
    """Exercise the real SDK without sending events to an external service.

    Uses the production options (integrations, scrubber, hooks) so duplicate
    captures and scrubbing behave as deployed; only the transport differs.
    """
    events = []

    class MemoryTransport(observability.sentry_sdk.transport.Transport):
        def capture_envelope(self, envelope):
            event = envelope.get_event()
            if event is not None:
                events.append(event)

    client = observability.sentry_sdk.Client(
        dsn="https://public@example.invalid/1",
        transport=MemoryTransport,
        default_integrations=False,
        auto_enabling_integrations=False,
        **observability.sentry_options(environment="test", release="test", traces_sample_rate=0.0),
    )
    with observability.sentry_sdk.isolation_scope() as scope:
        scope.set_client(client)
        try:
            yield events
        finally:
            observability.clear_user_context()
            client.close()

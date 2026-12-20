"""Database access with one explicit identity per handle.

Every PostgREST request the API makes runs as one of three identities:

- anonymous: the public API key, so row-level security applies to ``anon``;
- caller: the signed-in caller's access token, so policies see ``auth.uid()``;
- service: the service-role key, which bypasses row-level security. Use it for
  trusted server writes and for reads the code itself limits to what the
  caller may see.

A request gets a handle for each identity it uses (see ``dependencies.py``).
A handle's credentials are fixed when it is made. Nothing sets, swaps or
restores them, so overlapping requests and failures cannot carry one request's
identity into another's operations. Handles share the gateway's connection
pools, which hold no credentials and keep no cookies: connections are reused,
and each request sends only its own credentials.

Every call here blocks its thread until Supabase answers, so make it from a
worker thread and never from the event loop, where it would stall every other
request. FastAPI runs a plain ``def`` handler or dependency on one; see
"Blocking calls" in ``README.md``.
"""

from __future__ import annotations

from enum import Enum
from http.cookiejar import CookieJar, DefaultCookiePolicy

import httpx
from fastapi import status
from postgrest import (
    SyncPostgrestClient,
    SyncRequestBuilder,
    SyncRPCFilterRequestBuilder,
)
from postgrest.constants import DEFAULT_POSTGREST_CLIENT_TIMEOUT
from supabase_auth import SyncGoTrueClient
from supabase_auth.types import UserResponse

from observability import AppError, ErrorCode

# The timeouts the Supabase SDK used: PostgREST's default, and httpx's for Auth.
REST_TIMEOUT = httpx.Timeout(DEFAULT_POSTGREST_CLIENT_TIMEOUT)
AUTH_TIMEOUT = httpx.Timeout(5.0)


class Identity(str, Enum):
    """Who a database request runs as."""

    ANONYMOUS = "anonymous"
    CALLER = "caller"
    SERVICE = "service"


class Database:
    """PostgREST tables and functions for one request, as one identity.

    The handle offers no way to change its credentials, and its repr names
    only the identity.
    """

    __slots__ = ("_rest", "identity")

    def __init__(self, identity: Identity, rest: SyncPostgrestClient) -> None:
        self.identity = identity
        self._rest = rest

    def table(self, name: str) -> SyncRequestBuilder:
        return self._rest.from_(name)

    def rpc(self, fn: str, params: dict | None = None) -> SyncRPCFilterRequestBuilder:
        return self._rest.rpc(fn, {} if params is None else params)

    def __repr__(self) -> str:
        return f"<Database as {self.identity.value}>"


def unavailable() -> AppError:
    """The answer when Supabase is not configured; it names no setting."""
    return AppError(
        status.HTTP_503_SERVICE_UNAVAILABLE,
        ErrorCode.INTERNAL_ERROR,
        "Service temporarily unavailable.",
    )


class _NoCookies(DefaultCookiePolicy):
    def set_ok(self, cookie, request) -> bool:
        return False


def _pool(timeout: httpx.Timeout, transport: httpx.BaseTransport | None) -> httpx.Client:
    """Connections any request may use: no default credentials and no cookie store,
    so nothing one response sets reaches another request.

    HTTP/1.1 only, so a connection carries one request at a time. Worker threads
    share the pool, and httpcore's HTTP/2 connection does not lock its stream IDs
    or header compression: overlapping requests can corrupt it.
    """
    return httpx.Client(
        timeout=timeout,
        http2=False,
        follow_redirects=True,
        cookies=CookieJar(policy=_NoCookies()),
        transport=transport,
    )


def _credentials(api_key: str, bearer: str) -> dict[str, str]:
    return {"apikey": api_key, "Authorization": f"Bearer {bearer}"}


class SupabaseGateway:
    """The API's connection to Supabase, shared by every request in the process.

    It holds the URL, the two keys and a connection pool each for PostgREST
    and Auth, and makes a new ``Database`` whenever a request asks for one.
    ``transport`` replaces the network, for tests.
    """

    def __init__(
        self,
        url: str,
        public_key: str,
        service_key: str,
        *,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        base = url.rstrip("/")
        self._rest_url = f"{base}/rest/v1"
        self._public_key = public_key
        self._service_key = service_key
        self._rest_pool = _pool(REST_TIMEOUT, transport)
        self._auth = SyncGoTrueClient(
            url=f"{base}/auth/v1",
            headers=_credentials(public_key, public_key),
            auto_refresh_token=False,
            persist_session=False,
            http_client=_pool(AUTH_TIMEOUT, transport),
        )

    def anonymous(self) -> Database:
        """The public role: row-level security applies to ``anon``."""
        return self._database(Identity.ANONYMOUS, self._public_key, self._public_key)

    def caller(self, access_token: str) -> Database:
        """The signed-in caller. Pass only a token Supabase Auth accepted for this request."""
        return self._database(Identity.CALLER, self._public_key, access_token)

    def service(self) -> Database:
        """The service role, which bypasses row-level security."""
        if not self._service_key:
            raise unavailable()
        return self._database(Identity.SERVICE, self._service_key, self._service_key)

    def get_user(self, access_token: str) -> UserResponse:
        """The Auth user an access token belongs to; Auth also rejects ended sessions."""
        return self._auth.get_user(access_token)

    def _database(self, identity: Identity, api_key: str, bearer: str) -> Database:
        rest = SyncPostgrestClient(
            self._rest_url, headers=_credentials(api_key, bearer), http_client=self._rest_pool,
        )
        return Database(identity, rest)

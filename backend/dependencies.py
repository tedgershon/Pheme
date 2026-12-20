"""Who is calling, and the database handles a route uses.

A route names each database identity it uses in its signature (the three are
described in ``database.py``):

- ``AnonymousDatabase``: the public role, whoever is calling.
- ``CallerDatabase``: the signed-in caller, or the public role for a guest.
- ``ServiceDatabase``: the service role, which bypasses row-level security.

FastAPI makes each handle for one request; no other request shares it.

A dependency that waits for Supabase is a plain ``def``, which FastAPI runs on a
worker thread. The ``async def`` dependencies keep blocking work off the loop.
"""

from dataclasses import dataclass
from threading import Lock
from typing import Annotated

from fastapi import Depends, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from httpx import RequestError
from postgrest.exceptions import APIError
from starlette.concurrency import run_in_threadpool
from supabase_auth.errors import AuthApiError, AuthError

from config import get_settings
from database import Database, SupabaseGateway, unavailable
from observability import AppError, ErrorCode, set_user_context

_security = HTTPBearer(auto_error=False)

_gateway: SupabaseGateway | None = None
_gateway_lock = Lock()


def _initialize_gateway() -> SupabaseGateway:
    """Serialize concurrent first requests while HTTPX loads TLS certificates."""
    global _gateway
    with _gateway_lock:
        if _gateway is not None:
            return _gateway
        s = get_settings()
        if not s.supabase_url or not s.supabase_key:
            raise unavailable()
        _gateway = SupabaseGateway(s.supabase_url, s.supabase_key, s.supabase_service_role_key)
        return _gateway


async def get_supabase_gateway() -> SupabaseGateway:
    """Only first use needs a worker for the lock and client construction."""
    if _gateway is None:
        return await run_in_threadpool(_initialize_gateway)
    return _gateway


Gateway = Annotated[SupabaseGateway, Depends(get_supabase_gateway)]


async def anonymous_database(gateway: Gateway) -> Database:
    return gateway.anonymous()


async def service_database(gateway: Gateway) -> Database:
    return gateway.service()


AnonymousDatabase = Annotated[Database, Depends(anonymous_database)]
ServiceDatabase = Annotated[Database, Depends(service_database)]


@dataclass(frozen=True, repr=False)
class Caller:
    """A signed-in caller, with the access token Supabase Auth accepted for this request."""

    profile: dict
    access_token: str


# An unavailable gateway can also respond with a 4xx (for example, a missing
# Auth endpoint). Only credential rejections should trigger session recovery.
_REJECTED_CREDENTIALS = {"bad_jwt", "session_expired", "session_not_found", "user_banned", "user_not_found"}


def _resolve_user(token: str, gateway: SupabaseGateway, service: Database) -> dict:
    """Validate a Supabase JWT and return the matching profile row.

    API roles cannot read ``andrew_id``, so the owner's own row is read with the
    service credential once Auth has confirmed who the caller is.
    """
    try:
        user = gateway.get_user(token).user
    except AuthApiError as exc:
        if exc.status == 401 or exc.code in _REJECTED_CREDENTIALS:
            raise AppError(
                status.HTTP_401_UNAUTHORIZED,
                ErrorCode.UNAUTHORIZED,
                "Invalid or expired token.",
            ) from exc
        raise AppError(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            ErrorCode.INTERNAL_ERROR,
            "Service temporarily unavailable.",
            original=exc,
        ) from exc
    except (AuthError, RequestError) as exc:
        raise AppError(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            ErrorCode.INTERNAL_ERROR,
            "Service temporarily unavailable.",
            original=exc,
        ) from exc
    if user is None:
        raise AppError(
            status.HTTP_401_UNAUTHORIZED,
            ErrorCode.UNAUTHORIZED,
            "Invalid or expired token.",
        )

    try:
        profile_response = (
            service.table("profiles").select("*").eq("id", user.id).single().execute()
        )
    except APIError as exc:
        # The primary-key lookup can return at most one row. PostgREST's
        # singular-response error therefore means this profile is missing.
        if exc.code == "PGRST116":
            raise AppError(
                400, ErrorCode.AUTH_PROFILE_INCOMPLETE,
                "User profile not found. Please complete onboarding.",
            ) from exc
        raise

    if profile_response.data is None:
        raise AppError(
            status.HTTP_400_BAD_REQUEST,
            ErrorCode.AUTH_PROFILE_INCOMPLETE,
            "User profile not found. Please complete onboarding.",
        )

    return profile_response.data


def authenticate(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_security)],
    gateway: Gateway,
    service: ServiceDatabase,
) -> Caller | None:
    """Check the bearer token with Supabase; use ``get_caller``, which also records the user."""
    if credentials is None:
        return None
    return Caller(_resolve_user(credentials.credentials, gateway, service), credentials.credentials)


async def get_caller(caller: Annotated[Caller | None, Depends(authenticate)]) -> Caller | None:
    """The request's signed-in caller, checked once; None without a bearer token.

    The user is recorded here, not in ``authenticate``: a worker thread runs in a
    copy of the request's context, so what it sets never reaches the handler.
    """
    if caller is not None:
        set_user_context(caller.profile["id"])
    return caller


async def caller_database(
    caller: Annotated[Caller | None, Depends(get_caller)],
    gateway: Gateway,
) -> Database:
    return gateway.caller(caller.access_token) if caller else gateway.anonymous()


CallerDatabase = Annotated[Database, Depends(caller_database)]


async def get_current_user(
    caller: Annotated[Caller | None, Depends(get_caller)],
) -> dict:
    """Required auth -- returns the authenticated user's profile or 401."""
    if caller is None:
        raise AppError(
            status.HTTP_401_UNAUTHORIZED,
            ErrorCode.UNAUTHORIZED,
            "Not authenticated.",
        )
    return caller.profile


async def require_admin(
    current_user: Annotated[dict, Depends(get_current_user)],
) -> dict:
    """Require the user to be an admin or super_admin."""
    if current_user.get("role") not in ("admin", "super_admin"):
        raise AppError(
            status.HTTP_403_FORBIDDEN,
            ErrorCode.ADMIN_REQUIRED,
            "Admin access required.",
        )
    return current_user


async def require_super_admin(
    current_user: Annotated[dict, Depends(get_current_user)],
) -> dict:
    """Require the user to be a super_admin."""
    if current_user.get("role") != "super_admin":
        raise AppError(
            status.HTTP_403_FORBIDDEN,
            ErrorCode.SUPER_ADMIN_REQUIRED,
            "Super admin access required.",
        )
    return current_user


async def get_current_user_optional(
    request: Request,
    caller: Annotated[Caller | None, Depends(get_caller)],
) -> dict | None:
    """Allow guests without a bearer. A rejected bearer triggers session recovery."""
    if caller is None:
        if "authorization" in request.headers:
            raise AppError(401, ErrorCode.UNAUTHORIZED, "Invalid or expired token.")
        return None
    return caller.profile

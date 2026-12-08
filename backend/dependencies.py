from contextlib import contextmanager
from typing import Annotated

from fastapi import Depends, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from httpx import RequestError
from postgrest.exceptions import APIError
from supabase import Client, create_client
from supabase_auth.errors import AuthApiError, AuthError

from config import get_settings
from observability import AppError, ErrorCode, set_user_context

_security = HTTPBearer(auto_error=False)

_supabase_client: Client | None = None
_supabase_service_client: Client | None = None


def get_supabase_client() -> Client:
    """Return a Supabase client.  Always initialised when URL + key are set."""
    global _supabase_client
    if _supabase_client is None:
        s = get_settings()
        if not s.supabase_url or not s.supabase_key:
            raise AppError(
                status.HTTP_503_SERVICE_UNAVAILABLE,
                ErrorCode.INTERNAL_ERROR,
                "Service temporarily unavailable.",
            )
        _supabase_client = create_client(s.supabase_url, s.supabase_key)
    return _supabase_client


def get_supabase_service_client() -> Client:
    """Supabase client with service role — bypasses RLS. Use for trusted server writes."""
    global _supabase_service_client
    s = get_settings()
    if not s.supabase_url or not s.supabase_service_role_key:
        raise AppError(503, ErrorCode.INTERNAL_ERROR, "Service temporarily unavailable.")
    if _supabase_service_client is None:
        _supabase_service_client = create_client(
            s.supabase_url,
            s.supabase_service_role_key,
        )
    return _supabase_service_client


# An unavailable gateway can also respond with a 4xx (for example, a missing
# Auth endpoint). Only credential rejections should trigger session recovery.
_REJECTED_CREDENTIALS = {"bad_jwt", "session_expired", "session_not_found", "user_banned", "user_not_found"}


def _resolve_user(token: str, supabase: Client, service: Client) -> dict:
    """Validate a Supabase JWT and return the matching profile row.

    API roles cannot read ``andrew_id``, so the owner's own row is read with the
    service credential once Auth has confirmed who the caller is.
    """
    try:
        user = supabase.auth.get_user(token).user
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


async def get_current_user(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_security)],
    supabase: Annotated[Client, Depends(get_supabase_client)],
    service: Annotated[Client, Depends(get_supabase_service_client)],
) -> dict:
    """Required auth -- returns the authenticated user's profile or 401."""
    if credentials is None:
        raise AppError(
            status.HTTP_401_UNAUTHORIZED,
            ErrorCode.UNAUTHORIZED,
            "Not authenticated.",
        )
    profile = _resolve_user(credentials.credentials, supabase, service)
    set_user_context(profile["id"])
    return profile


async def get_user_token(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_security)],
) -> str | None:
    """Return the raw JWT from the Authorization header, or None."""
    if credentials is None:
        return None
    return credentials.credentials


@contextmanager
def user_auth(supabase: Client, token: str | None):
    """Temporarily set the user's JWT on the PostgREST client so RLS
    policies that reference ``auth.uid()`` resolve to the real user."""
    if token:
        supabase.postgrest.auth(token)
    try:
        yield supabase
    finally:
        if token:
            supabase.postgrest.auth(get_settings().supabase_key)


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
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_security)],
    supabase: Annotated[Client, Depends(get_supabase_client)],
    service: Annotated[Client, Depends(get_supabase_service_client)],
) -> dict | None:
    """Allow guests without a bearer. A rejected bearer triggers session recovery."""
    if credentials is None:
        if "authorization" in request.headers:
            raise AppError(401, ErrorCode.UNAUTHORIZED, "Invalid or expired token.")
        return None
    profile = _resolve_user(credentials.credentials, supabase, service)
    set_user_context(profile["id"])
    return profile

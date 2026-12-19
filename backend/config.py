import re
from functools import lru_cache
from typing import Literal

from pydantic import field_validator, model_validator
from pydantic_settings import BaseSettings

# Settings that no longer exist. An older .env may still set one; it is ignored,
# while any other unknown setting is still refused.
RETIRED_SETTINGS = {"supabase_jwt_secret"}


class Settings(BaseSettings):
    supabase_url: str = ""
    supabase_key: str = ""
    # Service role key (backend only). Bypasses RLS for server-side inserts like notifications.
    supabase_service_role_key: str = ""

    cors_origins: list[str] = ["http://localhost:3000"]
    # Optional full-match pattern for origins that change per deployment, such as
    # Vercel previews. Anchor it to your own project and team: credentials are allowed.
    cors_origin_regex: str | None = None

    sentry_dsn: str = ""
    sentry_environment: str = "development"
    sentry_release: str | None = None
    sentry_traces_sample_rate: float = 0.1

    # Contact form delivery (#167). Private server configuration only: never
    # put these in a NEXT_PUBLIC_ variable, the repository or a response.
    # The recipient is the monitored inbox; the sender is an address the SMTP
    # provider lets these credentials send from.
    contact_recipient: str = ""
    contact_sender: str = ""
    contact_smtp_host: str = ""
    contact_smtp_port: int = 587
    contact_smtp_username: str = ""
    contact_smtp_password: str = ""
    # "none" (no TLS) is accepted only for a loopback host, such as the local
    # Supabase stack's test mailbox.
    contact_smtp_security: Literal["starttls", "ssl", "none"] = "starttls"
    # Accepted submissions per hour on one server instance: from one client,
    # and in total.
    contact_client_limit_per_hour: int = 5
    contact_overall_limit_per_hour: int = 30

    model_config = {"env_file": ".env", "env_file_encoding": "utf-8"}

    @model_validator(mode="before")
    @classmethod
    def ignore_retired_settings(cls, values):
        if isinstance(values, dict):
            return {key: value for key, value in values.items() if key.lower() not in RETIRED_SETTINGS}
        return values

    @field_validator("cors_origin_regex")
    @classmethod
    def validate_cors_origin_regex(cls, v: str | None) -> str | None:
        if v is None or not v.strip():
            return None
        v = v.strip()
        try:
            re.compile(v)
        except re.error as exc:
            raise ValueError(f"CORS_ORIGIN_REGEX is not a valid regular expression: {exc}") from exc
        return v


def cors_options(settings: Settings) -> dict:
    """CORSMiddleware arguments; the regex is matched against the whole origin."""
    return {
        "allow_origins": settings.cors_origins,
        "allow_origin_regex": settings.cors_origin_regex,
        "allow_credentials": True,
        "allow_methods": ["*"],
        "allow_headers": ["*"],
        # Lets the browser read the correlation ID and attach it to reports.
        "expose_headers": ["x-request-id"],
    }


@lru_cache
def get_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]

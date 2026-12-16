"""Show which database and mail delivery the application environment files select.

Read-only. It reports the target and the contact-form mode, and whether the
pair of files agrees. It never prints a key, password, address or SMTP host.
"""

import os
import re
import sys
from pathlib import Path
from urllib.parse import urlparse

sys.path.insert(0, str(Path(__file__).resolve().parent))

from app_env import (  # noqa: E402
    BACKEND_ENV,
    DATABASE_SETTINGS,
    FRONTEND_ENV,
    LOOPBACK_HOSTS,
    MAIL_LABELS,
    ROOT,
    load_values,
    mail_mode,
)


def describe_target(url: str) -> str:
    if not url:
        return "not configured"
    parsed = urlparse(url)
    host = (parsed.hostname or "").lower()
    if host in LOOPBACK_HOSTS:
        try:
            port = parsed.port
        except ValueError:
            port = None
        return f"local Docker stack (port {port})" if port else "local Docker stack"
    match = re.fullmatch(r"([a-z0-9]{20})\.supabase\.co", host)
    if match:
        return f"hosted project {match.group(1)}"
    return "an unrecognized URL"


def describe_mail(values: dict[str, str]) -> str:
    mode = mail_mode(values)
    text = MAIL_LABELS[mode]
    if mode in ("custom", "incomplete"):
        secret = "set" if values.get("contact_smtp_password") else "not set"
        text += (
            f"; port {values.get('contact_smtp_port', '587')}, "
            f"{values.get('contact_smtp_security', 'starttls')}, password {secret}"
        )
    return text


def overrides() -> list[str]:
    """Names of variables in this shell that would override the backend file."""
    return sorted(
        name
        for name in os.environ
        if (name.lower().startswith("contact_") or name.lower() in DATABASE_SETTINGS)
        and os.environ[name] != ""
    )


def report(root: Path = ROOT) -> tuple[list[str], bool]:
    backend = load_values(root / BACKEND_ENV)
    frontend = load_values(root / FRONTEND_ENV)
    lines = []
    ok = True

    api = backend.get("supabase_url", "")
    web = frontend.get("next_public_supabase_url", "")
    lines.append("Database target")
    lines.append(f"  backend ({BACKEND_ENV}): {describe_target(api)}")
    lines.append(f"  frontend ({FRONTEND_ENV}): {describe_target(web)}")
    if not api and not web:
        ok = False
    elif api != web or backend.get("supabase_key", "") != frontend.get(
        "next_public_supabase_anon_key", ""
    ):
        lines.append("  MISMATCH: the two files point at different projects or keys.")
        ok = False
    if "supabase_service_role_key" in frontend:
        lines.append("  WARNING: the frontend file contains a service-role key setting.")
        ok = False

    lines.append("Mail delivery (backend)")
    lines.append(f"  {describe_mail(backend)}")

    names = overrides()
    if names:
        lines.append(
            "This shell sets "
            + ", ".join(names)
            + ", which override backend/.env for a server started from it."
        )
    return lines, ok


def main(root: Path = ROOT) -> int:
    lines, ok = report(root)
    print("\n".join(lines))
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())

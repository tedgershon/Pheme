"""Copy running local Supabase credentials into ignored app environment files."""

import argparse
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from app_env import (  # noqa: E402
    CONTACT_TEST_INBOX,  # noqa: F401  (re-exported for callers of this module)
    ROOT,
    SwitchError,
    add_mail_argument,
    run_cli,
    switch,
)

LOCAL_API_URL = "http://127.0.0.1:45321"


def configure(root=ROOT, mail="auto", replace=os.replace):
    status = run_cli(root, ["status", "-o", "json"])
    if not isinstance(status, dict) or status.get("API_URL") != LOCAL_API_URL:
        raise SwitchError(
            "Expected the local Pheme API on port 45321; refusing to write credentials."
        )
    for key in ("ANON_KEY", "SERVICE_ROLE_KEY", "JWT_SECRET"):
        if not status.get(key):
            raise SwitchError(f"Local status is missing {key}; no files changed.")
    switch(
        root,
        local=True,
        backend_updates={
            "supabase_url": status["API_URL"],
            "supabase_key": status["ANON_KEY"],
            "supabase_service_role_key": status["SERVICE_ROLE_KEY"],
            "supabase_jwt_secret": status["JWT_SECRET"],
        },
        frontend_updates={
            "NEXT_PUBLIC_SUPABASE_URL": status["API_URL"],
            "NEXT_PUBLIC_SUPABASE_ANON_KEY": status["ANON_KEY"],
            "NEXT_PUBLIC_API_URL": "http://localhost:8000",
        },
        mail=mail,
        replace=replace,
    )
    print("Applications target the local Docker stack. Restart both application servers.")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    add_mail_argument(parser)
    args = parser.parse_args(argv)
    try:
        configure(mail=args.mail)
    except SwitchError as error:
        raise SystemExit(str(error)) from error


if __name__ == "__main__":
    main()

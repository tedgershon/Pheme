"""Configure local app servers for an explicitly selected hosted Supabase project."""

import argparse
import os
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from app_env import ROOT, SwitchError, add_mail_argument, run_cli, switch  # noqa: E402


def configure(project_ref, root=ROOT, mail="auto", replace=os.replace):
    linked = root / "supabase/.temp/project-ref"
    if not linked.exists() or linked.read_text().strip() != project_ref:
        raise SwitchError(
            "Link this checkout to the intended project before configuring it."
        )
    listing = run_cli(
        root, ["projects", "api-keys", "--project-ref", project_ref, "--output", "json"]
    )
    keys = {
        item["name"]: item["api_key"]
        for item in listing
        if isinstance(item, dict) and item.get("api_key")
    }
    if not keys.get("anon") or not keys.get("service_role"):
        raise SwitchError("Required hosted keys unavailable; no environment files changed.")

    url = f"https://{project_ref}.supabase.co"
    switch(
        root,
        local=False,
        backend_updates={
            "supabase_url": url,
            "supabase_key": keys["anon"],
            "supabase_service_role_key": keys["service_role"],
            # The API validates sessions through Supabase Auth, not a local JWT secret.
            "supabase_jwt_secret": "",
        },
        frontend_updates={
            "NEXT_PUBLIC_SUPABASE_URL": url,
            "NEXT_PUBLIC_SUPABASE_ANON_KEY": keys["anon"],
            "NEXT_PUBLIC_API_URL": "http://localhost:8000",
        },
        mail=mail,
        replace=replace,
    )
    print(f"Applications target {url}. Restart both application servers.")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project-ref", required=True)
    add_mail_argument(parser)
    args = parser.parse_args(argv)
    if not re.fullmatch(r"[a-z0-9]{20}", args.project_ref):
        parser.error("Expected a Supabase project reference, not a URL or API key.")
    try:
        configure(args.project_ref, mail=args.mail)
    except SwitchError as error:
        raise SystemExit(str(error)) from error


if __name__ == "__main__":
    main()

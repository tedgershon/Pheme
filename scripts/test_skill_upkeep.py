"""Check skill_upkeep.py on temporary Git histories that drift from their skills. Needs only Git."""

import os
import subprocess
import sys
import tempfile
import textwrap
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parent / "skill_upkeep.py"
PHEME = ".claude/skills/verify-pheme"
SETTLEMENT = ".claude/skills/verify-settlement"
BANNER = "frontend/src/components/daily-claim-banner.tsx"
MOVED_BANNER = "frontend/src/features/daily-claim/daily-claim-banner.tsx"
WALLET = f"{PHEME}/features/wallet-rewards.md"
BASE_SQL = "supabase/migrations/20260101000000_base.sql"
LATER_SQL = "supabase/migrations/20260201000000_later.sql"
MACHINE = "backend/services/market_state_machine.py"

FINALIZE = """\
CREATE OR REPLACE FUNCTION public.finalize_resolution(p_market_id uuid) RETURNS jsonb
    LANGUAGE plpgsql AS $$
BEGIN
    PERFORM 1 FROM markets WHERE id = p_market_id FOR UPDATE;
    RETURN private.settle_binary_market(p_market_id);
END;
$$;
"""
SETTLE = """\
CREATE OR REPLACE FUNCTION "private"."settle_binary_market"("p_market_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" AS $_$
BEGIN
    RETURN '{}'::jsonb;
END;
$_$;
"""
MACHINE_SOURCE = """\
def normalize_market_state(supabase, market):
    # Plans one transition and calls it.
    return supabase.rpc("finalize_resolution", {"p_market_id": market["id"]})
"""

FILES = {
    BANNER: "export function Banner() { return null; }\n",
    "frontend/e2e/daily-claim/claim.spec.ts": "test('claims', () => {});\n",
    "backend/tests/test_rewards.py": "def test_rewards():\n    pass\n",
    "backend/routers/markets.py": "def list_markets():\n    return []\n",
    "scripts/db/verify_stack.py": "print('start')\n",
    "scripts/formal/settlement_model.py": "PROPERTIES = {\"no_duplicate_credit\": None}\n",
    BASE_SQL: "-- Baseline.\n\n" + SETTLE + "\n" + FINALIZE,
    MACHINE: MACHINE_SOURCE,
    # A blank line in a CRLF working copy (core.autocrlf on Windows) is a pattern that Git
    # reports as matching any path ending in "/".
    ".gitignore": "node_modules/\r\n\r\n.dev/\r\n",
    f"{PHEME}/SKILL.md": textwrap.dedent("""\
        # Verify

        Start with `python scripts/db/verify_stack.py start`, which records
        `.dev/verify-stack.json`. The CLI is `node_modules/supabase/bin/supabase`.

        ```sh
        cd frontend && pnpm e2e e2e/<folder>/
        ```
        """),
    f"{PHEME}/features/README.md": textwrap.dedent("""\
        # Map

        ## Features

        | Area | File | Browser folders |
        | --- | --- | --- |
        | Wallet | [wallet-rewards.md](wallet-rewards.md) | `daily-claim/` |

        ## Other
        """),
    WALLET: textwrap.dedent(f"""\
        # Wallet and rewards

        - **Source.** `{BANNER}`; the claim functions in `supabase/migrations/`.
        - **Fast checks.** From `backend/`: `python -m pytest tests/test_rewards.py`. From `frontend/`: `pnpm test`.
        - **Browser.** `pnpm e2e e2e/daily-claim/`.
        """),
    f"{SETTLEMENT}/SKILL.md": textwrap.dedent(f"""\
        # Verify settlement

        Model: `scripts/formal/settlement_model.py`.

        ### Tracked code

        | Code | Defined in | Model step |
        | --- | --- | --- |
        | `private.settle_binary_market` | `{BASE_SQL}:3` | settle |
        | `public.finalize_resolution` | `{BASE_SQL}:10` | finalize |
        | `normalize_market_state` | `{MACHINE}` | dispatcher |

        ## Next section
        """),
}


def record(rows):
    lines = ["| Entry | Status | Revision | Evidence |", "| --- | --- | --- | --- |"]
    lines += [f"| {entry} | {status} | `{revision}` | {evidence} |" for entry, status, revision, evidence in rows]
    return "# Upkeep\n\n## Sync record\n\n" + "\n".join(lines) + "\n"


class Upkeep(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.repo = Path(tmp.name)
        # Keep the developer's own Git settings out of the temporary repository.
        self.env = os.environ | {
            "GIT_CONFIG_GLOBAL": os.devnull,
            "GIT_CONFIG_NOSYSTEM": "1",
            "GIT_AUTHOR_NAME": "Test",
            "GIT_AUTHOR_EMAIL": "test@example.invalid",
            "GIT_COMMITTER_NAME": "Test",
            "GIT_COMMITTER_EMAIL": "test@example.invalid",
        }
        self.git("init", "--quiet", "--initial-branch=main")
        self.commit(FILES)
        self.synced = self.git("rev-parse", "HEAD")
        self.write_records(self.synced)
        self.git("add", "--all")
        self.git("commit", "--quiet", "-m", "record")

    def write_records(self, revision, status="in-sync"):
        self.write({
            f"{PHEME}/UPKEEP.md": record([
                ("[SKILL.md](SKILL.md)", status, revision, "Smoke passed."),
                ("[features/wallet-rewards.md](features/wallet-rewards.md)", status, revision, "Passed."),
            ]),
            f"{SETTLEMENT}/UPKEEP.md": record([("`no_duplicate_credit`", status, revision, "Model passed.")]),
        })

    def git(self, *args):
        result = subprocess.run(["git", "-C", str(self.repo), *args], env=self.env, check=True,
                                capture_output=True, text=True)
        return result.stdout.strip()

    def write(self, files):
        for name, content in files.items():
            path = self.repo / name
            if content is None:
                path.unlink()
            else:
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(content, encoding="utf-8", newline="\n")

    def commit(self, files, message="change"):
        self.write(files)
        self.git("add", "--all")
        self.git("commit", "--quiet", "-m", message)

    def run_tool(self, *args):
        return subprocess.run([sys.executable, str(SCRIPT), *args, "--repo", str(self.repo)],
                              env=self.env, capture_output=True, text=True, timeout=60, check=False)

    def assert_check_passes(self, *args):
        result = self.run_tool("check", *args)
        self.assertEqual(result.returncode, 0, result.stderr)

    def assert_check_fails(self, *expected, args=()):
        result = self.run_tool("check", *args)
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        for text in expected:
            self.assertIn(text, result.stderr)
        return result.stderr

    def changes(self, *args):
        result = self.run_tool("changes", *args)
        self.assertEqual(result.returncode, 0, result.stderr)
        return result.stdout

    # ── Live skill: citations and the feature index ───────────────────────────

    def test_a_consistent_checkout_passes(self):
        self.assert_check_passes()
        self.assert_check_passes("--base", "main")
        report = self.changes()
        self.assertIn("No change to a cited path.", report)
        self.assertIn("No change to tracked settlement code", report)

    def test_a_moved_ui_path_fails_until_the_feature_cites_its_new_place(self):
        self.git("mv", BANNER, "frontend/src/components/tmp.tsx")
        (self.repo / MOVED_BANNER).parent.mkdir(parents=True)
        self.git("mv", "frontend/src/components/tmp.tsx", MOVED_BANNER)
        self.git("commit", "--quiet", "-m", "Move the daily claim into its feature folder")
        moved_in = self.git("rev-parse", "--short", "HEAD")

        self.assert_check_fails(f"{WALLET}:3: cites {BANNER}, which does not exist "
                                f"(renamed to {MOVED_BANNER} in {moved_in})")
        report = self.changes()
        self.assertIn(f"features/wallet-rewards.md (in-sync at {self.synced}):", report)
        self.assertIn(f"R  {BANNER} -> {MOVED_BANNER}  [cited path moved: update the citation]", report)
        self.assertIn(f"commit {moved_in} Move the daily claim into its feature folder", report)
        self.assertNotIn("no feature cites", report)

        wallet = (self.repo / WALLET).read_text(encoding="utf-8")
        self.commit({WALLET: wallet.replace(BANNER, MOVED_BANNER)})
        self.assert_check_passes()

    def test_an_uncommitted_move_is_named_too(self):
        (self.repo / MOVED_BANNER).parent.mkdir(parents=True)
        self.git("mv", BANNER, MOVED_BANNER)
        self.assert_check_fails(f"renamed to {MOVED_BANNER} in the working tree")
        self.assertIn(f"R  {BANNER} -> {MOVED_BANNER}", self.changes("--base", "main"))

    def test_a_deleted_citation_fails(self):
        self.commit({BANNER: None})
        deleted_in = self.git("rev-parse", "--short", "HEAD")
        self.assert_check_fails(f"cites {BANNER}, which does not exist (deleted in {deleted_in})")
        self.assertIn("[cited file deleted]", self.changes())

    def test_citations_relative_to_their_command_folder_are_checked(self):
        self.commit({"backend/tests/test_rewards.py": None})
        self.assert_check_fails(f"{WALLET}:4: cites tests/test_rewards.py, which does not exist")

    def test_a_missing_browser_folder_fails(self):
        self.commit({"frontend/e2e/daily-claim/claim.spec.ts": None})
        self.assert_check_fails("cites e2e/daily-claim/, which does not exist")

    def test_runtime_paths_and_placeholders_are_not_citations(self):
        # SKILL.md cites node_modules/ and .dev/ (ignored by Git) and e2e/<folder>/.
        self.assert_check_passes()

    def test_a_broken_link_fails(self):
        readme = (self.repo / f"{PHEME}/features/README.md").read_text(encoding="utf-8")
        self.commit({f"{PHEME}/features/README.md": readme + "\nSee [the policy](../../../../docs/GONE.md).\n"})
        self.assert_check_fails("links to ../../../../docs/GONE.md, which does not exist")

    def test_every_feature_file_is_indexed_and_recorded(self):
        self.commit({f"{PHEME}/features/portfolio.md": "# Portfolio\n"})
        self.assert_check_fails("the Features table does not list features/portfolio.md",
                                "the sync record has no row for file features/portfolio.md")

    def test_added_surfaces_without_a_feature_are_listed(self):
        self.commit({"frontend/src/app/badges/page.tsx": "export default function Page() {}\n",
                     "frontend/src/components/ui/button.tsx": "export {};\n"})
        report = self.changes()
        self.assertIn("Added user-facing files no feature cites", report)
        self.assertIn("A  frontend/src/app/badges/page.tsx", report)
        self.assertNotIn("components/ui/button.tsx", report)
        # "From `frontend/`:" names a working folder; it does not make the feature cover every frontend file.
        self.assertNotIn("features/wallet-rewards.md", report)

    # ── Sync records ──────────────────────────────────────────────────────────

    def test_a_record_needs_a_known_status_and_a_revision_on_the_base(self):
        self.write_records(self.synced, status="green")
        self.assert_check_fails("status 'green' for SKILL.md is not one of in-sync, updated, bug, blocked")

        self.git("switch", "--quiet", "-c", "feature")
        self.commit({"backend/routers/markets.py": "def list_markets():\n    return [1]\n"})
        branch_commit = self.git("rev-parse", "HEAD")
        self.write_records(branch_commit)
        self.assert_check_passes()  # an ancestor of HEAD
        self.assert_check_fails(f"revision {branch_commit} for SKILL.md is not on main", args=("--base", "main"))

        self.write_records("0123abcd")
        self.assert_check_fails("revision '0123abcd' for SKILL.md is not a commit in this repository")

    def test_settlement_rows_match_the_model_properties(self):
        self.commit({"scripts/formal/settlement_model.py":
                     'PROPERTIES = {"no_duplicate_credit": None, "no_mixed_credit": None}\n'})
        self.assert_check_fails("the sync record has no row for property no_mixed_credit")

    # ── Formal skill: tracked SQL and Python ──────────────────────────────────

    def test_a_later_migration_replacing_a_tracked_function_fails(self):
        unlocked = FINALIZE.replace(" FOR UPDATE", "").replace("public.finalize_resolution",
                                                               '"public"."finalize_resolution"')
        self.commit({LATER_SQL: "-- Later.\n" + unlocked})
        self.assert_check_fails(
            f"the skill cites {BASE_SQL}:10 for public.finalize_resolution, but its effective definition "
            f"is {LATER_SQL}:2. A later migration replaced a modeled function")
        report = self.changes("--diff")
        self.assertIn(f"A  {LATER_SQL}  [replaces public.finalize_resolution at line 2 "
                      f"(effective definition was {BASE_SQL}:10); calls settle_binary_market]", report)
        self.assertIn("-    PERFORM 1 FROM markets WHERE id = p_market_id FOR UPDATE;", report)
        self.assertIn("+    PERFORM 1 FROM markets WHERE id = p_market_id;", report)

        skill = (self.repo / f"{SETTLEMENT}/SKILL.md").read_text(encoding="utf-8")
        self.commit({f"{SETTLEMENT}/SKILL.md": skill.replace(f"{BASE_SQL}:10", f"{LATER_SQL}:2")})
        self.assert_check_passes()

    def test_dropping_a_tracked_function_fails(self):
        self.commit({LATER_SQL: "DROP FUNCTION IF EXISTS private.settle_binary_market(uuid);\n"})
        self.assert_check_fails(f"{LATER_SQL}:1 drops private.settle_binary_market")

    def test_a_migration_that_calls_a_tracked_function_is_reported(self):
        self.commit({LATER_SQL: textwrap.dedent("""\
            -- A new path that settles markets.
            CREATE FUNCTION public.settle_everything() RETURNS void LANGUAGE sql AS $$
                SELECT private.settle_binary_market(id) FROM markets;
            $$;
            CREATE TRIGGER audit AFTER UPDATE ON public.bets FOR EACH ROW EXECUTE FUNCTION audit();
            """)})
        self.assert_check_passes()
        self.assertIn(f"A  {LATER_SQL}  [calls settle_binary_market; changes table bets or its triggers]",
                      self.changes())

    def test_tracked_python_changes_are_compared_by_syntax(self):
        self.commit({MACHINE: MACHINE_SOURCE.replace("# Plans one transition", "# Plans a transition")})
        self.assertIn("No change to tracked settlement code", self.changes())
        self.commit({MACHINE: MACHINE_SOURCE.replace('"finalize_resolution"', '"escalate_to_admin_review"')})
        report = self.changes("--diff")
        self.assertIn(f"{MACHINE}: normalize_market_state changed", report)
        self.assertIn('+    return supabase.rpc("escalate_to_admin_review"', report)

    def test_a_moved_python_function_fails_and_names_its_module(self):
        self.commit({MACHINE: "", "backend/services/dispatcher.py": MACHINE_SOURCE})
        self.assert_check_fails(f"{MACHINE} no longer defines normalize_market_state "
                                "(it is now defined in backend/services/dispatcher.py)")

    def test_new_backend_callers_of_a_tracked_rpc_are_reported(self):
        self.commit({"backend/routers/markets.py": textwrap.dedent("""\
            def list_markets():
                return []


            async def settle_now(supabase, market_id):
                return supabase.rpc("finalize_resolution", {"p_market_id": market_id})
            """)})
        self.assertIn("backend/routers/markets.py: settle_now calls finalize_resolution and is new or changed",
                      self.changes())

    def test_base_mode_reports_only_the_change_in_hand(self):
        self.commit({BANNER: "export function Banner() { return 1; }\n"}, "Earlier merge")
        self.git("switch", "--quiet", "-c", "feature")
        self.commit({LATER_SQL: "-- Later.\n" + FINALIZE})
        merge_base = self.git("rev-parse", "--short", "main")
        report = self.changes("--base", "main")
        self.assertIn(f"changes since merge base {merge_base} with main", report)
        self.assertIn("replaces public.finalize_resolution", report)
        self.assertNotIn(BANNER, report)
        self.assertIn(f"M  {BANNER}", self.changes())  # the catch-up pass still sees the earlier merge


if __name__ == "__main__":
    unittest.main()

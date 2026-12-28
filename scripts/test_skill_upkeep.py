"""Check skill_upkeep.py on temporary Git histories that drift from their skills. Needs only Git."""

import os
import subprocess
import sys
import tempfile
import textwrap
import unittest
from pathlib import Path

import skill_upkeep as upkeep

SCRIPT = Path(__file__).resolve().parent / "skill_upkeep.py"
ROOT = SCRIPT.parents[1]
PHEME = upkeep.PHEME
SETTLEMENT = upkeep.SETTLEMENT
BANNER = "frontend/src/components/daily-claim-banner.tsx"
MOVED_BANNER = "frontend/src/features/daily-claim/daily-claim-banner.tsx"
CLAIM_RULES = "frontend/src/lib/claim-rules.ts"
WALLET = f"{PHEME}/features/wallet-rewards.md"
SKILL = f"{SETTLEMENT}/SKILL.md"
BASE_SQL = "supabase/migrations/20260101000000_base.sql"
REAL_SQL = "supabase/migrations/20260115000000_real.sql"
LATER_SQL = "supabase/migrations/20260201000000_later.sql"
MACHINE = "backend/services/market_state_machine.py"

# A declaration may span lines; the scanner, not a line pattern, must find it.
SETTLE = """\
CREATE OR REPLACE FUNCTION "private"."settle_binary_market"
    ("p_market_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" AS $_$
BEGIN
    RETURN '{}'::jsonb;
END;
$_$;
"""
FINALIZE = """\
CREATE OR REPLACE FUNCTION public.finalize_resolution(p_market_id uuid) RETURNS jsonb
    LANGUAGE plpgsql AS $$
BEGIN
    PERFORM 1 FROM markets WHERE id = p_market_id FOR UPDATE;
    RETURN private.settle_binary_market(p_market_id);
END;
$$;
"""
BASE_TEXT = "-- Baseline.\n\n" + SETTLE + "\n" + FINALIZE
SETTLE_LINE = BASE_TEXT.splitlines().index(SETTLE.splitlines()[0]) + 1
FINALIZE_LINE = BASE_TEXT.splitlines().index(FINALIZE.splitlines()[0]) + 1
MACHINE_SOURCE = """\
COMMUNITY_VOTE_QUORUM = 3


def _finalize(supabase, market):
    return supabase.rpc("finalize_resolution", {"p_market_id": market["id"]})


def _escalate(supabase, market):
    return supabase.rpc("escalate_to_admin_review", {"p_market_id": market["id"]})


def _tally(supabase, market):
    # Finalize a decisive vote, escalate anything else.
    if market["votes"] >= COMMUNITY_VOTE_QUORUM:
        return _finalize(supabase, market)
    return _escalate(supabase, market)


_TRANSITIONS = {"tally": _tally, "escalate": _escalate}


def normalize_market_state(supabase, market):
    return _TRANSITIONS[market["rule"]](supabase, market)


def unrelated():
    return "a sweep the model leaves out"
"""

FILES = {
    BANNER: "export function Banner() { return null; }\n",
    CLAIM_RULES: "export const CAP = 5000;\n",
    "frontend/e2e/daily-claim/claim.spec.ts": "test('claims', () => {});\n",
    "backend/tests/test_rewards.py": "def test_rewards():\n    pass\n",
    "backend/routers/markets.py": "def list_markets():\n    return []\n",
    "scripts/db/verify_stack.py": "print('start')\n",
    "scripts/formal/settlement_model.py": "PROPERTIES = {\"no_duplicate_credit\": None}\n",
    BASE_SQL: BASE_TEXT,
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
    SKILL: textwrap.dedent(f"""\
        # Verify settlement

        Model: `scripts/formal/settlement_model.py`.

        ### Tracked code

        | Code | Defined in | Model step |
        | --- | --- | --- |
        | `private.settle_binary_market(uuid)` | `{BASE_SQL}:{SETTLE_LINE}` | settle |
        | `public.finalize_resolution(uuid)` | `{BASE_SQL}:{FINALIZE_LINE}` | finalize |
        | `normalize_market_state` | `{MACHINE}` | dispatcher |
        | `COMMUNITY_VOTE_QUORUM` | `{MACHINE}` | dispatcher |

        ### Retired tracking

        | Code | Reason |
        | --- | --- |

        ## Next section
        """),
}


def record(rows):
    lines = ["| Entry | Status | Revision | Evidence |", "| --- | --- | --- | --- |"]
    lines += [f"| {entry} | {status} | `{revision}` | {evidence} |" for entry, status, revision, evidence in rows]
    return "# Upkeep\n\n## Sync record\n\n" + "\n".join(lines) + "\n"


def real_settle():
    """private.settle_binary_market exactly as the repository's baseline migration defines it."""
    text = (ROOT / "supabase/migrations/20261129000000_baseline.sql").read_text(encoding="utf-8")
    start = text.index('CREATE OR REPLACE FUNCTION "private"."settle_binary_market"')
    return text[start:text.index("\n$$;\n", start) + len("\n$$;\n")]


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

    def read(self, name):
        return (self.repo / name).read_text(encoding="utf-8")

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

    def edit(self, name, old, new):
        text = self.read(name)
        self.assertEqual(text.count(old), 1, old)
        return {name: text.replace(old, new)}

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

    def test_skill_move_preserves_prior_citations_and_tracking(self):
        self.git("mv", ".agents", ".claude")
        self.git("commit", "--quiet", "-m", "Use original skill paths")
        self.git("switch", "--quiet", "-c", "shared-skills")
        self.git("mv", ".claude", ".agents")
        row = f"| `normalize_market_state` | `{MACHINE}` | dispatcher |\n"
        self.commit({**self.edit(SKILL, row, ""), **self.edit(WALLET, f"`{BANNER}`; ", "")})

        self.assert_check_fails("normalize_market_state was tracked at", args=("--base", "main"))
        report = self.changes("--base", "main")
        self.assertIn(f"No longer cites: {BANNER}", report)
        self.assertIn("No longer tracked, with no Retired tracking entry: normalize_market_state", report)

    def test_a_moved_ui_path_fails_until_the_feature_cites_its_new_place(self):
        self.git("mv", BANNER, "frontend/src/components/tmp.tsx")
        (self.repo / MOVED_BANNER).parent.mkdir(parents=True)
        self.git("mv", "frontend/src/components/tmp.tsx", MOVED_BANNER)
        self.git("commit", "--quiet", "-m", "Move the daily claim into its feature folder")
        moved_in = self.git("rev-parse", "--short", "HEAD")

        self.assert_check_fails(f"{WALLET}:3: cites {BANNER}, which does not exist "
                                f"(renamed to {MOVED_BANNER} in {moved_in})")
        report = self.changes()
        self.assertIn(f"features/wallet-rewards.md (in-sync at {self.synced[:8]}):", report)
        self.assertIn(f"R  {BANNER} -> {MOVED_BANNER}  [cited path moved: update the citation]", report)
        self.assertIn(f"commit {moved_in} Move the daily claim into its feature folder", report)
        self.assertNotIn("no feature cites", report)

        self.commit(self.edit(WALLET, BANNER, MOVED_BANNER))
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

    def test_removing_a_citation_with_its_source_still_reports_the_feature(self):
        self.commit({BANNER: None, **self.edit(WALLET, f"`{BANNER}`; ", "")})
        self.assert_check_passes()  # nothing left is stale
        report = self.changes()
        self.assertIn(f"D  {BANNER}  [cited file deleted]  [covered only by a citation removed since the revision]",
                      report)
        self.assertIn(f"No longer cites: {BANNER}", report)
        self.assertNotIn("No change to a cited path.", report)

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
        readme = self.read(f"{PHEME}/features/README.md")
        self.commit({f"{PHEME}/features/README.md": readme + "\nSee [the policy](../../../../docs/GONE.md).\n"})
        self.assert_check_fails("links to ../../../../docs/GONE.md, which does not exist")

    def test_every_feature_file_is_indexed_and_recorded(self):
        self.commit({f"{PHEME}/features/portfolio.md": "# Portfolio\n"})
        self.assert_check_fails("the Features table does not list features/portfolio.md",
                                "the sync record has no row for file features/portfolio.md")

    def test_source_files_no_feature_cites_are_listed(self):
        self.commit({"frontend/src/app/badges/page.tsx": "export default function Page() {}\n",
                     "frontend/src/components/ui/button.tsx": "export {};\n",
                     "frontend/src/lib/__tests__/claim-rules.test.ts": "test('cap', () => {});\n"})
        report = self.changes()
        self.assertIn("Source files no feature cites", report)
        self.assertIn("A  frontend/src/app/badges/page.tsx", report)
        self.assertNotIn("components/ui/button.tsx", report)
        self.assertNotIn("claim-rules.test.ts", report)
        # "From `frontend/`:" names a working folder; it does not make the feature cover every frontend file.
        self.assertNotIn("features/wallet-rewards.md", report)

    def test_an_edit_to_an_uncited_implementation_module_is_listed_until_a_feature_cites_it(self):
        self.commit({CLAIM_RULES: "export const CAP = 4000;\n"})
        self.assertIn(f"M  {CLAIM_RULES}", self.changes().split("Source files no feature cites")[1])
        self.commit(self.edit(WALLET, f"`{BANNER}`;", f"`{BANNER}`, `{CLAIM_RULES}`;"))
        report = self.changes()
        self.assertNotIn("Source files no feature cites", report)
        self.assertIn(f"features/wallet-rewards.md (in-sync at {self.synced[:8]}):\n    M  {CLAIM_RULES}", report)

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

        self.write_records("0123abcd" * 5)
        self.assert_check_fails(f"revision {'0123abcd' * 5} for SKILL.md is not a commit in this repository")

    def test_a_sync_revision_must_be_a_full_commit_id(self):
        """A ref or expression resolves to a new commit after every merge, silently advancing the sync."""
        self.git("update-ref", "refs/remotes/origin/main", "HEAD")
        for revision in ("origin/main", "main", "HEAD", "HEAD~1", self.synced[:12], self.synced.upper()):
            with self.subTest(revision=revision):
                self.write_records(revision)
                self.assert_check_fails(f"revision {revision!r} for SKILL.md must be a full commit ID",
                                        args=("--base", "main"))
        self.write_records(self.synced)
        self.assert_check_passes("--base", "main")

    def test_catch_up_uses_each_feature_rows_own_revision(self):
        contact = "frontend/src/app/contact/page.tsx"
        self.commit({
            BANNER: "export function Banner() { return 1; }\n",
            contact: "export default function Page() {}\n",
            f"{PHEME}/features/contact.md": f"# Contact\n\nSource: `{contact}`.\n",
            f"{PHEME}/features/README.md": self.read(f"{PHEME}/features/README.md").replace(
                "\n\n## Other", "\n| Contact | [contact.md](contact.md) | |\n\n## Other"),
        })
        recent = self.git("rev-parse", "HEAD")
        self.commit({f"{PHEME}/UPKEEP.md": record([
            ("[SKILL.md](SKILL.md)", "in-sync", recent, "Smoke passed."),
            ("[features/wallet-rewards.md](features/wallet-rewards.md)", "in-sync", recent, "Passed."),
            ("[features/contact.md](features/contact.md)", "blocked", self.synced, "Resume with contact browser tests."),
        ])})
        self.assert_check_passes()
        report = self.changes()
        self.assertIn(f"features/contact.md (blocked at {self.synced[:8]})", report)
        self.assertIn(f"A  {contact}", report)
        self.assertNotIn("wallet-rewards.md", report)
        self.assertNotIn("no sync record row", report)
        self.assertNotIn("Source files no feature cites", report)

    def test_settlement_rows_match_the_model_properties(self):
        self.commit({"scripts/formal/settlement_model.py":
                     'PROPERTIES = {"no_duplicate_credit": None, "no_mixed_credit": None}\n'})
        self.assert_check_fails("the sync record has no row for property no_mixed_credit")

    # ── Formal skill: tracked SQL ─────────────────────────────────────────────

    def test_a_later_migration_replacing_a_tracked_function_fails(self):
        unlocked = FINALIZE.replace(" FOR UPDATE", "").replace("public.finalize_resolution",
                                                               '"public"."finalize_resolution"')
        self.commit({LATER_SQL: "-- Later.\n" + unlocked})
        self.assert_check_fails(
            f"the skill cites {BASE_SQL}:{FINALIZE_LINE} for public.finalize_resolution(uuid), but its effective "
            f"definition is {LATER_SQL}:2. A later migration replaced a modeled function")
        report = self.changes("--diff")
        self.assertIn(f"A  {LATER_SQL}  [replaces public.finalize_resolution(uuid) at line 2 "
                      f"(effective definition was {BASE_SQL}:{FINALIZE_LINE}); calls settle_binary_market]", report)
        self.assertIn("-    PERFORM 1 FROM markets WHERE id = p_market_id FOR UPDATE;", report)
        self.assertIn("+    PERFORM 1 FROM markets WHERE id = p_market_id;", report)

        self.commit(self.edit(SKILL, f"{BASE_SQL}:{FINALIZE_LINE}", f"{LATER_SQL}:2"))
        self.assert_check_passes()

    def test_a_wrapped_declaration_of_the_real_function_is_a_replacement(self):
        """The review's counterexample: the baseline's settle with its refund regression, declaration wrapped."""
        real = real_settle()
        self.commit({REAL_SQL: "-- The baseline's definition.\n" + real,
                     **self.edit(SKILL, f"`private.settle_binary_market(uuid)` | `{BASE_SQL}:{SETTLE_LINE}`",
                                 f"`private.settle_binary_market(uuid, text)` | `{REAL_SQL}:2`")})
        self.assert_check_passes()
        self.assertEqual(real.count("AND v_winning_pool = 0\n"), 1)
        drifted = real.replace("AND v_winning_pool = 0\n", "AND v_total_pool = 0\n")
        wrapped = (drifted.replace("CREATE OR REPLACE FUNCTION", "CREATE OR REPLACE\nFUNCTION", 1)
                   .replace('"settle_binary_market"("p_market_id"', '"settle_binary_market"\n("p_market_id"', 1))
        self.assertNotEqual(wrapped, drifted)
        self.commit({LATER_SQL: "-- Refund only empty markets.\n" + wrapped})

        self.assert_check_fails(f"the skill cites {REAL_SQL}:2 for private.settle_binary_market(uuid, text), but "
                                f"its effective definition is {LATER_SQL}:2")
        report = self.changes("--diff")
        self.assertIn(f"[replaces private.settle_binary_market(uuid, text) at line 2 "
                      f"(effective definition was {REAL_SQL}:2)", report)
        self.assertIn("-            WHERE market_id = p_market_id AND v_winning_pool = 0", report)
        self.assertIn("+            WHERE market_id = p_market_id AND v_total_pool = 0", report)

    def test_declarations_in_comments_and_strings_are_not_replacements(self):
        self.commit({LATER_SQL: textwrap.dedent("""\
            -- A possible change, written down; nothing here runs.
            /* CREATE OR REPLACE FUNCTION private.settle_binary_market(p_market_id uuid) RETURNS jsonb
               LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;
               /* Nested: CREATE OR REPLACE FUNCTION public.finalize_resolution(p uuid) */ */
            -- CREATE OR REPLACE FUNCTION public.finalize_resolution(p_market_id uuid) RETURNS jsonb
            SELECT 'CREATE OR REPLACE FUNCTION public.finalize_resolution(p uuid)' AS note;
            """)})
        self.assert_check_passes()
        self.assertIn(f"A  {LATER_SQL}  [no tracked function, trigger or settlement table]", self.changes())

    def test_a_new_overload_is_not_a_replacement(self):
        self.commit({LATER_SQL: "CREATE FUNCTION private.settle_binary_market(p_market_id uuid, p_note text)\n"
                                "RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;\n"})
        self.assert_check_passes()
        self.assertIn("adds an overload private.settle_binary_market(uuid, text) beside tracked "
                      "private.settle_binary_market(uuid) at line 1", self.changes())

    def test_uncertain_sql_identity_needs_review(self):
        self.commit({LATER_SQL: "SET search_path TO private, public;\n" + SETTLE.replace('"private".', "")})
        self.assert_check_fails(f"{LATER_SQL}:2 may redefine private.settle_binary_market(uuid)")
        report = self.changes()
        self.assertIn("may redefine (cannot be read; review it) private.settle_binary_market(uuid) at line 2", report)
        self.assertNotIn("adds an overload", report)

    def test_a_definition_the_scanner_cannot_read_needs_review(self):
        self.commit({LATER_SQL: textwrap.dedent("""\
            DO $do$
            BEGIN
                EXECUTE 'CREATE OR REPLACE FUNCTION private.settle_binary_market(p_market_id uuid)
                         RETURNS jsonb LANGUAGE sql AS ''SELECT 1''';
            END
            $do$;
            """)})
        self.assert_check_fails(f"{LATER_SQL}:1 may redefine private.settle_binary_market(uuid) in a statement "
                                f"this check cannot read", f"cite {LATER_SQL}:1")
        self.assertIn("may redefine (cannot be read; review it) private.settle_binary_market(uuid) at line 1",
                      self.changes())
        # A reviewer who confirms it is the effective definition cites it.
        self.commit(self.edit(SKILL, f"{BASE_SQL}:{SETTLE_LINE}", f"{LATER_SQL}:1"))
        self.assert_check_passes()

    def test_reviewed_sql_can_leave_one_tracked_definition_unchanged(self):
        self.commit({LATER_SQL: "DO $$ BEGIN\n"
                                "    EXECUTE 'ALTER FUNCTION public.finalize_resolution(uuid) SECURITY INVOKER';\n"
                                "    PERFORM private.settle_binary_market(NULL::uuid);\n"
                                "END $$;\n"})
        self.assert_check_fails("may redefine public.finalize_resolution(uuid)",
                                "may redefine private.settle_binary_market(uuid)")
        self.commit({SKILL: self.read(SKILL).replace(f"{BASE_SQL}:{FINALIZE_LINE}", f"{LATER_SQL}:1")
                     + "\n### Reviewed SQL\n\n| Statement | Code | Reason |\n| --- | --- | --- |\n"
                     + f"| `{LATER_SQL}:1` | `private.settle_binary_market(uuid)` | The statement only calls it. |\n"})
        self.assert_check_passes()
        self.assertIn("reviewed SQL at line 1 leaves private.settle_binary_market(uuid) unchanged", self.changes())

    def test_dynamic_sql_for_unrelated_routines_passes(self):
        self.commit({LATER_SQL: "DO $$ BEGIN\n"
                                "    EXECUTE 'CREATE FUNCTION public.unrelated() RETURNS int AS ''SELECT 1'' LANGUAGE sql';\n"
                                "END $$;\n"})
        self.assert_check_passes()
        self.assertNotIn("may redefine", self.changes())

    def test_altering_renaming_and_dropping_a_tracked_function(self):
        self.commit({LATER_SQL: "ALTER FUNCTION public.finalize_resolution(uuid) OWNER TO postgres;\n"})
        self.assert_check_passes()
        self.commit({LATER_SQL: "ALTER FUNCTION public.finalize_resolution(p_market_id uuid)\n    SECURITY INVOKER;\n"})
        self.assert_check_fails(f"effective definition is {LATER_SQL}:1. A later migration altered a modeled function")
        self.commit({LATER_SQL: "ALTER FUNCTION public.finalize_resolution(uuid)\n    RENAME TO finalize_old;\n"})
        self.assert_check_fails(f"{LATER_SQL}:1 drops or renames public.finalize_resolution(uuid)")
        self.commit({LATER_SQL: "DROP FUNCTION IF EXISTS private.settle_binary_market(uuid) CASCADE;\n"})
        self.assert_check_fails(f"{LATER_SQL}:1 drops or renames private.settle_binary_market(uuid)")
        # The baseline's wrapped declaration is found in the revision's migrations too.
        self.assertIn(f"drops or renames private.settle_binary_market(uuid) at line 1 "
                      f"(effective definition was {BASE_SQL}:{SETTLE_LINE})", self.changes())
        self.commit({LATER_SQL: "DROP FUNCTION private.settle_binary_market(uuid, text);\n"})
        self.assert_check_passes()  # another overload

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

    def test_untracking_a_function_needs_a_retirement_entry(self):
        """The review's counterexample: drop the row while a migration replaces the function."""
        self.git("switch", "--quiet", "-c", "feature")
        row = f"| `private.settle_binary_market(uuid)` | `{BASE_SQL}:{SETTLE_LINE}` | settle |\n"
        self.commit({**self.edit(SKILL, row, ""),
                     LATER_SQL: "-- Later.\n" + SETTLE.replace("'{}'", "'{\"refunds\": 0}'")})
        self.assert_check_passes()  # the table is consistent with itself
        self.assert_check_fails("private.settle_binary_market(uuid) was tracked at", "Retired tracking",
                                args=("--base", "main"))
        report = self.changes("--base", "main")
        self.assertIn("No longer tracked, with no Retired tracking entry: private.settle_binary_market(uuid) "
                      f"(was {BASE_SQL}:{SETTLE_LINE}, model step settle)", report)
        self.assertIn(f"replaces private.settle_binary_market(uuid) at line 2 (effective definition was "
                      f"{BASE_SQL}:{SETTLE_LINE})", report)

        self.commit(self.edit(SKILL, "| --- | --- |\n\n## Next",
                              "| --- | --- |\n| `private.settle_binary_market(uuid)` | |\n\n## Next"))
        self.assert_check_fails("private.settle_binary_market(uuid) was tracked at", args=("--base", "main"))
        self.commit(self.edit(SKILL, "| `private.settle_binary_market(uuid)` | |",
                              "| `private.settle_binary_market(uuid)` | Moved out of settlement. |"))
        self.assert_check_fails("private.settle_binary_market(uuid) was tracked at", args=("--base", "main"))
        self.commit(self.edit(SKILL, "Moved out of settlement.", "Moved out of settlement by #999."))
        self.assert_check_passes("--base", "main")
        self.assertIn("No longer tracked, retired: private.settle_binary_market(uuid)", self.changes("--base", "main"))

    # ── Formal skill: tracked Python ──────────────────────────────────────────

    def test_tracked_python_is_compared_with_everything_it_reaches_in_its_module(self):
        self.commit(self.edit(MACHINE, "# Finalize a decisive vote", "# Finalize only a decisive vote"))
        self.commit(self.edit(MACHINE, '"a sweep the model leaves out"', '"another sweep"'))
        self.assertIn("No change to tracked settlement code", self.changes())  # comments; unreached code

        self.commit(self.edit(MACHINE, "COMMUNITY_VOTE_QUORUM = 3", "COMMUNITY_VOTE_QUORUM = 4"))
        report = self.changes("--diff")
        self.assertIn(f"{MACHINE}: normalize_market_state depends on changed COMMUNITY_VOTE_QUORUM", report)
        self.assertIn(f"{MACHINE}: COMMUNITY_VOTE_QUORUM changed", report)
        self.assertIn("+COMMUNITY_VOTE_QUORUM = 4", report)

    def test_redirecting_a_transition_is_a_change_to_the_dispatcher(self):
        self.commit(self.edit(MACHINE, '{"tally": _tally,', '{"tally": _escalate,'))
        self.assertIn(f"{MACHINE}: normalize_market_state depends on changed _TRANSITIONS", self.changes())

    def test_a_changed_helper_is_a_change_to_the_dispatcher(self):
        self.commit(self.edit(MACHINE, 'rpc("finalize_resolution"', 'rpc("escalate_to_admin_review"'))
        report = self.changes("--diff")
        self.assertIn(f"{MACHINE}: normalize_market_state depends on changed _finalize", report)
        self.assertIn('+    return supabase.rpc("escalate_to_admin_review"', report)

    def test_a_moved_python_function_fails_and_names_its_module(self):
        self.commit({MACHINE: "", "backend/services/dispatcher.py": MACHINE_SOURCE})
        self.assert_check_fails(f"{MACHINE} no longer defines normalize_market_state "
                                "(it is now defined in backend/services/dispatcher.py)",
                                f"{MACHINE} no longer defines COMMUNITY_VOTE_QUORUM")

    def test_extracted_guard_is_tracked_at_its_definition(self):
        policy = "backend/services/vote_policy.py"
        quorum = "COMMUNITY_VOTE_QUORUM"
        self.commit({**self.edit(MACHINE, f"{quorum} = 3", f"from services.vote_policy import {quorum}"),
                     policy: f"{quorum} = 3\n"})
        self.assert_check_fails(f"{MACHINE} no longer defines {quorum} (it is now defined in {policy})")
        self.commit(self.edit(SKILL, f"`{quorum}` | `{MACHINE}`", f"`{quorum}` | `{policy}`"))
        self.assert_check_passes()
        self.git("branch", "before-quorum-change")
        self.commit({policy: f"{quorum} = 4\n"})
        self.assertIn(f"{policy}: {quorum} changed", self.changes("--base", "before-quorum-change"))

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
        self.assertIn("replaces public.finalize_resolution(uuid)", report)
        self.assertNotIn(BANNER, report)
        self.assertIn(f"M  {BANNER}", self.changes())  # the catch-up pass still sees the earlier merge


class SqlScanner(unittest.TestCase):
    def test_settlement_signature_spellings(self):
        cases = {
            '"p_market_id" "uuid", "p_outcome" "text"': ("uuid", "text"),
            "p_cutoff_date timestamptz, p_close boolean DEFAULT true": ("timestamp with time zone", "boolean"),
            "timestamp with time zone, bool": ("timestamp with time zone", "boolean"),
            "IN p_market_id pg_catalog.uuid, p_outcome TEXT": ("uuid", "text"),
            "": (),
        }
        for args, expected in cases.items():
            with self.subTest(args=args):
                self.assertEqual(upkeep.signature(args), expected)

    def test_unreadable_signatures_may_redefine_the_tracked_function(self):
        for args in ("p_market_id public.markets.id%TYPE", "p_market_id uuid, p_fee numeric(10, 2) = 0",
                     "p_market_id uuid, VARIADIC p_tags varchar(10)[]", 'p_market_id "UUID"'):
            with self.subTest(args=args):
                [event] = upkeep.sql_events(LATER_SQL, SETTLE.replace('"p_market_id" "uuid"', args))
                self.assertEqual(event.kind, "UNCLASSIFIED")
                self.assertTrue(event.touches("private.settle_binary_market", ("uuid",)))

    def test_routine_ddl_drops_the_tracked_function(self):
        for ddl in ("ALTER ROUTINE private.settle_binary_market(uuid) RENAME TO old_settle;",
                    "DROP ROUTINE private.settle_binary_market(uuid);"):
            with self.subTest(ddl=ddl):
                [event] = upkeep.sql_events(LATER_SQL, ddl)
                self.assertEqual((event.kind, event.name, event.signature),
                                 ("DROP", "private.settle_binary_market", ("uuid",)))

    def test_the_baseline_settlement_definitions_have_the_expected_identity(self):
        path = "supabase/migrations/20261129000000_baseline.sql"
        events = upkeep.sql_events(path, (ROOT / path).read_text(encoding="utf-8"))
        for name, sig, line in (("private.settle_binary_market", ("uuid", "text"), 190),
                                ("public.finalize_resolution", ("uuid", "text"), 1111)):
            with self.subTest(name=name):
                event = upkeep.effective(events, name, sig)
                self.assertIsNotNone(event)
                self.assertEqual((event.kind, event.line), ("CREATE", line))


# Implementation modules #207 assigns to a feature, and the feature file that must cite each.
MAP_CASES = {
    "frontend/src/features/daily-claim/daily-claim.ts": {"features/wallet-rewards.md"},
    "frontend/src/features/profile/mutations.ts": {"features/wallet-rewards.md", "features/session-roles.md"},
    "frontend/src/features/notifications/notification-paths.ts": {"features/notifications.md"},
    "frontend/src/features/contact/contact.ts": {"features/contact.md"},
    "frontend/src/lib/eastern-time.ts": {"features/wallet-rewards.md"},
    "frontend/src/features/streaks/streak-week.ts": {"features/wallet-rewards.md"},
    "frontend/src/features/rewards/badge-art.tsx": {"features/wallet-rewards.md"},
    "frontend/src/features/leaderboard/points.ts": {"features/wallet-rewards.md"},
    "frontend/src/features/role-preview/role-preview.ts": {"features/session-roles.md"},
    "frontend/src/features/navigation/navbar.tsx": {"features/session-roles.md"},
    "frontend/src/features/portfolio/queries.ts": {"features/portfolio.md"},
    "frontend/src/features/betting/mutations.ts": {"features/markets-bets.md"},
    "frontend/src/features/market-proposals/market-form.ts": {"features/markets-bets.md"},
    "frontend/src/features/markets/queries.ts": {"features/markets-bets.md"},
    "frontend/src/features/market-topics/taxonomy.ts": {"features/markets-bets.md"},
    "frontend/src/features/resolution/resolution-controls.tsx": {"features/governance.md"},
    "frontend/src/features/market-backroll/backroll.ts": {"features/governance.md"},
}


class RepositoryMap(unittest.TestCase):
    """The real feature map selects the feature that each implementation module belongs to."""

    def test_an_edit_to_an_implementation_module_selects_its_feature(self):
        repo = upkeep.Repo(ROOT)
        features = [p[len(PHEME) + 1:] for p in upkeep.markdown_files(repo, f"{PHEME}/features")
                    if not p.endswith("README.md")]
        cited = {f: upkeep.citations(repo, f"{PHEME}/{f}")[0] for f in features}
        for path, expected in MAP_CASES.items():
            with self.subTest(path=path):
                self.assertIn(path, repo.files(), "moved? cite its new path and update this case")
                touched = upkeep.rows_touched(cited, [upkeep.Change("M", path, path)])
                self.assertLessEqual(expected, set(touched))


class ClaudeCodeDiscovery(unittest.TestCase):
    def test_each_shared_skill_has_a_regular_claude_code_entry_point(self):
        listing = subprocess.run(["git", "-C", str(ROOT), "ls-files", "--stage", ".claude/skills"],
                                 check=True, capture_output=True, text=True).stdout
        modes = {path: entry.split()[0] for entry, path in
                 (line.split("\t") for line in listing.splitlines())}
        shared = sorted((ROOT / ".agents/skills").glob("*/SKILL.md"))
        # Without symlink support, Git checks out a mode 120000 entry as a text file.
        self.assertEqual(modes, {f".claude/skills/{s.parent.name}/SKILL.md": "100644" for s in shared})
        for skill in shared:
            with self.subTest(skill=skill.parent.name):
                entry = ROOT / ".claude/skills" / skill.parent.name / "SKILL.md"
                _, frontmatter, body = entry.read_text(encoding="utf-8").split("---\n", 2)
                self.assertEqual(frontmatter, skill.read_text(encoding="utf-8").split("---\n", 2)[1])
                target = body.split("`")[1].replace("${CLAUDE_SKILL_DIR}", str(entry.parent))
                self.assertEqual(Path(target).resolve(), skill.resolve())


if __name__ == "__main__":
    unittest.main()

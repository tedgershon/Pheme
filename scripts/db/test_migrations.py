"""Exercise a fresh Supabase bootstrap on an isolated local project.

Requires Docker, Python 3.12+, and `npm ci` at the repository root. Never reads
application .env files or accepts a remote database URL. The only reset target
is the harness-owned project `pheme-migrations` in `.migration-test/`. The run
claims that project first (stack_lock.py) and stops, changing nothing, while
another worktree's harness or a browser run holds it.

Runs every SQL file under supabase/tests (see FIXTURES and UPGRADE_SCRIPTS for
the only exceptions) and refuses optimized Python, which would drop the checks.
With --cleanup, a pass deletes the project before releasing the claim, unless
it already existed when the run claimed it.
"""

import argparse
import ast
import re
import shutil
import subprocess
import sys
import tomllib
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import stack_lock
from governance_concurrency import verify as verify_governance_concurrency
from settlement_replay import verify as verify_settlement_replay
from verify_stack import VerifyStackError, project_resources

ROOT = Path(__file__).resolve().parents[2]
WORK = ROOT / ".migration-test"
PROJECT = "pheme-migrations"
CONTAINER = f"supabase_db_{PROJECT}"
CLI = ROOT / "node_modules/supabase/bin/supabase"
if not CLI.exists():
    CLI = CLI.with_suffix(".exe")
MIGRATIONS = sorted((ROOT / "supabase/migrations").glob("*.sql"))
TESTS = ROOT / "supabase/tests"
# Every SQL file under TESTS is a standalone test, run on the fully migrated
# database, unless it is named here by its path relative to TESTS.
# Include-only: reached through \ir from a test, never run on its own.
FIXTURES = {"governance_fixture.sql"}
# Needs a partly migrated schema, so an upgrade check must run it with
# run_sql_test(). None today: the upgrade checks below are all Python.
UPGRADE_SCRIPTS: set[str] = set()
# Every file read_sql() has expanded to send to PostgreSQL.
SENT: set[Path] = set()


def output(result, fail):
    if fail:
        if result.returncode == 0:
            raise AssertionError("Expected command to fail")
        return result.stderr
    if result.returncode:
        raise RuntimeError(result.stdout + result.stderr)
    return result.stdout.strip()


def cli(*args, fail=False):
    return output(lease.run([str(CLI), *args, "--workdir", str(WORK)], text=True,
                            encoding="utf-8", capture_output=True, cwd=ROOT), fail)


def psql_args():
    # Read CONTAINER on each call: the stack-claim tests point it at a stand-in.
    return ["docker", "exec", "-i", CONTAINER, "psql", "-X", "-qAt", "-U", "postgres", "-d", "postgres"]


def psql_result(sql, *, timeout=None):
    return lease.run([*psql_args(), "-v", "ON_ERROR_STOP=1"], input=sql, text=True, encoding="utf-8",
                     capture_output=True, cwd=ROOT, timeout=timeout)


def psql(sql, *, fail=False, timeout=None):
    return output(psql_result(sql, timeout=timeout), fail)


def psql_session():
    """An open psql session fed line by line, under the same claim guard as psql().

    Errors do not end it, so a failed statement leaves its transaction to roll back.
    """
    psql("SELECT 1")  # refuses to start once the claim is lost
    options = "-c statement_timeout=60s -c idle_in_transaction_session_timeout=120s"
    base = psql_args()
    args = [*base[:3], "-e", f"PGOPTIONS={options}", *base[3:]]
    return subprocess.Popen(lease.guarded_exec(args), stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                            stderr=subprocess.PIPE, text=True, encoding="utf-8", cwd=ROOT)


def read_sql(path):
    """Expand psql relative includes so the same scripts work over docker stdin."""
    path = ROOT / path
    SENT.add(path.resolve())
    return re.sub(
        r"^\\ir (.+)$",
        lambda m: read_sql(path.parent / m[1]),
        path.read_text(encoding="utf-8"),
        flags=re.MULTILINE,
    )


def sql_files():
    """Every SQL file under TESTS, in the same order on every platform."""
    return sorted(
        path.relative_to(TESTS).as_posix()
        for path in TESTS.rglob("*")
        if path.suffix.lower() == ".sql"
    )


def standalone_sql_tests():
    return [name for name in sql_files() if name not in FIXTURES | UPGRADE_SCRIPTS]


def run_sql_test(name):
    try:
        psql(read_sql(TESTS / name))
    except RuntimeError as error:
        raise RuntimeError(f"supabase/tests/{name} failed:\n{error}") from None
    print(f"  passed supabase/tests/{name}", flush=True)


def report_sql_tests():
    """Refuse to pass while any SQL file was never sent to the database."""
    files = sql_files()
    unsent = [name for name in files if (TESTS / name).resolve() not in SENT]
    if unsent:
        raise SystemExit(f"SQL files under supabase/tests never ran: {', '.join(unsent)}")
    print(
        f"SQL files: {len(files)} of {len(files)} executed "
        f"({len(standalone_sql_tests())} standalone, {len(FIXTURES)} include-only, "
        f"{len(UPGRADE_SCRIPTS)} upgrade-specific).",
        flush=True,
    )


def reset(files):
    folder = WORK / "supabase/migrations"
    folder.mkdir(parents=True, exist_ok=True)
    # Delete only SQL copies owned by this harness, never application migrations.
    for path in folder.glob("*.sql"):
        path.unlink()
    for path in files:
        shutil.copyfile(path, folder / path.name)
    cli("db", "reset", "--local")


def verify():
    verify_governance_concurrency(psql, read_sql)
    # Each test rolls its fixtures back, so they run in name order.
    for name in standalone_sql_tests():
        run_sql_test(name)
    # Check every literal app RPC exists in the database, including service calls.
    rpc_names = set()
    for path in (ROOT / "backend").rglob("*.py"):
        rpc_names.update(
            re.findall(r'\.rpc\(\s*[\'"]([^\'"]+)', path.read_text(encoding="utf-8"))
        )
    actual = set(
        psql(
            "SELECT proname FROM pg_proc WHERE pronamespace = 'public'::regnamespace"
        ).splitlines()
    )
    assert rpc_names <= actual, f"Missing app RPCs: {rpc_names - actual}"
    versions = psql(
        "SELECT version FROM supabase_migrations.schema_migrations ORDER BY version"
    ).splitlines()
    assert versions == [path.name[:14] for path in MIGRATIONS], versions
    # Concurrent sessions exercise the capped function and its unique-index backstop.
    user = "40000000-0000-0000-0000-000000000001"
    psql(
        f"INSERT INTO auth.users (id, email) VALUES ('{user}', 'race@andrew.cmu.edu');"
    )

    def claim(_):
        result = psql_result(f"SELECT claim_daily_tartan_coins('{user}');")
        if result.returncode:
            assert "Already claimed today" in result.stderr, result.stderr
        return result.returncode == 0

    with ThreadPoolExecutor(max_workers=6) as pool:
        assert sum(pool.map(claim, range(6))) == 1
    assert psql(f"SELECT tartan_coin_balance FROM profiles WHERE id = '{user}'") == "2000"
    assert (
        psql(
            f"SELECT count(*) FROM transactions WHERE user_id = '{user}' AND transaction_type = 'daily_claim'"
        )
        == "1"
    )
    print(
        "  app RPCs, ledger, RLS, notifications and concurrent claims passed",
        flush=True,
    )


def verify_concurrent_check_ins():
    """Overlapping visits count once, for a new streak and for an extended one."""
    user = "40000000-0000-0000-0000-000000000002"
    psql(f"INSERT INTO auth.users (id, email) VALUES ('{user}', 'checkin@andrew.cmu.edu');")

    def visit(_):
        # Hold the row lock briefly so the sessions really overlap.
        psql(f"BEGIN; SELECT record_login_check_in('{user}'); SELECT pg_sleep(0.2); COMMIT;")

    state = (
        "SELECT current_streak || '/' || longest_streak FROM private.login_streaks "
        f"WHERE user_id = '{user}'"
    )
    with ThreadPoolExecutor(max_workers=6) as pool:
        list(pool.map(visit, range(6)))
        assert psql(state) == "1/1"
        psql(f"""UPDATE private.login_streaks
            SET last_active_date = (now() AT TIME ZONE 'America/New_York')::date - 1
            WHERE user_id = '{user}';""")
        list(pool.map(visit, range(6)))
        assert psql(state) == "2/2"
    psql(f"DELETE FROM transactions WHERE user_id = '{user}'; DELETE FROM auth.users WHERE id = '{user}';")
    print("  concurrent login check-ins passed", flush=True)


def verify_market_slug_reservations():
    """Market slugs never take /markets/create or a topic filter's segment."""
    # The topic segment is the category lowercased with hyphens for spaces, as in
    # frontend/src/lib/filter-paths.ts. "All" gives the explicit All segment.
    segments = {"create", *(name.lower().replace(" ", "-") for name in api_categories())}
    for segment in sorted(segments):
        reserved = psql(f"SELECT private.market_slug_reserved('{segment}')")
        assert reserved == "t", f"/markets/{segment} is not reserved from market slugs"
    print("  market slug reservations match the categories passed", flush=True)


def verify_concurrent_market_slugs():
    """Overlapping inserts of one title each get their own slug."""
    creator = "d2000000-0000-0000-0000-000000000001"
    psql(f"INSERT INTO auth.users (id, email) VALUES ('{creator}', 'slugrace@andrew.cmu.edu');")

    def create(_):
        # Keep the transaction open briefly so the sessions really overlap.
        output = psql(f"""BEGIN;
            INSERT INTO markets
                (title, description, creator_id, close_at, resolution_criteria, status, market_type)
            VALUES ('Slug race!', 'Fixture', '{creator}', now() + interval '1 day', 'Fixture',
                    'open', 'binary')
            RETURNING slug;
            SELECT pg_sleep(0.2);
            COMMIT;""")
        return output.splitlines()[0]

    with ThreadPoolExecutor(max_workers=6) as pool:
        slugs = sorted(pool.map(create, range(6)))
    assert slugs == sorted(["slug-race", *(f"slug-race-{n}" for n in range(2, 7))]), slugs
    psql(f"""DELETE FROM markets WHERE creator_id = '{creator}';
        DELETE FROM transactions WHERE user_id = '{creator}';
        DELETE FROM auth.users WHERE id = '{creator}';""")
    print("  concurrent market slugs passed", flush=True)


def api_categories():
    """Read MARKET_CATEGORIES without importing the backend or its dependencies."""
    source = (ROOT / "backend/schemas/market.py").read_text(encoding="utf-8")
    for node in ast.parse(source).body:
        if isinstance(node, ast.Assign) and any(
            getattr(target, "id", None) == "MARKET_CATEGORIES" for target in node.targets
        ):
            return set(ast.literal_eval(node.value))
    raise AssertionError("MARKET_CATEGORIES not found in backend/schemas/market.py")


def verify_category_constraint():
    """The database accepts exactly the categories the API accepts."""
    definition = psql(
        "SELECT pg_get_constraintdef(oid) FROM pg_constraint "
        "WHERE conname = 'markets_categories_check'"
    )
    listed = re.search(r"categories <@ ARRAY\[(.*?)\]", definition)
    assert listed, definition
    database = set(re.findall(r"'([^']*)'::text", listed[1]))
    api = api_categories()
    assert database == api, f"Category lists differ: database {database}, API {api}"


def categories_literal(categories):
    quoted = ",".join("'" + name.replace("'", "''") + "'" for name in categories)
    return f"ARRAY[{quoted}]::text[]"


def verify_category_upgrade():
    """Existing values move into the list column and invalid lists are refused."""
    upgrade = next(
        path for path in MIGRATIONS if path.name.endswith("_market_categories.sql")
    )
    reset(MIGRATIONS[: MIGRATIONS.index(upgrade)])
    creator = "81000000-0000-0000-0000-000000000001"
    admin = "81000000-0000-0000-0000-000000000002"
    cases = [
        # (single value before, status, categories after)
        ("Tech", "open", "Tech"),
        ("  campus   LIFE ", "pending_review", "Campus Life"),
        ("sports & clubs", "resolved", "Sports & Clubs"),
        ("General", "resolved", "All"),
        ("Sports", "resolved", "All"),
        ("", "closed", "All"),
        ("O'Brien Hall", "denied", "All"),
    ]
    psql(f"""INSERT INTO auth.users (id, email) VALUES
        ('{creator}', 'category@andrew.cmu.edu'), ('{admin}', 'categoryadmin@andrew.cmu.edu');
        UPDATE profiles SET role = 'admin' WHERE id = '{admin}';""")
    for index, (before, status, _) in enumerate(cases):
        quoted = before.replace("'", "''")
        psql(f"""INSERT INTO markets
            (title, description, creator_id, close_at, resolution_criteria, status, market_type, category)
            VALUES ('{index}', 'Fixture', '{creator}', now() + interval '1 day', 'Fixture',
                    '{status}', 'binary', '{quoted}');""")
    shutil.copyfile(upgrade, WORK / "supabase/migrations" / upgrade.name)
    cli("migration", "up", "--local")
    rows = "SELECT array_to_string(categories, '|') || ':' || category FROM markets"
    actual = psql(f"{rows} ORDER BY title::int").splitlines()
    assert actual == [f"{after}:{after}" for _, _, after in cases], actual

    # Exercise the current constraint on top of the previously shipped schema.
    for migration in MIGRATIONS[MIGRATIONS.index(upgrade) + 1:]:
        shutil.copyfile(migration, WORK / "supabase/migrations" / migration.name)
    cli("migration", "up", "--local")

    topics = sorted(api_categories() - {"All"})
    update = "UPDATE markets SET categories = {} WHERE title = '0'"
    for invalid in (
        [],
        ["Other"],
        ["tech"],
        ["All", "Buggy"],
        *([name, name] for name in ["All", *topics]),
    ):
        error = psql(update.format(categories_literal(invalid)), fail=True)
        assert "markets_categories_check" in error, (invalid, error)
    for invalid in (
        "ARRAY['Buggy', NULL]",
        "ARRAY[ARRAY['Buggy'], ARRAY['Clubs']]",
        "'[0:0]={Buggy}'::text[]",  # categories[1] would be null
        "'[0:1]={Buggy,Clubs}'::text[]",  # categories[1] would be the second value
    ):
        error = psql(update.format(invalid), fail=True)
        assert "markets_categories_check" in error, (invalid, error)
    error = psql(update.format("NULL"), fail=True)
    assert "not-null" in error, error
    psql(update.format(categories_literal(topics)))
    for name in sorted(api_categories()):
        psql(update.format(categories_literal([name])))

    # The column defaults to All, and the single value cannot be written.
    psql(f"""INSERT INTO markets
        (title, description, creator_id, close_at, resolution_criteria, status, market_type)
        VALUES ('100', 'Fixture', '{creator}', now() + interval '1 day', 'Fixture',
                'pending_review', 'binary');""")
    assert psql(f"{rows} WHERE title = '100'") == "All:All"
    psql("UPDATE markets SET category = 'Buggy' WHERE title = '100'", fail=True)

    # Review edits replace the list; omitting it keeps the list.
    def review(title, edits):
        psql(f"""SELECT review_market(id, '{admin}', 'approve', NULL, '{edits}')
            FROM markets WHERE title = '{title}';""")

    review("100", '{"categories": ["Clubs", "Buggy"]}')
    assert psql(f"{rows} WHERE title = '100'") == "Clubs|Buggy:Clubs"
    review("1", "{}")
    assert psql(f"{rows} WHERE title = '1'") == "All:All"

    # The admin notification names every category.
    psql(f"""UPDATE markets SET categories = ARRAY['Buggy', 'Clubs'] WHERE title = '100';
        SELECT set_config('request.jwt.claims', '{{"sub":"{creator}","role":"authenticated"}}', false),
               set_config('request.jwt.claim.sub', '{creator}', false);
        SELECT notify_admins_market_submitted(id) FROM markets WHERE title = '100';""")
    body = psql(f"SELECT body FROM notifications WHERE user_id = '{admin}' AND type = 'market_submitted'")
    assert "Category: Buggy, Clubs" in body, body
    print("  category constraint, existing-row mapping and review edits passed", flush=True)


def verify_badge_rename_upgrade():
    """Earned and equipped badges keep their IDs and show the CMU names."""
    upgrade = next(
        path for path in MIGRATIONS if path.name.endswith("_cmu_badge_names.sql")
    )
    reset(MIGRATIONS[: MIGRATIONS.index(upgrade)])
    user = "82000000-0000-0000-0000-000000000001"
    catalog = (
        "SELECT string_agg(concat_ws(':', id, track, tier, threshold, color, description), '|'"
        " ORDER BY track, tier) FROM badge_definitions"
    )
    names = "SELECT string_agg(name, '|' ORDER BY tier) FROM badge_definitions WHERE track = '{}'"
    assert psql(names.format("architect")) == (
        "Market Maker|Question Crafter|Trend Setter|Market Maven|Architect"
    )
    assert psql(names.format("whale")) == "Small Fish|Dolphin|Shark|Orca|Whale"
    before = psql(catalog)
    # An existing user who earned and equipped Architect tier 3 and Whale tier 3.
    psql(f"""INSERT INTO auth.users (id, email) VALUES ('{user}', 'badges@andrew.cmu.edu');
        INSERT INTO user_badges (user_id, badge_id, track, tier)
            SELECT '{user}', id, track, tier FROM badge_definitions
            WHERE (track, tier) IN (('architect', 3), ('whale', 3));
        UPDATE profiles SET equipped_badges = (
            SELECT jsonb_object_agg(track, badge_id) FROM user_badges WHERE user_id = '{user}')
            WHERE id = '{user}';""")
    equipped = (
        "SELECT string_agg(e.key || ':' || b.tier || ':' || b.name, '|' ORDER BY e.key)"
        " FROM profiles p CROSS JOIN LATERAL jsonb_each_text(p.equipped_badges) e"
        " JOIN badge_definitions b ON b.id = e.value::uuid"
        f" WHERE p.id = '{user}'"
    )
    earned = (
        "SELECT string_agg(u.track || ':' || u.tier || ':' || b.name, '|' ORDER BY u.track)"
        f" FROM user_badges u JOIN badge_definitions b ON b.id = u.badge_id WHERE u.user_id = '{user}'"
    )
    assert psql(equipped) == "architect:3:Trend Setter|whale:3:Shark", psql(equipped)

    for migration in MIGRATIONS[MIGRATIONS.index(upgrade):]:
        shutil.copyfile(migration, WORK / "supabase/migrations" / migration.name)
    cli("migration", "up", "--local")

    assert psql(catalog) == before, "badge IDs, thresholds, colors or descriptions changed"
    assert psql(equipped) == "architect:3:Booth Builder|whale:3:Dolphin", psql(equipped)
    assert psql(earned) == "architect:3:Booth Builder|whale:3:Dolphin", psql(earned)
    for track, expected in (
        ("steel_baron", "Mill Apprentice|Steelworker|Mill Foreman|Mill Owner|Andrew Carnegie"),
        ("oracle", "Lucky Guess|Sharp Eye|Fortune Teller|Clairvoyant|Kenneth C. Griffin"),
        ("architect", "Market Maker|Fence Painter|Booth Builder|Trend Setter|Market Maven"),
        ("degen", "Casual Better|Regular|Enthusiast|Addicted|Degen"),
        ("whale", "Small Fish|Koi|Dolphin|Orca|Donner Whale"),
    ):
        assert psql(names.format(track)) == expected, (track, psql(names.format(track)))

    # Later awards use the same rules and announce the new name.
    psql(f"UPDATE profiles SET tartan_coin_balance = 50000 WHERE id = '{user}';")
    awarded = psql(f"SELECT check_and_award_badges('{user}')")
    assert '"name": "Andrew Carnegie"' in awarded and '"tier": 5' in awarded, awarded
    body = psql(f"SELECT body FROM notifications WHERE user_id = '{user}' AND type = 'badge_earned'")
    assert body == "You earned Andrew Carnegie (tier 5).", body
    assert psql(equipped) == "architect:3:Booth Builder|whale:3:Dolphin", psql(equipped)
    psql(f"""DELETE FROM notifications WHERE user_id = '{user}';
        DELETE FROM transactions WHERE user_id = '{user}';
        DELETE FROM auth.users WHERE id = '{user}';""")
    print("  CMU badge names for existing earned and equipped badges passed", flush=True)


def verify_market_slug_upgrade():
    """Existing markets get unique slugs, oldest first, and new ones continue the numbering."""
    upgrade = next(path for path in MIGRATIONS if path.name.endswith("_market_slugs.sql"))
    reset(MIGRATIONS[: MIGRATIONS.index(upgrade)])
    creator = "d3000000-0000-0000-0000-000000000001"
    psql(f"INSERT INTO auth.users (id, email) VALUES ('{creator}', 'slugupgrade@andrew.cmu.edu');")
    # (title, status, days since creation, slug after the upgrade), inserted in
    # this order, which is not the order of creation.
    cases = [
        ("Will CMU win Homecoming?", "open", 1, "will-cmu-win-homecoming-2"),
        ("Will CMU win homecoming", "resolved", 5, "will-cmu-win-homecoming"),
        ("Sports", "denied", 4, "sports-2"),
        ("???", "pending_review", 3, "market"),
        ("¿¿¿", "closed", 2, "market-2"),
    ]
    for title, status, days, _ in cases:
        psql(f"""INSERT INTO markets
            (title, description, creator_id, created_at, close_at, resolution_criteria, status, market_type)
            VALUES ('{title}', 'Fixture', '{creator}', now() - interval '{days} days',
                    now() + interval '1 day', 'Fixture', '{status}', 'binary');""")
    for migration in MIGRATIONS[MIGRATIONS.index(upgrade):]:
        shutil.copyfile(migration, WORK / "supabase/migrations" / migration.name)
    cli("migration", "up", "--local")

    slug = "SELECT slug FROM markets WHERE title = '{}'"
    for title, _, _, expected in cases:
        assert psql(slug.format(title)) == expected, (title, psql(slug.format(title)))
    psql(f"""INSERT INTO markets
        (title, description, creator_id, close_at, resolution_criteria, status, market_type)
        VALUES ('will cmu win homecoming', 'Fixture', '{creator}', now() + interval '1 day',
                'Fixture', 'pending_review', 'binary');""")
    assert psql(slug.format("will cmu win homecoming")) == "will-cmu-win-homecoming-3"
    psql(f"""DELETE FROM markets WHERE creator_id = '{creator}';
        DELETE FROM transactions WHERE user_id = '{creator}';
        DELETE FROM auth.users WHERE id = '{creator}';""")
    print("  market slug backfill for existing markets passed", flush=True)


# The 20 slugs approved in #162 for the longest titles of the December 2
# catalog. Some titles use the typographic apostrophe, as a creator might.
APPROVED_SLUGS = [
    ("Will AB’s Carnival 2027 concert headliner have a Billboard Hot 100 top-10 hit?", "ab-carnival-2027-headliner-hot-100-top-10"),
    ("Will a self-driving Robobuggy roll the course in under 3:30 at Raceday 2027?", "robobuggy-under-3m30s-raceday-2027"),
    ("Will a robot make it through all 14 gates of the Mobot slalom outside Wean?", "mobot-slalom-clear-all-14-gates"),
    ("Will No. 6 CMU volleyball beat Batten in Wednesday's national quarterfinal?", "cmu-volleyball-beat-batten-national-quarterfinal"),
    ("Will CMU volleyball win the national championship in Pittsburgh this week?", "cmu-volleyball-win-national-title-pittsburgh"),
    ("Will Apex, fastest at Mini Raceday, make the men's final at Raceday 2027?", "apex-make-mens-final-raceday-2027"),
    ("Will CMU men's soccer beat SUNY Cortland in Friday's national semifinal?", "cmu-mens-soccer-beat-cortland-national-semi"),
    ("Will CMU’s December hazing report name a new fraternity or sorority?", "cmu-dec-hazing-report-name-new-greek-chapter"),
    ("Will a fraternity or sorority booth win Overall at Carnival 2026?", "greek-booth-win-overall-carnival-2026"),
    ("Will a fraternity or sorority booth win Overall at Carnival 2027?", "greek-booth-win-overall-carnival-2027"),
    ("Will CMU men's soccer beat Bowdoin to reach its first Final Four?", "cmu-mens-soccer-beat-bowdoin-first-final-four"),
    ("Will the All Gender Buggy record of 2:25.62 fall at Raceday 2027?", "all-gender-buggy-record-fall-raceday-2027"),
    ("Will CMU men's cross country crack the top 15 at NCAA nationals?", "cmu-mens-xc-top-15-ncaa-nationals"),
    ("Will SigEp repeat as fraternity Booth champion at Carnival 2027?", "sigep-repeat-fraternity-booth-champ-2027"),
    ("Will the Greek Quad start housing non-Greek students in 2028–29?", "greek-quad-house-non-greek-students-2028-29"),
    ("Will CMU women's cross country finish top 10 at NCAA nationals?", "cmu-womens-xc-top-10-ncaa-nationals"),
    ("Will No. 6 CMU volleyball beat No. 3 Ithaca on its home court?", "cmu-volleyball-beat-ithaca"),
    ("Will Greek Sing raise $30,000 for Cancer Bridges this spring?", "greek-sing-raise-30k-for-cancer-bridges-spring"),
    ("Will TartanHacks 2027 top last year's 242 submitted projects?", "tartanhacks-2027-over-242-projects"),
    ("Will Delta Gamma take first place at this fall's Greek Sing?", "delta-gamma-win-fall-greek-sing"),
]


def verify_concise_market_slug_upgrade():
    """Every existing market gets its approved or shortened slug and keeps its data."""
    upgrade = next(path for path in MIGRATIONS if path.name.endswith("_concise_market_slugs.sql"))
    reset(MIGRATIONS[: MIGRATIONS.index(upgrade)])
    creator = "d4000000-0000-0000-0000-000000000001"
    bettor = "d4000000-0000-0000-0000-000000000002"
    psql(f"""INSERT INTO auth.users (id, email) VALUES
        ('{creator}', 'conciseslugs@andrew.cmu.edu'), ('{bettor}', 'conciseslugbets@andrew.cmu.edu');""")
    statuses = ["open", "resolved", "closed", "pending_resolution", "disputed", "admin_review",
                "pending_review", "denied"]
    first_id = "d4000001-0000-0000-0000-000000000001"
    former_placeholder = "slug-pending-" + first_id.replace("-", "")
    # (title, slug after the upgrade), oldest first.
    cases = [
        # Created before the approved market whose slug it holds as a short title.
        ("Greek booth win Overall Carnival 2026", "greek-booth-win-overall-carnival-2026-2"),
        *APPROVED_SLUGS,
        # A repeated approved title: the newer market follows the general rule.
        ("Will No. 6 CMU volleyball beat No. 3 Ithaca on its home court?",
         "cmu-volleyball-beat-ithaca-home-court"),
        # Short titles keep their slugs.
        ("Will CMU win Homecoming?", "will-cmu-win-homecoming"),
        ("Will Pike rejoin the Greek Quad for 2028–29?", "will-pike-rejoin-the-greek-quad-for-2028-29"),
        ("Sports", "sports-2"),
        # Other long titles follow the general rule; differing filler collides.
        ("Will CMU men's soccer win the national championship?", "cmu-mens-soccer-win-national-title"),
        ("Will the Tartans beat WashU at home again on Jan. 31?", "tartans-beat-washu-home-again-jan-31"),
        ("Will CMU name its 2027 Commencement speaker before April 1?",
         "cmu-name-2027-commencement-speaker-before-apr-1"),
        ("Will CMU name the 2027 Commencement speaker before April 1?",
         "cmu-name-2027-commencement-speaker-before-apr-1-2"),
        # The general rule gives a slug that an approved market already holds.
        ("Will a fraternity or sorority booth win Overall at the Carnival 2027?",
         "greek-booth-win-overall-carnival-2027-2"),
        # A real title can own the temporary slug formerly used for the first row.
        (former_placeholder, former_placeholder),
    ]
    count = len(cases)
    values = []
    for index, (title, _) in enumerate(cases):
        quoted = title.replace("'", "''")
        market_id = f"'{first_id}'" if index == 0 else "DEFAULT"
        values.append(f"""({market_id}, '{quoted}', 'Fixture', '{creator}', now() - interval '{count - index} hours',
                          now() + interval '1 day', 'Fixture', '{statuses[index % len(statuses)]}', 'binary')""")
    psql("INSERT INTO markets (id, title, description, creator_id, created_at, close_at,"
         " resolution_criteria, status, market_type) VALUES " + ",\n".join(values))
    psql(f"""INSERT INTO bets (user_id, market_id, side, amount)
            SELECT '{bettor}', id, 'YES', 10 FROM markets WHERE creator_id = '{creator}';
        INSERT INTO notifications (user_id, type, title, body, metadata)
            SELECT '{bettor}', 'system', 'Fixture', 'Fixture', jsonb_build_object('market_id', id)
            FROM markets WHERE creator_id = '{creator}';""")
    markets = (
        "SELECT string_agg(concat_ws(':', m.id, m.status,"
        " (SELECT count(*) FROM bets b WHERE b.market_id = m.id),"
        " (SELECT count(*) FROM notifications n WHERE n.market_id = m.id)), '|'"
        " ORDER BY m.created_at) FROM markets m"
    )
    before = psql(markets)
    for migration in MIGRATIONS[MIGRATIONS.index(upgrade):]:
        shutil.copyfile(migration, WORK / "supabase/migrations" / migration.name)
    cli("migration", "up", "--local")

    assert psql(markets) == before, "market IDs, statuses, bets or notifications changed"
    actual = psql("SELECT slug FROM markets ORDER BY created_at").splitlines()
    assert actual == [slug for _, slug in cases], [
        (title, want, got) for (title, want), got in zip(cases, actual) if want != got
    ]
    # Slugs stay fixed again, and a title edit keeps the new slug.
    error = psql("UPDATE markets SET slug = 'renamed' WHERE slug = 'cmu-volleyball-beat-ithaca'",
                 fail=True)
    assert "Market slug is fixed after creation" in error, error
    psql("UPDATE markets SET title = 'Retitled' WHERE slug = 'mobot-slalom-clear-all-14-gates'")
    assert psql("SELECT slug FROM markets WHERE title = 'Retitled'") == "mobot-slalom-clear-all-14-gates"
    # New markets are numbered after the reassigned ones.
    psql(f"""INSERT INTO markets
        (title, description, creator_id, close_at, resolution_criteria, status, market_type)
        VALUES ('Will the fraternity or sorority booth win Overall at Carnival 2026?', 'Fixture',
                '{creator}', now() + interval '1 day', 'Fixture', 'pending_review', 'binary');""")
    assert psql("SELECT slug FROM markets WHERE created_at = (SELECT max(created_at) FROM markets)") == (
        "greek-booth-win-overall-carnival-2026-3"
    )
    psql(f"""DELETE FROM notifications WHERE user_id = '{bettor}';
        DELETE FROM bets WHERE user_id = '{bettor}';
        DELETE FROM markets WHERE creator_id = '{creator}';
        DELETE FROM transactions WHERE user_id IN ('{creator}', '{bettor}');
        DELETE FROM auth.users WHERE id IN ('{creator}', '{bettor}');""")
    print("  concise slugs for existing markets passed", flush=True)


def verify_private_andrew_id_upgrade():
    """Legacy names that expose the Andrew ID are cleared; every account gets a username."""
    upgrade = next(path for path in MIGRATIONS if path.name.endswith("_private_andrew_ids.sql"))
    reset(MIGRATIONS[: MIGRATIONS.index(upgrade)])
    # (email, metadata, display name before the upgrade or None for the trigger's
    # default, display name after the upgrade or None for unset)
    cases = [
        ("legacyprefix@andrew.cmu.edu", "{}", None, None),
        ("legacyupper@andrew.cmu.edu", "{}", " LegacyUpper ", None),
        ("legacycustomid@andrew.cmu.edu", '{"andrew_id": "customid"}', "customid", None),
        ("legacyemail@andrew.cmu.edu", '{"andrew_id": "otherid"}', "legacyemail", None),
        ("legacyblank@andrew.cmu.edu", "{}", "   ", None),
        ("legacygoogle@andrew.cmu.edu", '{"full_name": "Google Name"}', None, "Google Name"),
        ("legacychosen@andrew.cmu.edu", "{}", " Tartan Fan", "Tartan Fan"),
        ("legacytwin@andrew.cmu.edu", "{}", "Tartan Fan", "Tartan Fan"),
    ]
    ids = [f"d5000000-0000-0000-0000-{index:012d}" for index in range(1, len(cases) + 1)]
    for user, (email, metadata, chosen, _) in zip(ids, cases):
        psql(f"""INSERT INTO auth.users (id, email, raw_user_meta_data)
            VALUES ('{user}', '{email}', '{metadata}');""")
        if chosen is not None:
            psql(f"UPDATE profiles SET display_name = '{chosen}' WHERE id = '{user}';")
    names = (
        "SELECT string_agg(coalesce(display_name, '<unset>'), '|' ORDER BY id) FROM profiles"
        " WHERE id::text LIKE 'd5000000-%'"
    )
    assert psql(names) == (
        "legacyprefix| LegacyUpper |customid|legacyemail|   |Google Name| Tartan Fan|Tartan Fan"
    ), psql(names)
    andrew_ids = "SELECT string_agg(andrew_id, '|' ORDER BY id) FROM profiles WHERE id::text LIKE 'd5000000-%'"
    before = psql(andrew_ids)
    for migration in MIGRATIONS[MIGRATIONS.index(upgrade):]:
        shutil.copyfile(migration, WORK / "supabase/migrations" / migration.name)
    cli("migration", "up", "--local")

    assert psql(names) == "|".join(after or "<unset>" for *_, after in cases), psql(names)
    assert psql(andrew_ids) == before
    # Distinct neutral usernames, oldest account first, and no setup step for
    # accounts that already existed.
    usernames = psql(
        "SELECT string_agg(username || ':' || (username_confirmed_at IS NOT NULL), '|' ORDER BY created_at, id)"
        " FROM profiles WHERE id::text LIKE 'd5000000-%'"
    ).split("|")
    assert [entry.split(":")[1] for entry in usernames] == ["true"] * len(cases), usernames
    numbers = [int(entry.split(":")[0].removeprefix("user")) for entry in usernames]
    assert numbers == sorted(set(numbers)), usernames
    psql(f"""DELETE FROM transactions WHERE user_id::text LIKE 'd5000000-%';
        DELETE FROM auth.users WHERE id IN ({", ".join(f"'{user}'" for user in ids)});""")
    print("  legacy display names cleared and usernames backfilled passed", flush=True)


def verify_concurrent_usernames():
    """Signups racing for suggestions get distinct names; one claimant wins a name."""
    users = [f"d6000000-0000-0000-0000-{index:012d}" for index in range(1, 9)]

    def sign_up(user):
        # Keep the transaction open briefly so the sessions really overlap.
        psql(f"""BEGIN;
            INSERT INTO auth.users (id, email) VALUES ('{user}', 'race{user[-2:]}@andrew.cmu.edu');
            SELECT pg_sleep(0.2);
            COMMIT;""")

    with ThreadPoolExecutor(max_workers=8) as pool:
        list(pool.map(sign_up, users))
    assert psql(
        "SELECT count(DISTINCT username) FROM profiles WHERE id::text LIKE 'd6000000-%'"
    ) == str(len(users))

    def claim(user):
        result = psql_result(f"""BEGIN;
                UPDATE profiles SET username = 'racedname', username_confirmed_at = now()
                WHERE id = '{user}';
                SELECT pg_sleep(0.2);
                COMMIT;""")
        if result.returncode:
            assert "profiles_username_key" in result.stderr, result.stderr
        return result.returncode == 0

    with ThreadPoolExecutor(max_workers=8) as pool:
        assert sum(pool.map(claim, users)) == 1
    assert psql("SELECT count(*) FROM profiles WHERE username = 'racedname'") == "1"
    psql(f"""DELETE FROM transactions WHERE user_id::text LIKE 'd6000000-%';
        DELETE FROM auth.users WHERE id IN ({", ".join(f"'{user}'" for user in users)});""")
    print("  concurrent signups and username claims passed", flush=True)


def verify_operator_bootstrap():
    target = "80000000-0000-0000-0000-000000000001"
    other = "80000000-0000-0000-0000-000000000002"
    script = read_sql("scripts/db/bootstrap_super_admin.sql")
    psql(f"""INSERT INTO auth.users (id, email) VALUES
        ('{target}', 'bootstrap@andrew.cmu.edu'), ('{other}', 'bootstrapother@andrew.cmu.edu');""")
    error = psql(f"\\set user_id {target}\n" + script, fail=True)
    assert "existing confirmed CMU user" in error, error
    psql(
        f"UPDATE auth.users SET email_confirmed_at = now() WHERE id IN ('{target}', '{other}');"
    )
    psql(f"\\set user_id {target}\n" + script)
    psql(f"\\set user_id {target}\n" + script)
    assert (
        psql(
            f"SELECT role FROM profiles WHERE id = '{target}'"
        )
        == "super_admin"
    )
    error = psql(f"\\set user_id {other}\n" + script, fail=True)
    assert "super-admin already exists" in error, error
    psql(f"""DELETE FROM transactions WHERE user_id IN ('{target}', '{other}');
        DELETE FROM auth.users WHERE id IN ('{target}', '{other}');""")
    # Exact operator approval permits non-CMU bootstrap, but never bypasses confirmation.
    allow = read_sql("scripts/db/allow_signup_email.sql")
    psql("\\set email externaloperator@example.com\n" + allow)
    psql("\\set email externaloperator@example.com\n" + allow)
    psql(
        f"INSERT INTO auth.users (id, email) VALUES ('{target}', 'externaloperator@example.com');"
    )
    error = psql(f"\\set user_id {target}\n" + script, fail=True)
    assert "existing confirmed" in error, error
    psql(f"UPDATE auth.users SET email_confirmed_at = now() WHERE id = '{target}';")
    psql(
        "DELETE FROM private.signup_email_exceptions WHERE email = 'externaloperator@example.com';"
    )
    error = psql(f"\\set user_id {target}\n" + script, fail=True)
    assert "operator-approved" in error, error
    psql("\\set email externaloperator@example.com\n" + allow)
    psql(f"\\set user_id {target}\n" + script)
    psql(f"\\set user_id {target}\n" + script)
    assert psql(f"SELECT role FROM profiles WHERE id = '{target}'") == "super_admin"
    psql(f"""DELETE FROM transactions WHERE user_id = '{target}';
        DELETE FROM auth.users WHERE id = '{target}';
        DELETE FROM private.signup_email_exceptions WHERE email = 'externaloperator@example.com';""")
    print("  explicit super-admin bootstrap and refusal checks passed", flush=True)


lease: stack_lock.StackLease


def main(argv=None):
    global lease
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cleanup", action="store_true",
                        help="after a pass, delete the project unless it existed before this run")
    args = parser.parse_args(argv)
    # -O and PYTHONOPTIMIZE remove assert statements, and with them both the
    # checks and the calls made inside them. Stop before changing anything.
    if not __debug__:
        raise SystemExit("Refusing to verify with optimized Python: unset PYTHONOPTIMIZE and drop -O.")
    if not CLI.exists():
        raise SystemExit("Run npm ci first (allow Supabase's binary-install script).")
    # Every worktree's harness uses this one Docker project, and the browser
    # suite may target it too. Claim it before changing anything, here or in
    # .migration-test/, or stop and change nothing.
    try:
        lease = stack_lock.claim(PROJECT, "the migration harness")
    except stack_lock.ClaimError as error:
        raise SystemExit(str(error)) from None
    with lease:
        existed = docker_resources()
        bootstrap()
        if args.cleanup:
            delete_project(existed)


def docker_resources():
    try:
        return project_resources(PROJECT)
    except VerifyStackError as error:
        raise SystemExit(str(error)) from None


DELETE = (f"python scripts/db/stack_lock.py run --project {PROJECT} -- "
          "node_modules/supabase/bin/supabase stop --workdir .migration-test --no-backup")


def delete_project(existed):
    if existed:
        print(f"{PROJECT} was already there when this run claimed it, so it stays. Another checkout "
              f"may be using it between runs. If you started it, delete it with: {DELETE}", flush=True)
        return
    lease.leave_networks()
    cli("stop", "--no-backup")
    if docker_resources():
        raise SystemExit(f"Teardown incomplete: Docker still has resources of {PROJECT}. "
                         f"Retry the deletion with: {DELETE}")
    print(f"Deleted {PROJECT} and its data.", flush=True)


def disposable_config(source):
    """The harness's config.toml, refused unless it names the disposable project."""
    config = re.sub(r"(?m)^project_id = .*$", f'project_id = "{PROJECT}"', source)
    # Browser OAuth credentials must never be required by the disposable SQL tests.
    config = re.sub(
        r"(\[auth.external.google\]\s*\n)enabled = true",
        r"\1enabled = false",
        config,
    )
    config = re.sub(
        r"(?m)^(port|shadow_port|inspector_port|smtp_port) = (\d+)$",
        lambda m: f"{m[1]} = {int(m[2]) + 10000}",
        config,
    )
    # Parse what the CLI will read: a matching line inside a table, or none at
    # all, does not name the project.
    try:
        project = tomllib.loads(config).get("project_id")
    except tomllib.TOMLDecodeError as error:
        raise SystemExit(f"Refusing to start or reset: config.toml is not valid TOML ({error}).") from None
    if project != PROJECT:
        raise SystemExit(
            f"Refusing to start or reset: config.toml names project {project!r}, not {PROJECT!r}."
        )
    return config


def bootstrap():
    # Older checkouts use the same ports under a different project claim.
    old = stack_lock.docker("ps", "--quiet", "--filter", f"label={stack_lock.PROJECT_LABEL}=pheme-issue36")
    if old.returncode:
        raise SystemExit(f"Cannot check for the previous migration stack: {old.stderr.strip()}")
    if old.stdout.strip():
        raise SystemExit(
            "The previous pheme-issue36 stack still uses the migration ports. "
            "See docs/MIGRATIONS.md for the ownership-aware stop command."
        )
    config = disposable_config((ROOT / "supabase/config.toml").read_text(encoding="utf-8"))
    (WORK / "supabase").mkdir(parents=True, exist_ok=True)
    (WORK / "supabase/config.toml").write_text(config, encoding="utf-8")
    cli(
        "start",
        "--exclude",
        "studio,postgres-meta,edge-runtime,logflare,vector,realtime,imgproxy",
    )
    print("Fresh bootstrap via supabase db reset", flush=True)
    try:
        reset(MIGRATIONS)
    except BaseException:
        print(f"Could not confirm a completed reset of {PROJECT}. Check ownership and follow "
              "docs/MIGRATIONS.md#reproducible-verification before retrying.", file=sys.stderr, flush=True)
        raise
    try:
        verify_fresh_bootstrap()
    except BaseException:
        print(f"{PROJECT} holds this run's state and was kept for inspection "
              f"(docs/MIGRATIONS.md#reproducible-verification). If you started it and no other run "
              f"has reused it, delete it with: {DELETE}",
              file=sys.stderr, flush=True)
        raise


def verify_fresh_bootstrap():
    verify()
    verify_settlement_replay(psql, read_sql, psql_session)
    verify_category_constraint()
    verify_concurrent_check_ins()
    verify_market_slug_reservations()
    verify_concurrent_market_slugs()
    verify_concurrent_usernames()
    verify_operator_bootstrap()
    cli("migration", "up", "--local")  # no pending versions, no replay
    verify_category_upgrade()
    verify_badge_rename_upgrade()
    verify_market_slug_upgrade()
    verify_concise_market_slug_upgrade()
    verify_private_andrew_id_upgrade()
    report_sql_tests()
    print("Fresh bootstrap passed.", flush=True)


if __name__ == "__main__":
    main()

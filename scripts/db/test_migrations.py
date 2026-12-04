"""Exercise a fresh Supabase bootstrap on an isolated local project.

Requires Docker, Python 3.12+, and `npm ci` at the repository root. Never reads
application .env files or accepts a remote database URL. The only reset target
is the harness-owned project `pheme-issue36` in `.migration-test/`.
"""

import ast
import re
import shutil
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from governance_concurrency import verify as verify_governance_concurrency

ROOT = Path(__file__).resolve().parents[2]
WORK = ROOT / ".migration-test"
CONTAINER = "supabase_db_pheme-issue36"
CLI = ROOT / "node_modules/supabase/bin/supabase"
if not CLI.exists():
    CLI = CLI.with_suffix(".exe")
MIGRATIONS = sorted((ROOT / "supabase/migrations").glob("*.sql"))


def run(args, *, sql=None, fail=False):
    result = subprocess.run(
        [str(arg) for arg in args],
        input=sql,
        text=True,
        encoding="utf-8",
        capture_output=True,
        cwd=ROOT,
        check=False,
    )
    if fail:
        if result.returncode == 0:
            raise AssertionError("Expected command to fail")
        return result.stderr
    if result.returncode:
        raise RuntimeError(result.stdout + result.stderr)
    return result.stdout.strip()


def cli(*args, fail=False):
    return run([CLI, *args, "--workdir", WORK], fail=fail)


def psql(sql, *, fail=False):
    return run(
        [
            "docker",
            "exec",
            "-i",
            CONTAINER,
            "psql",
            "-X",
            "-qAt",
            "-U",
            "postgres",
            "-d",
            "postgres",
            "-v",
            "ON_ERROR_STOP=1",
        ],
        sql=sql,
        fail=fail,
    )


def read_sql(path):
    """Expand psql relative includes so the same scripts work over docker stdin."""
    path = ROOT / path
    return re.sub(
        r"^\\ir (.+)$",
        lambda m: read_sql(path.parent / m[1]),
        path.read_text(encoding="utf-8"),
        flags=re.MULTILINE,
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
    for test in sorted((ROOT / 'supabase/tests').glob('governance_*.sql')):
        if test.name != 'governance_fixture.sql':
            psql(read_sql(test))
    psql(read_sql("supabase/tests/application.sql"))
    psql(read_sql("supabase/tests/signup_exceptions.sql"))
    psql(read_sql("supabase/tests/market_privacy.sql"))
    psql(read_sql("supabase/tests/points_leaderboard.sql"))
    psql(read_sql("supabase/tests/top_climbers.sql"))
    psql(read_sql("supabase/tests/login_streaks.sql"))
    psql(read_sql("supabase/tests/win_streaks.sql"))
    psql(read_sql("supabase/tests/market_slugs.sql"))
    psql(read_sql("supabase/tests/review_notifications.sql"))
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
        result = subprocess.run(
            [
                "docker",
                "exec",
                "-i",
                CONTAINER,
                "psql",
                "-X",
                "-qAt",
                "-U",
                "postgres",
                "-v",
                "ON_ERROR_STOP=1",
            ],
            input=f"SELECT claim_daily_tartan_coins('{user}');",
            text=True,
            capture_output=True,
            check=False,
        )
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


def main():
    if not CLI.exists():
        raise SystemExit("Run npm ci first (allow Supabase's binary-install script).")
    config = (ROOT / "supabase/config.toml").read_text(encoding="utf-8")
    config, replaced = re.subn(
        r"(?m)^project_id = .*$", 'project_id = "pheme-issue36"', config
    )
    assert replaced == 1, "Could not isolate the test project; refusing to start/reset"
    # Browser OAuth credentials must never be required by the disposable SQL tests.
    config = re.sub(
        r"(\[auth.external.google\]\s*\n)enabled = true",
        r"\1enabled = false",
        config,
    )
    config = re.sub(
        r"(?m)^(port|shadow_port|inspector_port) = (\d+)$",
        lambda m: f"{m[1]} = {int(m[2]) + 10000}",
        config,
    )
    (WORK / "supabase").mkdir(parents=True, exist_ok=True)
    (WORK / "supabase/config.toml").write_text(config, encoding="utf-8")
    cli(
        "start",
        "--exclude",
        "studio,postgres-meta,edge-runtime,logflare,vector,realtime,imgproxy",
    )
    print("Fresh bootstrap via supabase db reset", flush=True)
    reset(MIGRATIONS)
    verify()
    verify_category_constraint()
    verify_concurrent_check_ins()
    verify_market_slug_reservations()
    verify_concurrent_market_slugs()
    verify_operator_bootstrap()
    cli("migration", "up", "--local")  # no pending versions, no replay
    verify_category_upgrade()
    verify_badge_rename_upgrade()
    verify_market_slug_upgrade()
    print("Fresh bootstrap passed.", flush=True)


if __name__ == "__main__":
    main()

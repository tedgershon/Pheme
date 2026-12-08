-- Andrew IDs stay private to API roles (#160); everything rolls back.
BEGIN;
CREATE FUNCTION pg_temp.check_true(ok boolean, message text) RETURNS void
LANGUAGE plpgsql AS $$ BEGIN
    IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION '%', message; END IF;
END $$;
CREATE FUNCTION pg_temp.reject(statement text, expected text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE rejected boolean := false;
BEGIN
    BEGIN EXECUTE statement;
    EXCEPTION WHEN OTHERS THEN
        IF SQLERRM NOT LIKE '%' || expected || '%' THEN RAISE; END IF;
        rejected := true;
    END;
    PERFORM pg_temp.check_true(rejected, 'Expected rejection: ' || statement);
END $$;
-- Other suites may leave settled markets behind; rank only this file's ledger.
DELETE FROM transactions;

-- Two members, one with a Google name, an admin who settles markets and a
-- market creator.
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('e1000000-0000-0000-0000-000000000001', 'privone@andrew.cmu.edu', '{"full_name": "Pat Example"}'),
    ('e1000000-0000-0000-0000-000000000002', 'privtwo@andrew.cmu.edu', '{}'),
    ('e1000000-0000-0000-0000-000000000003', 'privadmin@andrew.cmu.edu', '{}'),
    ('e1000000-0000-0000-0000-000000000004', 'privmaker@andrew.cmu.edu', '{}');
UPDATE profiles SET role = 'admin' WHERE id = 'e1000000-0000-0000-0000-000000000003';

SELECT pg_temp.check_true(
    (SELECT array_agg(andrew_id || ':' || display_name ORDER BY id) FROM profiles
     WHERE id::text LIKE 'e1000000-%')
    = ARRAY['privone:Pheme member', 'privtwo:Pheme member', 'privadmin:Pheme member',
             'privmaker:Pheme member'],
    'new members get the neutral name, not their Google name or email prefix');

-- Member one wins a market against member two.
INSERT INTO markets (id, title, description, creator_id, close_at, resolution_criteria,
                     status, market_type)
VALUES ('e2000000-0000-0000-0000-000000000001', 'Privacy', 'Fixture',
        'e1000000-0000-0000-0000-000000000004', now() + interval '1 day', 'Fixture', 'open', 'binary');
SELECT place_bet('e1000000-0000-0000-0000-000000000001', 'e2000000-0000-0000-0000-000000000001', 'YES', 100),
       place_bet('e1000000-0000-0000-0000-000000000002', 'e2000000-0000-0000-0000-000000000001', 'NO', 100);
UPDATE markets SET status = 'admin_review' WHERE id = 'e2000000-0000-0000-0000-000000000001';
INSERT INTO markets (id, title, description, creator_id, close_at, resolution_criteria,
                     status, market_type)
VALUES ('e2000000-0000-0000-0000-000000000002', 'Pending', 'Fixture',
        'e1000000-0000-0000-0000-000000000004', now() + interval '1 day', 'Fixture',
        'pending_review', 'binary');
SELECT admin_resolve_market('e2000000-0000-0000-0000-000000000001', 'YES',
                            'e1000000-0000-0000-0000-000000000003');

-- No public RPC result has an andrew_id column. The admin dispute listing is
-- the only API-callable function that returns one, and it checks the role.
SELECT pg_temp.check_true(
    (SELECT array_agg(DISTINCT p.proname::text) FROM pg_proc AS p
     WHERE p.pronamespace = 'public'::regnamespace
       AND 'andrew_id' = ANY (p.proargnames)
       AND (has_function_privilege('anon', p.oid, 'EXECUTE')
            OR has_function_privilege('authenticated', p.oid, 'EXECUTE')))
    = ARRAY['admin_dispute_submissions'],
    'only the admin dispute listing returns Andrew IDs to API roles');

-- Guests and signed-in members (the peer and the owner alike) read public
-- profile columns and the rankings, never the Andrew ID column.
SET LOCAL ROLE anon;
SELECT pg_temp.reject('SELECT andrew_id FROM profiles', 'permission denied');
SELECT pg_temp.reject('SELECT * FROM profiles', 'permission denied');
SELECT pg_temp.reject($q$SELECT count(*) FROM profiles WHERE andrew_id = 'privone'$q$, 'permission denied');
SELECT pg_temp.reject('SELECT m.id, p.andrew_id FROM markets m JOIN profiles p ON p.id = m.creator_id',
                      'permission denied');
SELECT pg_temp.check_true(
    (SELECT count(*) FROM (
        SELECT id, display_name, tartan_coin_balance, created_at, role, avatar_url, equipped_badges
        FROM profiles WHERE id::text LIKE 'e1000000-%') AS public_columns) = 4,
    'guests read public profile columns');
SELECT pg_temp.check_true(
    (SELECT display_name = 'Pheme member' AND rank = 1
     FROM get_points_leaderboard('all_time') WHERE id = 'e1000000-0000-0000-0000-000000000001'),
    'guests load the points ranking');
SELECT pg_temp.check_true(
    (SELECT count(*) >= 2 FROM get_networth_leaderboard(100) WHERE id::text LIKE 'e1000000-%')
    AND (SELECT count(*) = 1 FROM get_gains_leaderboard(NULL, 100)
         WHERE id = 'e1000000-0000-0000-0000-000000000001')
    AND (SELECT count(*) = 1 FROM get_win_streak_leaderboard(100)
         WHERE id = 'e1000000-0000-0000-0000-000000000001')
    AND (SELECT count(*) = 0 FROM get_top_climbers('weekly', NULL, 100)),
    'guests load the net worth, gains, streak and climber rankings');
RESET ROLE;

SELECT set_config('request.jwt.claims',
    '{"role": "authenticated", "sub": "e1000000-0000-0000-0000-000000000002"}', true);
SET LOCAL ROLE authenticated;
SELECT pg_temp.reject($q$SELECT andrew_id FROM profiles WHERE id = 'e1000000-0000-0000-0000-000000000001'$q$,
                      'permission denied');
SELECT pg_temp.reject($q$SELECT andrew_id FROM profiles WHERE id = 'e1000000-0000-0000-0000-000000000002'$q$,
                      'permission denied');
SELECT pg_temp.reject('SELECT * FROM profiles', 'permission denied');
SELECT pg_temp.check_true(
    (SELECT display_name = 'Pheme member' FROM profiles WHERE id = 'e1000000-0000-0000-0000-000000000001'),
    'a peer sees the public name');
-- Row policies that look up the caller's role still work: a pending market
-- stays hidden from a peer.
SELECT pg_temp.check_true(
    (SELECT array_agg(id ORDER BY id) FROM markets WHERE id::text LIKE 'e2000000-%')
    = ARRAY['e2000000-0000-0000-0000-000000000001']::uuid[],
    'market policies still read profile roles');
SELECT pg_temp.check_true(
    (SELECT count(*) = 2 FROM get_points_leaderboard('all_time') WHERE id::text LIKE 'e1000000-%'),
    'signed-in members load the points ranking');
RESET ROLE;

-- Admins read Andrew IDs through the API or admin_dispute_submissions, not the table.
SELECT set_config('request.jwt.claims',
    '{"role": "authenticated", "sub": "e1000000-0000-0000-0000-000000000003"}', true);
SET LOCAL ROLE authenticated;
SELECT pg_temp.reject('SELECT andrew_id FROM profiles', 'permission denied');
SELECT pg_temp.check_true(
    (SELECT count(*) = 2 FROM markets WHERE id::text LIKE 'e2000000-%'),
    'admins still see pending markets');
RESET ROLE;
SELECT set_config('request.jwt.claims', '', true);

-- The API's service credential, used after its own role checks, keeps access.
SET LOCAL ROLE service_role;
SELECT pg_temp.check_true(
    (SELECT andrew_id = 'privone' FROM profiles WHERE id = 'e1000000-0000-0000-0000-000000000001'),
    'the service role reads Andrew IDs for the owner and admin workflows');
RESET ROLE;

-- A chosen name replaces the neutral label; equal names tie-break by UUID.
UPDATE profiles SET display_name = 'Same Name'
WHERE id IN ('e1000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-000000000002');
SELECT pg_temp.check_true(
    (SELECT array_agg(id ORDER BY n) FROM get_networth_leaderboard(1000) WITH ORDINALITY
         AS r(id, display_name, tartan_coin_balance, gain, equipped_badges, avatar_url, n)
     WHERE display_name = 'Same Name')
    = ARRAY['e1000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-000000000002']::uuid[],
    'chosen names are shown and rows stay distinct by UUID');
ROLLBACK;

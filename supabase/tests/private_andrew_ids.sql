-- Andrew IDs stay private to API roles, and usernames identify users (#160);
-- everything rolls back.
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

-- Two users, one with a Google name, an admin who settles markets and a
-- market creator.
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('e1000000-0000-0000-0000-000000000001', 'privone@andrew.cmu.edu', '{"full_name": "Pat Example"}'),
    ('e1000000-0000-0000-0000-000000000002', 'privtwo@andrew.cmu.edu', '{}'),
    ('e1000000-0000-0000-0000-000000000003', 'privadmin@andrew.cmu.edu', '{}'),
    ('e1000000-0000-0000-0000-000000000004', 'privmaker@andrew.cmu.edu', '{}');
UPDATE profiles SET role = 'admin' WHERE id = 'e1000000-0000-0000-0000-000000000003';

-- New users: no display name, a distinct user<number> suggestion that is
-- independent of the email, and setup still to do.
SELECT pg_temp.check_true(
    (SELECT bool_and(display_name IS NULL AND username ~ '^user[0-9]+$'
                     AND username_confirmed_at IS NULL)
            AND count(DISTINCT username) = 4
     FROM profiles WHERE id::text LIKE 'e1000000-%'),
    'new users get a neutral suggested username and no display name');
SELECT pg_temp.check_true(
    (SELECT array_agg(andrew_id ORDER BY id) FROM profiles WHERE id::text LIKE 'e1000000-%')
    = ARRAY['privone', 'privtwo', 'privadmin', 'privmaker'],
    'the Andrew ID still comes from the email');

-- A suggestion skips a number that someone chose by hand.
UPDATE profiles SET username = 'user' || (SELECT last_value + 1 FROM private.username_number)
WHERE id = 'e1000000-0000-0000-0000-000000000004';
INSERT INTO auth.users (id, email) VALUES
    ('e1000000-0000-0000-0000-000000000005', 'privlate@andrew.cmu.edu');
SELECT pg_temp.check_true(
    (SELECT count(DISTINCT username) = 5 FROM profiles WHERE id::text LIKE 'e1000000-%'),
    'a suggestion never repeats a chosen username');

-- Username and display name rules hold in the database, whatever the caller.
SELECT pg_temp.reject($q$UPDATE profiles SET username = 'ab'
    WHERE id = 'e1000000-0000-0000-0000-000000000001'$q$, 'profiles_username_format');
SELECT pg_temp.reject($q$UPDATE profiles SET username = 'Patrick'
    WHERE id = 'e1000000-0000-0000-0000-000000000001'$q$, 'profiles_username_format');
SELECT pg_temp.reject($q$UPDATE profiles SET username = 'pat rick'
    WHERE id = 'e1000000-0000-0000-0000-000000000001'$q$, 'profiles_username_format');
SELECT pg_temp.reject($q$UPDATE profiles SET username = 'pat.rick'
    WHERE id = 'e1000000-0000-0000-0000-000000000001'$q$, 'profiles_username_format');
SELECT pg_temp.reject($q$UPDATE profiles SET username = repeat('a', 21)
    WHERE id = 'e1000000-0000-0000-0000-000000000001'$q$, 'profiles_username_format');
UPDATE profiles SET username = repeat('a', 20) WHERE id = 'e1000000-0000-0000-0000-000000000001';
UPDATE profiles SET username = 'patrick' WHERE id = 'e1000000-0000-0000-0000-000000000001';
SELECT pg_temp.reject($q$UPDATE profiles SET username = 'patrick'
    WHERE id = 'e1000000-0000-0000-0000-000000000002'$q$, 'profiles_username_key');
SELECT pg_temp.reject($q$UPDATE profiles SET display_name = '  '
    WHERE id = 'e1000000-0000-0000-0000-000000000002'$q$, 'profiles_display_name_trimmed');
SELECT pg_temp.reject($q$UPDATE profiles SET display_name = ' Pad '
    WHERE id = 'e1000000-0000-0000-0000-000000000002'$q$, 'profiles_display_name_trimmed');

-- No caller can change an Andrew ID: the service role lacks the privilege and
-- the table refuses the change outright.
SET LOCAL ROLE service_role;
SELECT pg_temp.reject($q$UPDATE profiles SET andrew_id = 'someoneelse'
    WHERE id = 'e1000000-0000-0000-0000-000000000001'$q$, 'permission denied');
RESET ROLE;
SELECT pg_temp.reject($q$UPDATE profiles SET andrew_id = 'someoneelse'
    WHERE id = 'e1000000-0000-0000-0000-000000000001'$q$, 'Andrew ID cannot be changed');

-- User one wins a market against user two.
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
-- Every public ranking returns the username and the optional display name.
SELECT pg_temp.check_true(
    (SELECT bool_and('username' = ANY (p.proargnames) AND 'display_name' = ANY (p.proargnames))
            AND count(*) = 5
     FROM pg_proc AS p
     WHERE p.pronamespace = 'public'::regnamespace
       AND p.proname IN ('get_networth_leaderboard', 'get_gains_leaderboard', 'get_points_leaderboard',
                         'get_top_climbers', 'get_win_streak_leaderboard')),
    'the five rankings return username and display name');

-- Guests and signed-in users (the peer and the owner alike) read public
-- profile columns and the rankings, never the Andrew ID column.
SET LOCAL ROLE anon;
SELECT pg_temp.reject('SELECT andrew_id FROM profiles', 'permission denied');
SELECT pg_temp.reject('SELECT * FROM profiles', 'permission denied');
SELECT pg_temp.reject('SELECT username_confirmed_at FROM profiles', 'permission denied');
SELECT pg_temp.reject($q$SELECT count(*) FROM profiles WHERE andrew_id = 'privone'$q$, 'permission denied');
SELECT pg_temp.reject('SELECT m.id, p.andrew_id FROM markets m JOIN profiles p ON p.id = m.creator_id',
                      'permission denied');
SELECT pg_temp.check_true(
    (SELECT count(*) FROM (
        SELECT id, username, display_name, tartan_coin_balance, created_at, role, avatar_url,
               equipped_badges
        FROM profiles WHERE id::text LIKE 'e1000000-%') AS public_columns) = 5,
    'guests read public profile columns');
SELECT pg_temp.check_true(
    (SELECT username = 'patrick' AND display_name IS NULL AND rank = 1
     FROM get_points_leaderboard('all_time') WHERE id = 'e1000000-0000-0000-0000-000000000001'),
    'guests load the points ranking with the username');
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
    (SELECT username = 'patrick' FROM profiles WHERE id = 'e1000000-0000-0000-0000-000000000001'),
    'a peer sees the username');
-- Row policies that look up the caller's role still work: a pending market
-- stays hidden from a peer.
SELECT pg_temp.check_true(
    (SELECT array_agg(id ORDER BY id) FROM markets WHERE id::text LIKE 'e2000000-%')
    = ARRAY['e2000000-0000-0000-0000-000000000001']::uuid[],
    'market policies still read profile roles');
SELECT pg_temp.check_true(
    (SELECT count(*) = 2 FROM get_points_leaderboard('all_time') WHERE id::text LIKE 'e1000000-%'),
    'signed-in users load the points ranking');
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
-- Two users may share a display name; their usernames tell them apart.
UPDATE profiles SET display_name = 'Same Name'
WHERE id IN ('e1000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-000000000002');
RESET ROLE;
SELECT pg_temp.check_true(
    (SELECT count(DISTINCT username) = 2 AND bool_and(display_name = 'Same Name')
     FROM get_networth_leaderboard(1000)
     WHERE id IN ('e1000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-000000000002')),
    'a shared display name stays distinguishable by username');
ROLLBACK;

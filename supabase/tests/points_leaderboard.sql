-- Points rankings against ledgers written by the real engine; everything rolls back.
BEGIN;
CREATE FUNCTION pg_temp.check_true(ok boolean, message text) RETURNS void
LANGUAGE plpgsql AS $$ BEGIN
    IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION '%', message; END IF;
END $$;
-- Other suites may leave settled markets behind; rank only this file's ledger.
DELETE FROM transactions;

-- Users: 1 creates every market, 2-6 take part, 4 is the admin.
INSERT INTO auth.users (id, email)
SELECT ('a1000000-0000-0000-0000-' || lpad(i::text, 12, '0'))::uuid,
       'points' || i || '@andrew.cmu.edu' FROM generate_series(1, 6) AS i;
UPDATE profiles SET role = 'admin' WHERE id = 'a1000000-0000-0000-0000-000000000004';
CREATE FUNCTION pg_temp.player(i int) RETURNS uuid LANGUAGE sql AS
$$ SELECT ('a1000000-0000-0000-0000-' || lpad(i::text, 12, '0'))::uuid $$;
CREATE FUNCTION pg_temp.market(i int) RETURNS uuid LANGUAGE sql AS
$$ SELECT ('a2000000-0000-0000-0000-' || lpad(i::text, 12, '0'))::uuid $$;
CREATE FUNCTION pg_temp.bet(player int, market int, side text, amount numeric) RETURNS void
LANGUAGE sql AS $$
    SELECT place_bet(pg_temp.player(player), pg_temp.market(market), side, amount)
$$;
CREATE FUNCTION pg_temp.admin_resolve(market int, outcome text) RETURNS void
LANGUAGE sql AS $$
    UPDATE markets SET status = 'admin_review' WHERE id = pg_temp.market(market);
    SELECT admin_resolve_market(pg_temp.market(market), outcome, pg_temp.player(4));
$$;
-- A ranking as "player=points@rank" pairs in the order returned.
CREATE FUNCTION pg_temp.ranking(period text, category text DEFAULT NULL, size int DEFAULT 100)
RETURNS text LANGUAGE sql AS $$
    SELECT coalesce(string_agg(
        right(r.andrew_id, 1) || '=' || trim_scale(r.points) || '@' || r.rank, ' '
        ORDER BY r.n), '')
    FROM get_points_leaderboard(period, category, size)
        WITH ORDINALITY AS r(rank, id, andrew_id, display_name, points, equipped_badges, avatar_url, n)
$$;

INSERT INTO markets (id, title, description, creator_id, close_at, resolution_criteria,
                     status, market_type, categories)
SELECT pg_temp.market(m.i), 'Points ' || m.i, 'Fixture', pg_temp.player(1),
       now() + interval '1 day', 'Fixture', 'open', 'binary', m.categories
FROM (VALUES
    (1, ARRAY['Tech', 'Politics']),  -- a win and a loss, in two categories
    (2, ARRAY['All']),               -- bets on both sides
    (3, ARRAY['Tech']),              -- ambiguous refund
    (4, ARRAY['Academics']),         -- empty winning pool
    (5, ARRAY['Academics']),         -- partly backrolled
    (6, ARRAY['Tech']),              -- unresolved
    (7, ARRAY['Politics'])           -- community settlement with voting rewards
) AS m(i, categories);

SELECT pg_temp.check_true(pg_temp.ranking('all_time') = '', 'no resolved market gives an empty list');

SELECT pg_temp.bet(2, 1, 'YES', 100), pg_temp.bet(3, 1, 'NO', 300);
SELECT pg_temp.bet(2, 2, 'YES', 100);
SELECT pg_temp.bet(2, 2, 'NO', 50), pg_temp.bet(3, 2, 'NO', 50);
SELECT pg_temp.bet(5, 3, 'YES', 80), pg_temp.bet(6, 3, 'NO', 20);
SELECT pg_temp.bet(5, 4, 'YES', 40);
SELECT pg_temp.bet(3, 5, 'YES', 60), pg_temp.bet(2, 5, 'NO', 60);
UPDATE bets SET created_at = now() - interval '2 days' WHERE market_id = pg_temp.market(5);
SELECT pg_temp.bet(5, 5, 'YES', 500);
SELECT admin_backroll_market(pg_temp.market(5), pg_temp.player(4), now() - interval '1 day', false);
SELECT pg_temp.bet(6, 6, 'YES', 200);
SELECT pg_temp.bet(5, 7, 'YES', 10), pg_temp.bet(6, 7, 'NO', 10);

SELECT pg_temp.admin_resolve(1, 'YES');
SELECT pg_temp.admin_resolve(2, 'YES');
SELECT pg_temp.admin_resolve(3, 'AMBIGUOUS');
SELECT pg_temp.admin_resolve(4, 'NO');
SELECT pg_temp.admin_resolve(5, 'YES');
UPDATE markets SET status = 'pending_resolution', resolution_window_end = now() - interval '1 hour'
WHERE id = pg_temp.market(7);
INSERT INTO community_votes (market_id, voter_id, selected_outcome)
SELECT pg_temp.market(7), pg_temp.player(i), 'YES' FROM unnest(ARRAY[2, 3, 4]) AS i;
SELECT finalize_resolution(pg_temp.market(7), 'YES');
SELECT pg_temp.check_true(
    (SELECT count(*) = 3 FROM transactions
     WHERE market_id = pg_temp.market(7) AND transaction_type = 'resolution_vote_reward'),
    'the fixture pays voting rewards');

-- Voting rewards, daily claims, the starting grant and the open stake are not points.
SELECT pg_temp.check_true(
    pg_temp.ranking('all_time') = '2=290@1 5=10@2 6=-10@3 3=-290@4',
    'overall ranking: ' || pg_temp.ranking('all_time'));
-- A multi-category market counts in full in each category; ties share a rank.
SELECT pg_temp.check_true(
    pg_temp.ranking('all_time', 'Tech') = '2=300@1 5=0@2 6=0@2 3=-300@4',
    'Tech ranking: ' || pg_temp.ranking('all_time', 'Tech'));
SELECT pg_temp.check_true(
    pg_temp.ranking('all_time', 'Politics') = '2=300@1 5=10@2 6=-10@3 3=-300@4',
    'Politics ranking: ' || pg_temp.ranking('all_time', 'Politics'));
-- Backroll nets to zero, and a user with only cancelled bets there is not listed
-- for it; the empty-winning-pool refund nets to zero.
SELECT pg_temp.check_true(
    pg_temp.ranking('all_time', 'Academics') = '3=60@1 5=0@2 2=-60@3',
    'Academics ranking: ' || pg_temp.ranking('all_time', 'Academics'));
SELECT pg_temp.check_true(
    NOT EXISTS (SELECT FROM private.market_net_results
                WHERE market_id = pg_temp.market(5) AND user_id = pg_temp.player(5)),
    'a fully backrolled user has no result on the market');
SELECT pg_temp.check_true(pg_temp.ranking('all_time', 'All') = '', '"All" is not a ranking of its own');
SELECT pg_temp.check_true(pg_temp.ranking('all_time', 'Campus Life') = '', 'a category without results is empty');
SELECT pg_temp.check_true(pg_temp.ranking('all_time', NULL, 1) = '2=290@1', 'the limit applies after ranking');
SELECT pg_temp.check_true(pg_temp.ranking('all_time', NULL, 0) = '2=290@1', 'the limit is at least one');

-- Each period includes a market resolved exactly at its start and excludes one a
-- microsecond earlier; there is no widening to a longer period.
CREATE FUNCTION pg_temp.check_period(period text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    v_start timestamptz := private.ranking_period_start(period, now());
BEGIN
    UPDATE markets SET resolved_at = '2000-01-01' WHERE status = 'resolved';
    PERFORM pg_temp.check_true(pg_temp.ranking(period) = '', period || ' does not widen');
    UPDATE markets SET resolved_at = v_start - interval '1 microsecond' WHERE id = pg_temp.market(1);
    UPDATE markets SET resolved_at = v_start WHERE id = pg_temp.market(2);
    PERFORM pg_temp.check_true(
        pg_temp.ranking(period) = '2=50@1 3=-50@2',
        period || ' boundary: ' || pg_temp.ranking(period));
END $$;
SELECT pg_temp.check_period('daily');
SELECT pg_temp.check_period('weekly');
SELECT pg_temp.check_period('monthly');
SELECT pg_temp.check_true(
    pg_temp.ranking('all_time') = '2=290@1 5=10@2 6=-10@3 3=-290@4',
    'all time ignores resolution dates');

-- Period starts are Eastern midnights on both sides of each DST change.
SELECT pg_temp.check_true(
    private.ranking_period_start(period, at::timestamptz) = expected::timestamptz,
    format('%s start at %s', period, at))
FROM (VALUES
    ('daily',   '2026-03-08 12:00-04', '2026-03-08 00:00-05'),  -- clocks go forward
    ('daily',   '2026-03-09 00:00-04', '2026-03-09 00:00-04'),
    ('weekly',  '2026-03-08 23:59-04', '2026-03-02 00:00-05'),  -- Sunday ends the week
    ('weekly',  '2026-03-09 00:00-04', '2026-03-09 00:00-04'),  -- Monday starts one
    ('monthly', '2026-03-31 23:59-04', '2026-03-01 00:00-05'),
    ('daily',   '2026-11-01 12:00-05', '2026-11-01 00:00-04'),  -- clocks go back
    ('weekly',  '2026-11-02 00:00-05', '2026-11-02 00:00-05'),
    ('monthly', '2026-11-30 23:59-05', '2026-11-01 00:00-04'),
    ('daily',   '2026-07-01 02:00+00', '2026-06-30 00:00-04'),  -- UTC has moved on a day
    ('monthly', '2026-07-01 02:00+00', '2026-06-01 00:00-04')
) AS cases(period, at, expected);
SELECT pg_temp.check_true(
    private.ranking_period_start('all_time', now()) IS NULL, 'all time has no start');

DO $$ BEGIN
    PERFORM get_points_leaderboard('yearly');
    RAISE EXCEPTION 'Expected an invalid period to be rejected';
EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Invalid ranking period' THEN RAISE; END IF;
END $$;

-- Clients reach the ledger only through the ranking function.
SELECT pg_temp.check_true(
    bool_and(
        has_function_privilege(actor, 'public.get_points_leaderboard(text,text,integer)', 'EXECUTE')
        AND NOT has_function_privilege(actor, 'private.points_standings(timestamptz,timestamptz,text)', 'EXECUTE')
        AND NOT has_table_privilege(actor, 'private.market_net_results', 'SELECT')),
    'ranking privileges')
FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) AS roles(actor);
SET LOCAL ROLE anon;
SELECT count(*) FROM public.get_points_leaderboard('all_time');
RESET ROLE;
ROLLBACK;

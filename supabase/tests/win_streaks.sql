-- Win streaks against ledgers written by the real engine; everything rolls back.
BEGIN;
CREATE FUNCTION pg_temp.check_true(ok boolean, message text) RETURNS void
LANGUAGE plpgsql AS $$ BEGIN
    IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION '%', message; END IF;
END $$;
-- Other suites may leave settled markets behind; rank only this file's ledger.
DELETE FROM transactions;

-- User 1 creates every market, 4 is the admin and 9 takes the other side.
INSERT INTO auth.users (id, email)
SELECT ('d1000000-0000-0000-0000-' || lpad(i::text, 12, '0'))::uuid,
       'streaker' || lpad(i::text, 2, '0') || '@andrew.cmu.edu' FROM generate_series(1, 11) AS i;
UPDATE profiles SET role = 'admin' WHERE id = 'd1000000-0000-0000-0000-000000000004';
UPDATE profiles SET tartan_coin_balance = 100000 WHERE id = 'd1000000-0000-0000-0000-000000000009';
CREATE FUNCTION pg_temp.player(i int) RETURNS uuid LANGUAGE sql AS
$$ SELECT ('d1000000-0000-0000-0000-' || lpad(i::text, 12, '0'))::uuid $$;
CREATE FUNCTION pg_temp.market(i int) RETURNS uuid LANGUAGE sql AS
$$ SELECT ('d2000000-0000-0000-0000-' || lpad(i::text, 12, '0'))::uuid $$;
CREATE FUNCTION pg_temp.open_market(n int) RETURNS void LANGUAGE sql AS $$
    INSERT INTO markets (id, title, description, creator_id, close_at, resolution_criteria,
                         status, market_type)
    VALUES (pg_temp.market(n), 'Streak ' || n, 'Fixture', pg_temp.player(1),
            now() + interval '1 day', 'Fixture', 'open', 'binary')
$$;
CREATE FUNCTION pg_temp.bet(player int, n int, side text, amount numeric) RETURNS void
LANGUAGE sql AS $$ SELECT place_bet(pg_temp.player(player), pg_temp.market(n), side, amount) $$;
-- Resolve and date the market; by default market n resolves in the nth minute.
CREATE FUNCTION pg_temp.settle_market(n int, outcome text DEFAULT 'YES', minute int DEFAULT NULL)
RETURNS void LANGUAGE sql AS $$
    UPDATE markets SET status = 'admin_review' WHERE id = pg_temp.market(n);
    SELECT admin_resolve_market(pg_temp.market(n), outcome, pg_temp.player(4));
    UPDATE markets SET resolved_at = timestamptz '2026-01-01 00:00+00'
        + coalesce(minute, n) * interval '1 minute'
    WHERE id = pg_temp.market(n);
$$;
CREATE FUNCTION pg_temp.win(player int, n int, minute int DEFAULT NULL) RETURNS void
LANGUAGE sql AS $$
    SELECT pg_temp.open_market(n);
    SELECT pg_temp.bet(player, n, 'YES', 10), pg_temp.bet(9, n, 'NO', 10);
    SELECT pg_temp.settle_market(n, 'YES', minute);
$$;
CREATE FUNCTION pg_temp.loss(player int, n int, minute int DEFAULT NULL) RETURNS void
LANGUAGE sql AS $$
    SELECT pg_temp.open_market(n);
    SELECT pg_temp.bet(player, n, 'NO', 10), pg_temp.bet(9, n, 'YES', 10);
    SELECT pg_temp.settle_market(n, 'YES', minute);
$$;
-- "current/longest" for one user.
CREATE FUNCTION pg_temp.streak(player int) RETURNS text LANGUAGE sql AS $$
    SELECT (s ->> 'current_streak') || '/' || (s ->> 'longest_streak')
    FROM get_user_win_streak(pg_temp.player(player)) AS s
$$;
CREATE FUNCTION pg_temp.expect(player int, expected text) RETURNS void LANGUAGE sql AS $$
    SELECT pg_temp.check_true(
        pg_temp.streak(player) = expected,
        format('player %s: %s, expected %s', player, pg_temp.streak(player), expected))
$$;
-- "player=current/longest@rank" in the order returned.
CREATE FUNCTION pg_temp.ranking(size int DEFAULT 100) RETURNS text LANGUAGE sql AS $$
    SELECT coalesce(string_agg(
        right(r.andrew_id, 2)::int || '=' || r.current_streak || '/' || r.longest_streak
            || '@' || r.rank, ' ' ORDER BY r.n), '')
    FROM get_win_streak_leaderboard(size)
        WITH ORDINALITY AS r(rank, id, andrew_id, display_name, current_streak,
                             longest_streak, equipped_badges, avatar_url, n)
$$;

SELECT pg_temp.check_true(pg_temp.ranking() = '', 'no history gives an empty ranking');
SELECT pg_temp.expect(2, '0/0');

-- Player 2: three wins, a loss, one win.
SELECT pg_temp.win(2, 1), pg_temp.win(2, 2), pg_temp.win(2, 3);
SELECT pg_temp.expect(2, '3/3');
SELECT pg_temp.loss(2, 4);
SELECT pg_temp.expect(2, '0/3');
SELECT pg_temp.win(2, 5);
-- Player 3: a loss, then two wins.
SELECT pg_temp.loss(3, 6), pg_temp.win(3, 7), pg_temp.win(3, 8);

-- Player 5: refunds of every kind between wins neither extend nor end the streak.
SELECT pg_temp.win(5, 9);
SELECT pg_temp.open_market(10);  -- ambiguous
SELECT pg_temp.bet(5, 10, 'YES', 10), pg_temp.bet(9, 10, 'NO', 10);
SELECT pg_temp.settle_market(10, 'AMBIGUOUS');
SELECT pg_temp.win(5, 11);
SELECT pg_temp.open_market(12);  -- empty winning pool
SELECT pg_temp.bet(5, 12, 'NO', 10);
SELECT pg_temp.settle_market(12, 'YES');
SELECT pg_temp.win(5, 13);
SELECT pg_temp.open_market(14);  -- the only bet is backrolled on a losing side
SELECT pg_temp.bet(5, 14, 'NO', 10), pg_temp.bet(9, 14, 'YES', 10);
SELECT admin_backroll_market(pg_temp.market(14), pg_temp.player(4), now() - interval '1 day', false);
SELECT pg_temp.settle_market(14);

-- Player 6: a voting reward larger than the lost stake does not turn a loss into a win.
SELECT pg_temp.win(6, 15);
SELECT pg_temp.open_market(16);
SELECT pg_temp.bet(6, 16, 'NO', 1), pg_temp.bet(9, 16, 'YES', 500);
UPDATE markets SET status = 'pending_resolution', resolution_window_end = now() - interval '1 hour'
WHERE id = pg_temp.market(16);
INSERT INTO community_votes (market_id, voter_id, selected_outcome)
SELECT pg_temp.market(16), pg_temp.player(i), 'YES' FROM unnest(ARRAY[6, 2, 3]) AS i;
SELECT finalize_resolution(pg_temp.market(16), 'YES');
UPDATE markets SET resolved_at = '2026-01-01 00:16+00' WHERE id = pg_temp.market(16);
SELECT pg_temp.check_true(
    (SELECT amount > 1 FROM transactions WHERE market_id = pg_temp.market(16)
       AND user_id = pg_temp.player(6) AND transaction_type = 'resolution_vote_reward'),
    'the fixture reward exceeds the stake');

-- Player 7: only a refund and a bet that has not resolved.
SELECT pg_temp.open_market(17);
SELECT pg_temp.bet(7, 17, 'YES', 10);
SELECT pg_temp.settle_market(17, 'AMBIGUOUS');
SELECT pg_temp.open_market(26);
SELECT pg_temp.bet(7, 26, 'YES', 10);

-- Player 8: bets on both sides count by their combined net.
SELECT pg_temp.open_market(18);  -- ahead overall: a win
SELECT pg_temp.bet(8, 18, 'YES', 30), pg_temp.bet(8, 18, 'NO', 10), pg_temp.bet(9, 18, 'NO', 20);
SELECT pg_temp.settle_market(18);
SELECT pg_temp.expect(8, '1/1');
SELECT pg_temp.open_market(19);  -- behind overall: a loss
SELECT pg_temp.bet(8, 19, 'YES', 10), pg_temp.bet(8, 19, 'NO', 50), pg_temp.bet(9, 19, 'YES', 30);
SELECT pg_temp.settle_market(19);
SELECT pg_temp.expect(8, '0/1');
SELECT pg_temp.win(8, 20);
SELECT pg_temp.open_market(21);  -- exactly even: neither
SELECT pg_temp.bet(8, 21, 'YES', 25), pg_temp.bet(8, 21, 'NO', 25);
SELECT pg_temp.settle_market(21);

-- Equal resolution times follow market ID, whatever order they were settled in.
SELECT pg_temp.win(10, 23, 22), pg_temp.loss(10, 22, 22);  -- loss, then win
SELECT pg_temp.loss(11, 25, 24), pg_temp.win(11, 24, 24);  -- win, then loss

SELECT pg_temp.expect(2, '1/3');
SELECT pg_temp.expect(3, '2/2');
SELECT pg_temp.expect(5, '3/3');
SELECT pg_temp.expect(6, '0/1');
SELECT pg_temp.expect(7, '0/0');
SELECT pg_temp.expect(8, '1/1');
SELECT pg_temp.expect(10, '1/1');
SELECT pg_temp.expect(11, '0/1');

-- Rank only the players under test. Ties share a rank and sort by campus ID.
DELETE FROM transactions WHERE user_id = pg_temp.player(9);
SELECT pg_temp.check_true(
    pg_temp.ranking() = '5=3/3@1 3=2/2@2 2=1/3@3 8=1/1@3 10=1/1@3',
    'ranking: ' || pg_temp.ranking());
SELECT pg_temp.check_true(
    pg_temp.ranking(1) = '5=3/3@1' AND pg_temp.ranking(0) = '5=3/3@1', 'ranking limit');
SELECT pg_temp.check_true(
    (SELECT s ->> 'current_streak' = '0' AND s ->> 'longest_streak' = '0'
     FROM get_user_win_streak(NULL) AS s),
    'no user ID reads as no history');

SELECT pg_temp.check_true(
    bool_and(
        has_function_privilege(actor, 'public.get_win_streak_leaderboard(integer)', 'EXECUTE')
        AND NOT has_function_privilege(actor, 'private.win_streaks(uuid)', 'EXECUTE')),
    'ranking privileges')
FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) AS roles(actor);
SELECT pg_temp.check_true(
    has_function_privilege('service_role', 'public.get_user_win_streak(uuid)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.get_user_win_streak(uuid)', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'public.get_user_win_streak(uuid)', 'EXECUTE'),
    'a single user''s streak comes through the API');
SET LOCAL ROLE anon;
SELECT count(*) FROM public.get_win_streak_leaderboard();
RESET ROLE;
ROLLBACK;

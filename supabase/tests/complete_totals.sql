-- Complete totals and rankings on more rows than PostgREST returns at
-- once (1,000), against the real engine; everything rolls back.
BEGIN;
CREATE FUNCTION pg_temp.check_true(ok boolean, message text) RETURNS void
LANGUAGE plpgsql AS $$ BEGIN
    IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION '%', message; END IF;
END $$;
-- Count only this file's rows: other suites leave users, markets and ledgers behind.
TRUNCATE profiles, markets, transactions CASCADE;

-- 1 creates the markets, 2 is an admin, and 3 to 1203 bet and vote.
CREATE FUNCTION pg_temp.person(i int) RETURNS uuid LANGUAGE sql IMMUTABLE AS
$$ SELECT ('d7000000-0000-0000-0000-' || lpad(i::text, 12, '0'))::uuid $$;
INSERT INTO auth.users (id, email)
SELECT pg_temp.person(i), 'total' || i || '@andrew.cmu.edu' FROM generate_series(1, 1203) AS i;
UPDATE profiles SET role = 'admin' WHERE id = pg_temp.person(2);

CREATE FUNCTION pg_temp.market(label text, status text, yes_pool numeric DEFAULT 0, no_pool numeric DEFAULT 0,
                               market_type text DEFAULT 'binary', close_at timestamptz DEFAULT now() + interval '1 day')
RETURNS uuid LANGUAGE sql AS $$
    INSERT INTO markets (title, description, creator_id, close_at, resolution_criteria,
                         status, market_type, yes_pool_total, no_pool_total)
    VALUES (label, 'Fixture', pg_temp.person(1), close_at, 'Fixture', status, market_type, yes_pool, no_pool)
    RETURNING id
$$;
CREATE FUNCTION pg_temp.id(label text) RETURNS uuid LANGUAGE sql AS
$$ SELECT id FROM markets WHERE title = label $$;

-- "busy": person 3 places the first 1,500 bets, then 4 and 5 one each. Its
-- dispute has 1,201 votes and its community vote 1,101. "quiet" has one of each.
SELECT pg_temp.market('busy', 'admin_review'), pg_temp.market('quiet', 'disputed'), pg_temp.market('none', 'open');
INSERT INTO bets (market_id, user_id, side, amount)
SELECT pg_temp.id('busy'), pg_temp.person(CASE WHEN i <= 1500 THEN 3 ELSE i - 1497 END), 'YES', 2
FROM generate_series(1, 1502) AS i;
INSERT INTO bets (market_id, user_id, side, amount) VALUES (pg_temp.id('quiet'), pg_temp.person(5), 'NO', 4);
INSERT INTO disputes (market_id, voting_deadline) VALUES
    (pg_temp.id('busy'), now()), (pg_temp.id('quiet'), now() + interval '1 day');
INSERT INTO resolution_votes (dispute_id, market_id, voter_id, selected_outcome)
SELECT d.id, d.market_id, pg_temp.person(i + 2), CASE WHEN i <= 600 THEN 'YES' ELSE 'NO' END
FROM disputes AS d, generate_series(1, 1201) AS i WHERE d.market_id = pg_temp.id('busy');
INSERT INTO resolution_votes (dispute_id, market_id, voter_id, selected_outcome)
SELECT id, market_id, pg_temp.person(6), 'NO' FROM disputes WHERE market_id = pg_temp.id('quiet');
INSERT INTO community_votes (market_id, voter_id, selected_outcome)
SELECT pg_temp.id('busy'), pg_temp.person(i + 2), CASE WHEN i <= 1100 THEN 'YES' ELSE 'NO' END
FROM generate_series(1, 1101) AS i;

-- Participants: the creator and each bettor once, including those after row 1,000.
SET LOCAL ROLE service_role;
SELECT pg_temp.check_true(
    market_participants(pg_temp.id('busy'))
        = ARRAY[pg_temp.person(1), pg_temp.person(3), pg_temp.person(4), pg_temp.person(5)],
    'busy participants: ' || market_participants(pg_temp.id('busy'))::text);
SELECT pg_temp.check_true(market_participants(pg_temp.id('none')) = ARRAY[pg_temp.person(1)], 'only a creator');
SELECT pg_temp.check_true(market_participants(gen_random_uuid()) = '{}', 'an unknown market');
RESET ROLE;
-- A creator who also holds a bet (older data) is still listed once.
INSERT INTO bets (market_id, user_id, side, amount) VALUES (pg_temp.id('none'), pg_temp.person(1), 'YES', 1);
SELECT pg_temp.check_true(market_participants(pg_temp.id('none')) = ARRAY[pg_temp.person(1)], 'creator once');

-- Tallies: complete for every requested market, for a guest as for the API.
SET LOCAL ROLE anon;
DO $$
DECLARE
    t jsonb := market_tallies(ARRAY[pg_temp.id('busy'), pg_temp.id('quiet'), pg_temp.id('busy')]);
BEGIN
    PERFORM pg_temp.check_true(t = jsonb_build_object(
        pg_temp.id('busy'), '{"community_votes": {"yes": 1100, "no": 1},
                              "dispute_votes": {"yes": 600, "no": 601}, "bettor_count": 3}'::jsonb,
        pg_temp.id('quiet'), '{"community_votes": {"yes": 0, "no": 0},
                               "dispute_votes": {"yes": 0, "no": 1}, "bettor_count": 1}'::jsonb),
        'tallies: ' || t::text);
END $$;
SELECT pg_temp.check_true(market_tallies('{}') = '{}', 'no markets');
RESET ROLE;
-- The same exact counts the automatic transitions read, by dispute.
SELECT pg_temp.check_true(
    (market_tallies(ARRAY[m.id]) -> m.id::text #>> '{dispute_votes,yes}')::int
        = (SELECT count(*) FROM resolution_votes AS v WHERE v.dispute_id = d.id AND selected_outcome = 'YES')
    AND (market_tallies(ARRAY[m.id]) -> m.id::text #>> '{dispute_votes,no}')::int
        = (SELECT count(*) FROM resolution_votes AS v WHERE v.dispute_id = d.id AND selected_outcome = 'NO'),
    'tally by market and by dispute agree: ' || m.title)
FROM markets AS m JOIN disputes AS d ON d.market_id = m.id;

-- Platform statistics: every row, and the dashboard's all-time figures.
INSERT INTO transactions (user_id, market_id, transaction_type, amount)
SELECT user_id, market_id, 'bet_placement', -amount FROM bets;
SELECT pg_temp.market('settled', 'resolved'), pg_temp.market('proposal', 'pending_review');
INSERT INTO bets (market_id, user_id, side, amount) VALUES (pg_temp.id('settled'), pg_temp.person(7), 'YES', 50);
INSERT INTO transactions (user_id, market_id, transaction_type, amount) VALUES
    (pg_temp.person(7), pg_temp.id('settled'), 'bet_placement', -50),
    (pg_temp.person(7), pg_temp.id('settled'), 'payout', 70);
CREATE FUNCTION pg_temp.as_user(i int, query text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE v jsonb;
BEGIN
    PERFORM set_config('request.jwt.claim.sub', pg_temp.person(i)::text, true);
    SET LOCAL ROLE authenticated;
    EXECUTE query INTO v;
    RESET ROLE;
    PERFORM set_config('request.jwt.claim.sub', '', true);
    RETURN v;
END $$;

-- The public tallies: the same complete counts with the calling user's own
-- votes, here cast after row 1,000, and no vote for a guest or a non-voter.
DO $$
DECLARE
    busy text := format('SELECT caller_vote_tallies(%L)', pg_temp.id('busy'));
    quiet text := format('SELECT caller_vote_tallies(%L)', pg_temp.id('quiet'));
    guest jsonb;
BEGIN
    PERFORM pg_temp.check_true(pg_temp.as_user(1103, busy) = '{
        "community_votes": {"yes": 1100, "no": 1, "vote": "NO"},
        "dispute_votes": {"yes": 600, "no": 601, "vote": "NO"}}', 'a late voter on both tracks');
    PERFORM pg_temp.check_true(pg_temp.as_user(6, busy) = '{
        "community_votes": {"yes": 1100, "no": 1, "vote": "YES"},
        "dispute_votes": {"yes": 600, "no": 601, "vote": "YES"}}', 'an early voter on both tracks');
    PERFORM pg_temp.check_true(pg_temp.as_user(6, quiet) = '{
        "community_votes": {"yes": 0, "no": 0, "vote": null},
        "dispute_votes": {"yes": 0, "no": 1, "vote": "NO"}}', 'a vote on one track, and on this market only');
    PERFORM pg_temp.check_true(pg_temp.as_user(2, busy) = '{
        "community_votes": {"yes": 1100, "no": 1, "vote": null},
        "dispute_votes": {"yes": 600, "no": 601, "vote": null}}', 'a user who has not voted');
    SET LOCAL ROLE anon;
    guest := caller_vote_tallies(pg_temp.id('busy'));
    RESET ROLE;
    PERFORM pg_temp.check_true(guest = pg_temp.as_user(2, busy), 'a guest: ' || guest::text);
    PERFORM pg_temp.check_true(pg_temp.as_user(6, 'SELECT caller_vote_tallies(gen_random_uuid())') = '{
        "community_votes": {"yes": 0, "no": 0, "vote": null},
        "dispute_votes": {"yes": 0, "no": 0, "vote": null}}', 'a market without votes');
END $$;

DO $$
DECLARE
    s jsonb := pg_temp.as_user(2, 'SELECT admin_platform_stats()');
    d jsonb := pg_temp.as_user(2, $q$SELECT admin_dashboard_activity('all_time')$q$);
BEGIN
    -- 1,504 unresolved bets (1,502 busy, one quiet, one creator's) and 3,009 + 50 coins.
    PERFORM pg_temp.check_true(s = '{
        "total_users": 1203, "users_by_role": {"user": 1202, "admin": 1},
        "total_markets": 5,
        "markets_by_status": {"admin_review": 1, "disputed": 1, "open": 1, "resolved": 1, "pending_review": 1},
        "total_tartan_coins_traded": 3059, "total_active_bets": 1504}', 'platform stats: ' || s::text);
    PERFORM pg_temp.check_true(
        s -> 'total_users' = d #> '{users,total}' AND s -> 'total_markets' = d #> '{markets,total}'
        AND s -> 'total_tartan_coins_traded' = d -> 'tartan_coins_traded'
        AND s -> 'total_active_bets' = d #> '{bets,active}', 'dashboard all-time figures: ' || d::text);
END $$;
DO $$
BEGIN
    PERFORM pg_temp.as_user(3, 'SELECT admin_platform_stats()');
    RAISE EXCEPTION 'accepted: a user read the platform statistics';
EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Only admins can view dashboard statistics' THEN RAISE; END IF;
END $$;

-- Rankings: 1,001 small open markets come first in the table. The largest
-- eligible one is last, beside an expired and a private market with more coins.
SELECT pg_temp.market('small ' || i, 'open', 1) FROM generate_series(1, 1001) AS i;
SELECT pg_temp.market('expired', 'open', 9000, 0, 'binary', now() - interval '1 minute'),
       pg_temp.market('private', 'pending_review', 8000),
       pg_temp.market('second', 'open', 0, 500),
       pg_temp.market('legacy', 'open', 0, 0, 'multichoice'),
       pg_temp.market('largest', 'open', 300, 300);
INSERT INTO market_options (market_id, label, pool_total)
VALUES (pg_temp.id('legacy'), 'A', 400), (pg_temp.id('legacy'), 'B', 400), (pg_temp.id('largest'), 'Stray', 5000);
SET LOCAL ROLE anon;
SELECT pg_temp.check_true(ARRAY(
    SELECT m.title FROM markets AS m WHERE m.status = 'open' AND m.close_at > now()
    ORDER BY m.yes_no_pool DESC LIMIT 2) = '{largest,second}', 'the Yes plus No ranking');
SELECT pg_temp.check_true(ARRAY(
    SELECT m.title FROM markets AS m WHERE m.status = 'open' AND m.close_at > now()
    ORDER BY m.staked_pool DESC LIMIT 3) = '{legacy,largest,second}', 'the ranking with option pools');
SELECT pg_temp.check_true(
    (SELECT m.staked_pool FROM markets AS m WHERE m.title = 'legacy') = 800
    AND (SELECT m.yes_no_pool FROM markets AS m WHERE m.title = 'legacy') = 0, 'a legacy market''s pools');
RESET ROLE;

UPDATE markets SET created_at = now() - interval '30 days' WHERE title = 'second';
INSERT INTO bets (market_id, user_id, side, amount, created_at)
SELECT pg_temp.id('largest'), pg_temp.person(3), 'YES', 1, now() - interval '1 hour'
FROM generate_series(1, 1001);
INSERT INTO bets (market_id, user_id, side, amount, created_at) VALUES
    (pg_temp.id('second'), pg_temp.person(3), 'YES', 1, now() - interval '24 hours'),
    (pg_temp.id('second'), pg_temp.person(4), 'NO', 1, now() - interval '2 hours'),
    (pg_temp.id('small 1'), pg_temp.person(3), 'YES', 1, now() - interval '25 hours'),
    (pg_temp.id('small 1'), pg_temp.person(4), 'YES', 5000, now() - interval '25 hours'),
    (pg_temp.id('small 1'), pg_temp.person(5), 'YES', 2, now()),
    (pg_temp.id('small 2'), pg_temp.person(6), 'YES', 2, now() - interval '30 minutes'),
    (pg_temp.id('expired'), pg_temp.person(4), 'YES', 9000, now()),
    (pg_temp.id('private'), pg_temp.person(4), 'YES', 9000, now());
SET LOCAL ROLE anon;
SELECT pg_temp.check_true(
    ARRAY(SELECT id FROM trending_market_ids(1)) = ARRAY[pg_temp.id('second')]
    AND ARRAY(SELECT id FROM trending_market_ids(3))
      = ARRAY[pg_temp.id('second'), pg_temp.id('largest'), pg_temp.id('small 1')],
    'distinct recent bettors before volume, then latest bet, across all eligible markets');
RESET ROLE;

SELECT pg_temp.check_true(
    NOT has_function_privilege('anon', 'public.market_participants(uuid)', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'public.market_participants(uuid)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.admin_platform_stats()', 'EXECUTE')
    AND has_function_privilege('authenticated', 'public.admin_platform_stats()', 'EXECUTE')
    AND has_function_privilege('service_role', 'public.admin_platform_stats()', 'EXECUTE'),
    'privileges');
ROLLBACK;

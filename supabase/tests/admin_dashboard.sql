-- Admin dashboard aggregates (#164) against the real engine; everything rolls back.
BEGIN;
CREATE FUNCTION pg_temp.check_true(ok boolean, message text) RETURNS void
LANGUAGE plpgsql AS $$ BEGIN
    IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION '%', message; END IF;
END $$;
-- Count only this file's rows: other suites leave users, markets and ledgers behind.
TRUNCATE profiles, markets, transactions CASCADE;

-- 1 creates every market, 2 to 4 bet, 5 is an admin and 6 a super admin.
INSERT INTO auth.users (id, email)
SELECT ('d4000000-0000-0000-0000-' || lpad(i::text, 12, '0'))::uuid,
       'dash' || lpad(i::text, 2, '0') || '@andrew.cmu.edu' FROM generate_series(1, 6) AS i;
CREATE FUNCTION pg_temp.person(i int) RETURNS uuid LANGUAGE sql AS
$$ SELECT ('d4000000-0000-0000-0000-' || lpad(i::text, 12, '0'))::uuid $$;
UPDATE profiles SET role = 'admin' WHERE id = pg_temp.person(5);
UPDATE profiles SET role = 'super_admin' WHERE id = pg_temp.person(6);

CREATE FUNCTION pg_temp.market(label text, status text, close_at timestamptz,
                               created_at timestamptz DEFAULT now())
RETURNS uuid LANGUAGE sql AS $$
    INSERT INTO markets (title, description, creator_id, close_at, resolution_criteria,
                         status, market_type, created_at)
    VALUES (label, 'Fixture', pg_temp.person(1), close_at, 'Fixture', status, 'binary', created_at)
    RETURNING id
$$;
-- Run a statement that must be refused with exactly this message.
CREATE FUNCTION pg_temp.refuses(stmt text, expected text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    EXECUTE stmt;
    RAISE EXCEPTION 'accepted: %', stmt;
EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> expected THEN RAISE; END IF;
END $$;
CREATE FUNCTION pg_temp.id(label text) RETURNS uuid LANGUAGE sql AS
$$ SELECT id FROM markets WHERE title = label $$;

-- Read the dashboard the way the API does: as the signed-in admin.
CREATE FUNCTION pg_temp.activity(period text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE v jsonb;
BEGIN
    PERFORM set_config('request.jwt.claim.sub', pg_temp.person(5)::text, true);
    SET LOCAL ROLE authenticated;
    v := admin_dashboard_activity(period);
    RESET ROLE;
    PERFORM set_config('request.jwt.claim.sub', '', true);
    RETURN v;
END $$;
CREATE FUNCTION pg_temp.queues() RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE v jsonb;
BEGIN
    PERFORM set_config('request.jwt.claim.sub', pg_temp.person(6)::text, true);
    SET LOCAL ROLE authenticated;
    v := admin_market_queues();
    RESET ROLE;
    PERFORM set_config('request.jwt.claim.sub', '', true);
    RETURN v;
END $$;

-- Approval: a proposal submitted exactly 72 hours ago, and one whose close date passed.
SELECT pg_temp.market('pending', 'pending_review', now() + interval '2 days', now() - interval '72 hours');
SELECT pg_temp.market('pending expired', 'pending_review', now() - interval '1 minute');
SELECT pg_temp.market('denied', 'denied', '2000-01-01');

-- Bets: 2 and 3 on an open market, 2 again on one whose close time has passed
-- but which no read has closed yet.
SELECT pg_temp.market('open', 'open', now() + interval '1 day');
SELECT pg_temp.market('lapsed', 'open', now() + interval '1 day');
SELECT place_bet(pg_temp.person(2), pg_temp.id('open'), 'YES', 10),
       place_bet(pg_temp.person(3), pg_temp.id('open'), 'NO', 20),
       place_bet(pg_temp.person(2), pg_temp.id('lapsed'), 'YES', 5);
UPDATE markets SET close_at = now() - interval '1 microsecond' WHERE title = 'lapsed';

-- Refunds: 3 and 4 on a market an admin resolves AMBIGUOUS, and 4 on one an
-- admin backrolls. Both stakes still count as placed.
SELECT pg_temp.market('ambiguous', 'open', now() + interval '1 day');
SELECT place_bet(pg_temp.person(3), pg_temp.id('ambiguous'), 'YES', 30),
       place_bet(pg_temp.person(4), pg_temp.id('ambiguous'), 'NO', 40);
UPDATE markets SET status = 'admin_review', close_at = '2000-01-01' WHERE title = 'ambiguous';
SELECT admin_resolve_market(pg_temp.id('ambiguous'), 'AMBIGUOUS', pg_temp.person(5));
SELECT pg_temp.market('backrolled', 'open', now() + interval '1 day');
SELECT place_bet(pg_temp.person(4), pg_temp.id('backrolled'), 'YES', 7);
SELECT admin_backroll_market(pg_temp.id('backrolled'), pg_temp.person(5),
                             now() - interval '1 microsecond', true);
SELECT pg_temp.check_true(
    NOT EXISTS (SELECT 1 FROM bets WHERE market_id = pg_temp.id('backrolled'))
    AND (SELECT status FROM markets WHERE title = 'ambiguous') = 'resolved',
    'the fixture refunded both markets');

-- Creator follow-up: closed exactly at the period start, and just before it.
SELECT pg_temp.market('closed at start', 'closed', '2000-01-01');
SELECT pg_temp.market('closed before', 'closed', '2000-01-01');

-- Disputes: one live vote with two concerns, and one whose vote has ended.
SELECT pg_temp.market('disputed', 'disputed', '2000-01-01');
SELECT pg_temp.market('disputed lapsed', 'disputed', '2000-01-01');
INSERT INTO disputes (market_id, voting_deadline) VALUES
    (pg_temp.id('disputed'), now() + interval '6 hours'),
    (pg_temp.id('disputed lapsed'), now() - interval '1 second');
INSERT INTO dispute_submissions (dispute_id, market_id, submitter_id, explanation)
SELECT d.id, d.market_id, pg_temp.person(i), 'Concern'
FROM disputes AS d, generate_series(2, 3) AS i
WHERE d.market_id = pg_temp.id('disputed');

-- Admin resolution: an escalated dispute (vote ended 30 hours ago) and an
-- escalated community vote (window ended 24 hours ago).
SELECT pg_temp.market('escalated dispute', 'admin_review', '2000-01-01');
INSERT INTO disputes (market_id, voting_deadline)
VALUES (pg_temp.id('escalated dispute'), now() - interval '30 hours');
SELECT pg_temp.market('escalated community', 'admin_review', '2000-01-01');
UPDATE markets SET resolution_window_end = now() - interval '24 hours'
WHERE title = 'escalated community';

-- A community vote the creator started, ending in 3 hours.
SELECT pg_temp.market('community vote', 'pending_resolution', '2000-01-01');
UPDATE markets SET resolution_window_end = now() + interval '3 hours' WHERE title = 'community vote';

-- Exactly at the period start is inside it; a microsecond earlier is before
-- it. Player 3's two bets move to just before the period.
CREATE FUNCTION pg_temp.date_fixture(period text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_start timestamptz := private.ranking_period_start(period, now());
BEGIN
    UPDATE markets SET close_at = v_start WHERE title = 'closed at start';
    UPDATE markets SET close_at = v_start - interval '1 microsecond' WHERE title = 'closed before';
    UPDATE bets SET created_at = v_start - interval '1 microsecond' WHERE user_id = pg_temp.person(3);
    UPDATE transactions SET created_at = v_start - interval '1 microsecond'
    WHERE user_id = pg_temp.person(3) AND transaction_type = 'bet_placement';
END $$;

CREATE FUNCTION pg_temp.check_activity(period text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE a jsonb;
BEGIN
    PERFORM pg_temp.date_fixture(period);
    a := pg_temp.activity(period);
    PERFORM pg_temp.check_true(
        a -> 'users' = '{"total": 6, "users": 4, "admins": 2}',
        period || ' users: ' || (a -> 'users')::text);
    -- Lapsed, backrolled (closed at its cutoff) and closed at the start.
    PERFORM pg_temp.check_true(
        a -> 'markets' = '{"total": 14, "open_now": 1, "closed_in_period": 3}',
        period || ' markets: ' || (a -> 'markets')::text);
    -- Player 2's two bets are active; 4's refunded stakes are past.
    PERFORM pg_temp.check_true(
        a -> 'bets' = '{"total": 4, "active": 2, "past": 2, "bettors": 2}',
        period || ' bets: ' || (a -> 'bets')::text);
    PERFORM pg_temp.check_true(
        (a ->> 'tartan_coins_traded')::numeric = 62,
        period || ' coins traded: ' || (a ->> 'tartan_coins_traded'));
    PERFORM pg_temp.check_true(
        (a ->> 'period_start')::timestamptz = private.ranking_period_start(period, now()),
        period || ' start: ' || (a ->> 'period_start'));
END $$;

SELECT pg_temp.check_activity('weekly');
SELECT pg_temp.check_activity('monthly');

DO $$
DECLARE a jsonb := pg_temp.activity('all_time');
BEGIN
    -- Every approved market whose betting has ended; never the pending or denied.
    PERFORM pg_temp.check_true(
        a -> 'markets' = '{"total": 14, "open_now": 1, "closed_in_period": 10}',
        'all-time markets: ' || (a -> 'markets')::text);
    PERFORM pg_temp.check_true(
        a -> 'bets' = '{"total": 6, "active": 3, "past": 3, "bettors": 3}',
        'all-time bets: ' || (a -> 'bets')::text);
    PERFORM pg_temp.check_true((a ->> 'tartan_coins_traded')::numeric = 112,
        'all-time coins traded: ' || (a ->> 'tartan_coins_traded'));
    PERFORM pg_temp.check_true(a -> 'period_start' = 'null', 'all time has no start');
END $$;

-- Payouts, refunds and grants add no volume; a period with no placements is zero.
DELETE FROM bets;
DELETE FROM transactions WHERE transaction_type = 'bet_placement';
SELECT pg_temp.check_true(
    pg_temp.activity('weekly') -> 'bets' = '{"total": 0, "active": 0, "past": 0, "bettors": 0}'
    AND (pg_temp.activity('weekly') ->> 'tartan_coins_traded')::numeric = 0,
    'an empty period: ' || pg_temp.activity('weekly')::text);

-- Queues, with the weekly fixture dates.
SELECT pg_temp.date_fixture('weekly');
DO $$
DECLARE q jsonb := pg_temp.queues();
BEGIN
    PERFORM pg_temp.check_true(
        q -> 'awaiting_approval' = jsonb_build_object(
            'count', 1, 'oldest_at', now() - interval '72 hours'),
        'approval: ' || (q -> 'awaiting_approval')::text);
    PERFORM pg_temp.check_true(
        q -> 'disputes_to_monitor' = jsonb_build_object(
            'count', 1, 'next_deadline_at', now() + interval '6 hours'),
        'disputes: ' || (q -> 'disputes_to_monitor')::text);
    -- The dispute track waits from its vote deadline, the community track from its window.
    PERFORM pg_temp.check_true(
        q -> 'awaiting_resolution' = jsonb_build_object(
            'count', 2, 'oldest_at', now() - interval '30 hours'),
        'resolution: ' || (q -> 'awaiting_resolution')::text);
    PERFORM pg_temp.check_true(
        q -> 'awaiting_creator' = jsonb_build_object(
            'count', 4,
            'oldest_at', private.ranking_period_start('weekly', now()) - interval '1 microsecond'),
        'creator: ' || (q -> 'awaiting_creator')::text);
    PERFORM pg_temp.check_true(
        (q ->> 'next_change_at')::timestamptz = least(now() + interval '3 hours',
            (SELECT min(close_at + interval '72 hours') FROM markets WHERE status IN ('closed', 'open')
             AND market_type = 'binary' AND proposed_outcome IS NULL AND close_at + interval '72 hours' > now())),
        'next change: ' || (q ->> 'next_change_at'));
END $$;

-- The creator proposes an outcome, the admin denies the proposal and settles
-- the escalated dispute, and the live dispute vote reaches its deadline.
SELECT propose_resolution(pg_temp.id('closed before'), 'YES', pg_temp.person(1));
SELECT review_market(pg_temp.id('pending'), pg_temp.person(5), 'deny', 'Unclear', '{}');
SELECT admin_resolve_market(pg_temp.id('escalated dispute'), 'NO', pg_temp.person(6));
UPDATE disputes SET voting_deadline = now() WHERE market_id = pg_temp.id('disputed');
DO $$
DECLARE q jsonb := pg_temp.queues();
BEGIN
    PERFORM pg_temp.check_true(
        q -> 'awaiting_approval' = '{"count": 0, "oldest_at": null}',
        'empty approval queue: ' || (q -> 'awaiting_approval')::text);
    PERFORM pg_temp.check_true(
        q -> 'disputes_to_monitor' = '{"count": 0, "next_deadline_at": null}',
        'ended vote: ' || (q -> 'disputes_to_monitor')::text);
    PERFORM pg_temp.check_true(
        q -> 'awaiting_resolution' = jsonb_build_object(
            'count', 1, 'oldest_at', now() - interval '24 hours'),
        'settled dispute: ' || (q -> 'awaiting_resolution')::text);
    PERFORM pg_temp.check_true(
        q -> 'awaiting_creator' = jsonb_build_object(
            'count', 3, 'oldest_at', private.ranking_period_start('weekly', now())),
        'creator proposed: ' || (q -> 'awaiting_creator')::text);
END $$;

-- Only admins, super admins and the API's service credential may read them.
CREATE FUNCTION pg_temp.check_refused(who uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    PERFORM set_config('request.jwt.claim.sub', coalesce(who::text, ''), true);
    SET LOCAL ROLE authenticated;
    BEGIN
        PERFORM admin_market_queues();
        RAISE EXCEPTION 'Expected the dashboard to refuse %', who;
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'Only admins can view dashboard statistics' THEN RAISE; END IF;
    END;
    BEGIN
        PERFORM admin_dashboard_activity('weekly');
        RAISE EXCEPTION 'Expected the activity to refuse %', who;
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'Only admins can view dashboard statistics' THEN RAISE; END IF;
    END;
    RESET ROLE;
    PERFORM set_config('request.jwt.claim.sub', '', true);
END $$;
SELECT pg_temp.check_refused(pg_temp.person(2));
SELECT pg_temp.check_refused(NULL);

CREATE FUNCTION pg_temp.check_bad_period(period text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    PERFORM pg_temp.activity(period);
    RAISE EXCEPTION 'Expected period % to be rejected', period;
EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Invalid dashboard period' THEN RAISE; END IF;
END $$;
SELECT pg_temp.check_bad_period(p) FROM unnest(ARRAY['daily', 'yearly', NULL]) AS p;

SELECT pg_temp.check_true(
    NOT has_function_privilege('anon', 'public.admin_dashboard_activity(text)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.admin_market_queues()', 'EXECUTE')
    AND has_function_privilege('authenticated', 'public.admin_market_queues()', 'EXECUTE')
    AND has_function_privilege('service_role', 'public.admin_dashboard_activity(text)', 'EXECUTE'),
    'dashboard privileges');
SELECT set_config('request.jwt.claims', '{"role": "service_role"}', true);
SET LOCAL ROLE service_role;
SELECT admin_market_queues();
RESET ROLE;
-- The same threshold powers the dashboard count and the actionable destination.
DO $$
DECLARE
    mid uuid := pg_temp.market('follow-up boundary', 'closed', now() - interval '72 hours');
    young uuid := pg_temp.market('recent close', 'closed', now() - interval '71 hours');
    proposal jsonb;
    did uuid;
    joined uuid := pg_temp.market('creator joins', 'closed', now() - interval '72 hours');
    late uuid := pg_temp.market('window closes', 'closed', now() - interval '72 hours');
BEGIN
    PERFORM pg_temp.check_true(EXISTS (SELECT FROM creator_follow_up_markets WHERE id = mid)
        AND NOT EXISTS (SELECT FROM creator_follow_up_markets WHERE id = young), '72-hour eligibility');
    PERFORM pg_temp.check_true((admin_market_queues() #>> '{creator_follow_up,count}')::int =
        (SELECT count(*) FROM creator_follow_up_markets), 'list and count agree');
    BEGIN
        PERFORM admin_propose_resolution(young, pg_temp.person(5), 'YES', 'Official score');
        RAISE EXCEPTION 'accepted early proposal';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'Market is not eligible for creator follow-up' THEN RAISE; END IF;
    END;
    proposal := admin_propose_resolution(mid, pg_temp.person(5), 'YES', 'Official score');
    PERFORM pg_temp.check_true((SELECT dispute_deadline = proposed_at + interval '24 hours'
        AND proposal_evidence = 'Official score' AND admin_proposer_id = pg_temp.person(5)
        FROM markets WHERE id = mid), 'full dispute window and evidence');
    BEGIN
        PERFORM admin_propose_resolution(mid, pg_temp.person(6), 'NO', 'Another score');
        RAISE EXCEPTION 'accepted second proposal';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'Market is not eligible for creator follow-up' THEN RAISE; END IF;
    END;
    PERFORM pg_temp.check_true((SELECT count(*) = 1 FROM notifications WHERE user_id = pg_temp.person(1)
        AND market_id = mid AND title = 'An admin proposed a market outcome'), 'one creator notification');
    PERFORM pg_temp.check_true(NOT EXISTS (SELECT FROM creator_follow_up_markets WHERE id = mid), 'leaves queue');
    PERFORM file_dispute(mid, pg_temp.person(1), 'The official result differs.');
    SELECT id INTO did FROM disputes WHERE market_id = mid;
    -- The creator may file against the admin proposal, once; the proposer may not file, and the creator may not vote.
    PERFORM pg_temp.refuses(format('SELECT file_dispute(%L, %L, %L)', mid, pg_temp.person(1), 'Again'),
        'You have already submitted a concern for this market');
    PERFORM pg_temp.refuses(format('SELECT file_dispute(%L, %L, %L)', mid, pg_temp.person(5), 'Mine'),
        'Cannot dispute your own admin proposal');
    PERFORM pg_temp.refuses(format('SELECT cast_dispute_vote(%L, %L, %L)', did, pg_temp.person(1), 'YES'),
        'Market creator cannot vote on disputes');
    BEGIN
        PERFORM cast_dispute_vote(did, pg_temp.person(5), 'YES');
        RAISE EXCEPTION 'proposer voted';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'Cannot vote on your own admin proposal' THEN RAISE; END IF;
    END;
    UPDATE disputes SET voting_deadline = now() WHERE id = did;
    PERFORM escalate_to_admin_review(mid);
    BEGIN
        PERFORM admin_resolve_market(mid, 'YES', pg_temp.person(5));
        RAISE EXCEPTION 'proposer settled';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'Cannot adjudicate your own admin proposal' THEN RAISE; END IF;
    END;
    PERFORM admin_resolve_market(mid, 'NO', pg_temp.person(6));
    -- A final adjudication cannot be reopened by anyone, including the creator.
    PERFORM pg_temp.refuses(format('SELECT file_dispute(%L, %L, %L)', mid, pg_temp.person(1), 'Too late'),
        'Market is not in pending_resolution or disputed status');
    UPDATE markets SET close_at = now() - interval '73 hours' WHERE id = young;
    PERFORM admin_propose_resolution(young, pg_temp.person(5), 'NO', 'Official result');
    UPDATE markets SET dispute_deadline = now() WHERE id = young;
    PERFORM finalize_resolution(young, 'NO');

    -- The creator can add a concern to a case someone else opened, until its voting deadline.
    PERFORM admin_propose_resolution(joined, pg_temp.person(5), 'YES', 'Official score');
    PERFORM pg_temp.check_true((file_dispute(joined, pg_temp.person(2), 'First concern.') ->> 'opened_case')::boolean,
        'a neutral user opens the case');
    PERFORM pg_temp.check_true(NOT (file_dispute(joined, pg_temp.person(1), 'Creator concern.') ->> 'opened_case')::boolean,
        'the creator joins the case');
    PERFORM pg_temp.check_true((SELECT count(*) = 2 FROM dispute_submissions WHERE market_id = joined
        AND submitter_id IN (pg_temp.person(1), pg_temp.person(2))), 'both concerns recorded');
    UPDATE disputes SET voting_deadline = now() - interval '1 second' WHERE market_id = joined;
    PERFORM pg_temp.refuses(format('SELECT file_dispute(%L, %L, %L)', joined, pg_temp.person(1), 'Late'),
        'Dispute submission window has expired');
    -- The filing exception ends with the proposal's own dispute window.
    PERFORM admin_propose_resolution(late, pg_temp.person(5), 'NO', 'Official result');
    UPDATE markets SET dispute_deadline = now() - interval '1 second' WHERE id = late;
    PERFORM pg_temp.refuses(format('SELECT file_dispute(%L, %L, %L)', late, pg_temp.person(1), 'Late'),
        'Dispute window has expired');
END $$;
ROLLBACK;

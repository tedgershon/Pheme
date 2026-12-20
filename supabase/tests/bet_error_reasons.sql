-- place_bet refusals carry stable machine-readable reasons (#223); everything rolls back.
-- The API maps these reasons, so each must keep its SQLSTATE, its exact detail and its
-- message (an API build older than the reasons still reads the message), and a refusal
-- must change no balance, pool or ledger row.
BEGIN;
CREATE FUNCTION pg_temp.check_true(ok boolean, message text) RETURNS void
LANGUAGE plpgsql AS $$ BEGIN
    IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'Assertion failed: %', message; END IF;
END $$;

-- 1 creates every market, 2 has the default balance and 3 holds only one coin.
INSERT INTO auth.users (id, email)
SELECT ('b3000000-0000-0000-0000-' || lpad(i::text, 12, '0'))::uuid,
       'betreason' || i || '@andrew.cmu.edu' FROM generate_series(1, 3) AS i;
UPDATE profiles SET tartan_coin_balance = 1 WHERE id = 'b3000000-0000-0000-0000-000000000003';

INSERT INTO markets (id, title, description, creator_id, close_at, resolution_criteria, status, market_type) VALUES
    ('b3100000-0000-0000-0000-000000000001', 'Open', 'Fixture', 'b3000000-0000-0000-0000-000000000001',
     now() + interval '1 day', 'Fixture', 'open', 'binary'),
    ('b3100000-0000-0000-0000-000000000002', 'Closed status', 'Fixture', 'b3000000-0000-0000-0000-000000000001',
     now() + interval '1 day', 'Fixture', 'closed', 'binary'),
    ('b3100000-0000-0000-0000-000000000003', 'Past close time', 'Fixture', 'b3000000-0000-0000-0000-000000000001',
     now() - interval '1 minute', 'Fixture', 'open', 'binary'),
    ('b3100000-0000-0000-0000-000000000004', 'Options', 'Fixture', 'b3000000-0000-0000-0000-000000000001',
     now() + interval '1 day', 'Fixture', 'open', 'multichoice');

-- Run one bet and return what PostgreSQL reports: SQLSTATE, message and detail.
CREATE FUNCTION pg_temp.refusal(p_user text, p_market text, p_side text, p_amount numeric)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_state text; v_message text; v_detail text;
BEGIN
    PERFORM place_bet(p_user::uuid, p_market::uuid, p_side, p_amount);
    RETURN 'accepted';
EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT, v_detail = PG_EXCEPTION_DETAIL;
    RETURN v_state || '|' || v_message || '|' || coalesce(v_detail, '');
END $$;

CREATE FUNCTION pg_temp.expect(label text, actual text, reason text, message text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
    PERFORM pg_temp.check_true(actual = 'P0001|' || message || '|pheme.reason=' || reason,
        label || ': expected ' || reason || ' but got ' || actual);
END $$;

-- One case per reason, in the order the function checks them.
SELECT pg_temp.expect('invalid side',
    pg_temp.refusal('b3000000-0000-0000-0000-000000000002', 'b3100000-0000-0000-0000-000000000001', 'MAYBE', 5),
    'bet.invalid_side', 'Invalid side: must be YES or NO');
SELECT pg_temp.expect('zero amount',
    pg_temp.refusal('b3000000-0000-0000-0000-000000000002', 'b3100000-0000-0000-0000-000000000001', 'YES', 0),
    'bet.invalid_amount', 'Bet amount must be positive');
SELECT pg_temp.expect('negative amount',
    pg_temp.refusal('b3000000-0000-0000-0000-000000000002', 'b3100000-0000-0000-0000-000000000001', 'NO', -5),
    'bet.invalid_amount', 'Bet amount must be positive');
SELECT pg_temp.expect('missing market',
    pg_temp.refusal('b3000000-0000-0000-0000-000000000002', 'b3100000-0000-0000-0000-0000000000ff', 'YES', 5),
    'bet.market_not_found', 'Market not found');
SELECT pg_temp.expect('multiple choice',
    pg_temp.refusal('b3000000-0000-0000-0000-000000000002', 'b3100000-0000-0000-0000-000000000004', 'YES', 5),
    'bet.market_not_binary', 'Only binary YES/NO markets are supported.');
SELECT pg_temp.expect('creator',
    pg_temp.refusal('b3000000-0000-0000-0000-000000000001', 'b3100000-0000-0000-0000-000000000001', 'YES', 5),
    'bet.creator_restricted', 'Market creators cannot place bets on their own markets');
SELECT pg_temp.expect('closed status',
    pg_temp.refusal('b3000000-0000-0000-0000-000000000002', 'b3100000-0000-0000-0000-000000000002', 'YES', 5),
    'bet.market_not_open', 'Market is not open for betting');
SELECT pg_temp.expect('missing user',
    pg_temp.refusal('b3000000-0000-0000-0000-0000000000ff', 'b3100000-0000-0000-0000-000000000001', 'YES', 5),
    'bet.user_not_found', 'User not found');
SELECT pg_temp.expect('past close time',
    pg_temp.refusal('b3000000-0000-0000-0000-000000000002', 'b3100000-0000-0000-0000-000000000003', 'YES', 5),
    'bet.market_closed', 'Market has closed');
SELECT pg_temp.expect('insufficient balance',
    pg_temp.refusal('b3000000-0000-0000-0000-000000000003', 'b3100000-0000-0000-0000-000000000001', 'YES', 5),
    'bet.insufficient_balance', 'Insufficient balance');

-- Each refusal comes before any write, so none moves a coin or leaves a row.
SELECT pg_temp.check_true((SELECT tartan_coin_balance = 1 FROM profiles
    WHERE id = 'b3000000-0000-0000-0000-000000000003'), 'a refused bet does not debit');
SELECT pg_temp.check_true(NOT EXISTS (SELECT 1 FROM bets WHERE market_id::text LIKE 'b3100000-%'), 'refusals record no bet');
SELECT pg_temp.check_true(NOT EXISTS (SELECT 1 FROM transactions WHERE market_id::text LIKE 'b3100000-%'),
    'refusals record no ledger entry');
SELECT pg_temp.check_true((SELECT yes_pool_total = 0 AND no_pool_total = 0 FROM markets
    WHERE id = 'b3100000-0000-0000-0000-000000000001'), 'refusals leave the pools alone');

-- Accepted bets, including a fraction, are untouched by the reasons.
SELECT pg_temp.check_true(pg_temp.refusal('b3000000-0000-0000-0000-000000000002',
    'b3100000-0000-0000-0000-000000000001', 'YES', 0.5) = 'accepted', 'a fractional bet is accepted');
SELECT pg_temp.check_true((SELECT tartan_coin_balance = 999.5 FROM profiles
    WHERE id = 'b3000000-0000-0000-0000-000000000002'), 'the accepted bet debits once');
SELECT pg_temp.check_true((SELECT yes_pool_total = 0.5 FROM markets
    WHERE id = 'b3100000-0000-0000-0000-000000000001'), 'the accepted bet joins its pool');

-- Drift guard: every RAISE in the function names a reason, and the set is exactly the
-- reasons the API maps (backend/routers/bets.py) plus the unreachable invalid side.
-- A new refusal must add its reason here, in the router and in docs/OBSERVABILITY.md.
SELECT pg_temp.check_true((
    SELECT array_agg(DISTINCT found[1] ORDER BY found[1])
    FROM pg_proc, regexp_matches(prosrc, 'pheme\.reason=([a-z_.]+)', 'g') AS found
    WHERE oid = 'public.place_bet(uuid, uuid, text, numeric)'::regprocedure
) = ARRAY['bet.creator_restricted', 'bet.insufficient_balance', 'bet.invalid_amount', 'bet.invalid_side',
          'bet.market_closed', 'bet.market_not_binary', 'bet.market_not_found', 'bet.market_not_open',
          'bet.user_not_found'], 'place_bet raises exactly the documented reasons');
SELECT pg_temp.check_true((
    SELECT (SELECT count(*) FROM regexp_matches(prosrc, 'RAISE EXCEPTION', 'g'))
         = (SELECT count(*) FROM regexp_matches(prosrc, 'pheme\.reason=', 'g'))
    FROM pg_proc WHERE oid = 'public.place_bet(uuid, uuid, text, numeric)'::regprocedure
), 'every place_bet exception names a reason');
-- Only the API's service credential may place a bet; CREATE OR REPLACE kept the grants.
SELECT pg_temp.check_true(has_function_privilege('service_role', 'public.place_bet(uuid, uuid, text, numeric)', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'public.place_bet(uuid, uuid, text, numeric)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.place_bet(uuid, uuid, text, numeric)', 'EXECUTE'),
    'place_bet stays service-only');
ROLLBACK;

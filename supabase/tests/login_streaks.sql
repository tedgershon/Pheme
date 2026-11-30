-- Login streak rules and privileges; everything rolls back.
BEGIN;
CREATE FUNCTION pg_temp.check_true(ok boolean, message text) RETURNS void
LANGUAGE plpgsql AS $$ BEGIN
    IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION '%', message; END IF;
END $$;
INSERT INTO auth.users (id, email)
SELECT ('c1000000-0000-0000-0000-' || lpad(i::text, 12, '0'))::uuid,
       'streak' || i || '@andrew.cmu.edu' FROM generate_series(1, 3) AS i;
CREATE FUNCTION pg_temp.player(i int) RETURNS uuid LANGUAGE sql AS
$$ SELECT ('c1000000-0000-0000-0000-' || lpad(i::text, 12, '0'))::uuid $$;
-- A visit, shown as "current/longest@last day".
CREATE FUNCTION pg_temp.visit(player int, at timestamptz) RETURNS text LANGUAGE sql AS $$
    SELECT (r ->> 'current_streak') || '/' || (r ->> 'longest_streak')
        || '@' || (r ->> 'last_active_date')
    FROM private.apply_login_check_in(pg_temp.player(player), at) AS r
$$;
CREATE FUNCTION pg_temp.expect(player int, at text, expected text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE actual text;
BEGIN
    actual := pg_temp.visit(player, at::timestamptz);
    PERFORM pg_temp.check_true(actual = expected, format('visit at %s: %s, expected %s', at, actual, expected));
END $$;

-- First visit, repeats and consecutive days.
SELECT pg_temp.expect(1, '2026-06-01 09:00-04', '1/1@2026-06-01');
SELECT pg_temp.expect(1, '2026-06-01 23:59:59-04', '1/1@2026-06-01');
SELECT pg_temp.expect(1, '2026-06-02 00:00-04', '2/2@2026-06-02');
SELECT pg_temp.expect(1, '2026-06-03 23:00-04', '3/3@2026-06-03');
-- A missed day restarts at one and keeps the longest streak.
SELECT pg_temp.expect(1, '2026-06-05 08:00-04', '1/3@2026-06-05');
SELECT pg_temp.expect(1, '2026-06-06 08:00-04', '2/3@2026-06-06');
-- A visit dated before the last recorded day changes nothing.
SELECT pg_temp.expect(1, '2026-06-02 08:00-04', '2/3@2026-06-06');
SELECT pg_temp.expect(1, '2026-06-07 08:00-04', '3/3@2026-06-07');
SELECT pg_temp.expect(1, '2026-06-08 08:00-04', '4/4@2026-06-08');
-- A long absence is one reset.
SELECT pg_temp.expect(1, '2027-01-15 08:00-05', '1/4@2027-01-15');

-- Days are Eastern: this UTC date has moved on but the Eastern one has not.
SELECT pg_temp.expect(2, '2026-02-27 12:00-05', '1/1@2026-02-27');
SELECT pg_temp.expect(2, '2026-02-28 03:00+00', '1/1@2026-02-27');
SELECT pg_temp.expect(2, '2026-02-28 12:00-05', '2/2@2026-02-28');
-- Clocks go forward on 8 March: the 23-hour day still counts exactly once.
SELECT pg_temp.expect(2, '2026-03-01 12:00-05', '3/3@2026-03-01');
SELECT pg_temp.expect(2, '2026-03-07 23:59-05', '1/3@2026-03-07');
SELECT pg_temp.expect(2, '2026-03-08 00:00-05', '2/3@2026-03-08');
SELECT pg_temp.expect(2, '2026-03-08 23:59-04', '2/3@2026-03-08');
SELECT pg_temp.expect(2, '2026-03-09 00:00-04', '3/3@2026-03-09');
-- Clocks go back on 1 November: the repeated hour is still one day.
SELECT pg_temp.expect(2, '2026-10-31 23:59-04', '1/3@2026-10-31');
SELECT pg_temp.expect(2, '2026-11-01 01:30-04', '2/3@2026-11-01');
SELECT pg_temp.expect(2, '2026-11-01 01:30-05', '2/3@2026-11-01');
SELECT pg_temp.expect(2, '2026-11-01 23:59-05', '2/3@2026-11-01');
SELECT pg_temp.expect(2, '2026-11-02 00:00-05', '3/3@2026-11-02');

-- The public function uses today's Eastern date, restarts an expired streak and
-- touches neither balances nor the ledger.
SELECT pg_temp.check_true(
    (SELECT r ->> 'current_streak' = '1' AND r ->> 'longest_streak' = '1'
        AND (r ->> 'last_active_date')::date = (now() AT TIME ZONE 'America/New_York')::date
     FROM public.record_login_check_in(pg_temp.player(3)) AS r),
    'first check-in today');
UPDATE private.login_streaks
SET current_streak = 6, longest_streak = 9,
    last_active_date = (now() AT TIME ZONE 'America/New_York')::date - 2
WHERE user_id = pg_temp.player(3);
SELECT pg_temp.check_true(
    (SELECT r ->> 'current_streak' = '1' AND r ->> 'longest_streak' = '9'
     FROM public.record_login_check_in(pg_temp.player(3)) AS r),
    'an expired streak is not returned as current');
SELECT pg_temp.check_true(
    (SELECT bool_and(tartan_coin_balance = 1000) FROM profiles WHERE id::text LIKE 'c1000000-%')
    AND (SELECT count(*) = 3 AND bool_and(transaction_type = 'initial_grant')
         FROM transactions WHERE user_id::text LIKE 'c1000000-%'),
    'streaks award no coins');

-- Only the API's credential can record a visit, and nobody writes the row directly.
SELECT pg_temp.check_true(
    has_function_privilege('service_role', 'public.record_login_check_in(uuid)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.record_login_check_in(uuid)', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'public.record_login_check_in(uuid)', 'EXECUTE'),
    'check-in requires the service role');
SELECT pg_temp.check_true(
    bool_and(
        NOT has_table_privilege(actor, 'private.login_streaks', 'SELECT,INSERT,UPDATE,DELETE')
        AND NOT has_function_privilege(actor, 'private.apply_login_check_in(uuid,timestamptz)', 'EXECUTE')),
    'streak rows and dated check-ins are closed to API roles')
FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) AS roles(actor);
SET LOCAL ROLE service_role;
SELECT public.record_login_check_in('c1000000-0000-0000-0000-000000000001');
RESET ROLE;

DELETE FROM transactions WHERE user_id = pg_temp.player(3);
DELETE FROM auth.users WHERE id = pg_temp.player(3);
SELECT pg_temp.check_true(
    NOT EXISTS (SELECT FROM private.login_streaks WHERE user_id = pg_temp.player(3)),
    'deleting an account removes its streak');
ROLLBACK;

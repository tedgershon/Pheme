-- The Manage User Roles directory lists every account by Andrew ID, A to Z
-- without regard to case, in batches only the service role can read (#161);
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

-- Accounts inserted out of order, with mixed-case spellings, a pair that
-- differs only in case, and characters that LIKE would treat as wildcards.
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('e2000000-0000-0000-0000-000000000001', 'dirzed@andrew.cmu.edu', '{}'),
    ('e2000000-0000-0000-0000-000000000002', 'x2@andrew.cmu.edu', '{"andrew_id": "DirBeta"}'),
    ('e2000000-0000-0000-0000-000000000003', 'diralpha@andrew.cmu.edu', '{}'),
    ('e2000000-0000-0000-0000-000000000004', 'x4@andrew.cmu.edu', '{"andrew_id": "dirbeta"}'),
    ('e2000000-0000-0000-0000-000000000005', 'x5@andrew.cmu.edu', '{"andrew_id": "DIRCHARLIE"}'),
    ('e2000000-0000-0000-0000-000000000006', 'x6@andrew.cmu.edu', '{"andrew_id": "dir_pct%"}'),
    ('e2000000-0000-0000-0000-000000000007', 'x7@andrew.cmu.edu', '{"andrew_id": "dirxpctx"}');
UPDATE profiles SET role = 'admin' WHERE id = 'e2000000-0000-0000-0000-000000000003';
UPDATE profiles SET role = 'super_admin' WHERE id = 'e2000000-0000-0000-0000-000000000005';

SET LOCAL ROLE service_role;

-- A filter keeps the stored spelling and sorts A to Z, ignoring case; the
-- pair that differs only in case is ordered by its stored bytes.
SELECT pg_temp.check_true(
    (SELECT array_agg(andrew_id) FROM public.admin_list_users('DIR', NULL, 100))
    = ARRAY['dir_pct%', 'diralpha', 'DirBeta', 'dirbeta', 'DIRCHARLIE', 'dirxpctx', 'dirzed'],
    'filtered accounts are ordered by Andrew ID ignoring case, stored spelling kept');
SELECT pg_temp.check_true(
    (SELECT array_agg(role ORDER BY lower(andrew_id)) FROM public.admin_list_users('dir', NULL, 100)
     WHERE andrew_id IN ('diralpha', 'DIRCHARLIE', 'dirzed'))
    = ARRAY['admin', 'super_admin', 'user'],
    'every role is listed');

-- Batches resume after the last Andrew ID, including between the case pair.
SELECT pg_temp.check_true(
    (SELECT array_agg(andrew_id) FROM public.admin_list_users('dir', 'DirBeta', 2))
    = ARRAY['dirbeta', 'DIRCHARLIE'],
    'a batch starts after the cursor and stops at the limit');
SELECT pg_temp.check_true(
    NOT EXISTS (SELECT 1 FROM public.admin_list_users('dir', 'dirzed', 10)),
    'the batch after the last account is empty');

-- The filter is a plain substring: % and _ only match themselves.
SELECT pg_temp.check_true(
    (SELECT array_agg(andrew_id) FROM public.admin_list_users('_pct%', NULL, 10)) = ARRAY['dir_pct%'],
    'wildcard characters in the filter are literal');
SELECT pg_temp.check_true(
    NOT EXISTS (SELECT 1 FROM public.admin_list_users('nobody-matches-this', NULL, 10)),
    'a filter with no match returns nothing');

-- Without a filter every profile is listed once, in order, across batches.
CREATE TEMP TABLE directory_walk (n serial, andrew_id text) ON COMMIT DROP;
DO $$
DECLARE
    v_after text;
    v_last text;
BEGIN
    LOOP
        v_last := NULL;
        INSERT INTO directory_walk (andrew_id)
        SELECT u.andrew_id FROM public.admin_list_users('  ', v_after, 3) AS u;
        SELECT andrew_id INTO v_last FROM directory_walk ORDER BY n DESC LIMIT 1;
        EXIT WHEN v_last IS NOT DISTINCT FROM v_after;
        v_after := v_last;
    END LOOP;
END $$;
SELECT pg_temp.check_true(
    (SELECT count(*) FROM directory_walk) = (SELECT count(*) FROM public.profiles)
    AND (SELECT count(DISTINCT andrew_id) FROM directory_walk) = (SELECT count(*) FROM public.profiles),
    'batches of three list every profile exactly once');
SELECT pg_temp.check_true(
    (SELECT array_agg(andrew_id ORDER BY n) FROM directory_walk)
    = (SELECT array_agg(andrew_id ORDER BY lower(andrew_id) COLLATE "C", andrew_id COLLATE "C")
       FROM public.profiles),
    'batches follow the case-insensitive order');

-- The limit is clamped to 1 to 1000.
SELECT pg_temp.check_true(
    (SELECT count(*) FROM public.admin_list_users('dir', NULL, 0)) = 1,
    'a limit below one returns one row');
RESET ROLE;

-- API roles cannot call it, with or without a session.
SET LOCAL ROLE anon;
SELECT pg_temp.reject($q$SELECT * FROM public.admin_list_users(NULL, NULL, 10)$q$, 'permission denied');
RESET ROLE;
SELECT set_config('request.jwt.claims',
    '{"sub": "e2000000-0000-0000-0000-000000000005", "role": "authenticated"}', true);
SET LOCAL ROLE authenticated;
SELECT pg_temp.reject($q$SELECT * FROM public.admin_list_users(NULL, NULL, 10)$q$, 'permission denied');
RESET ROLE;
SELECT set_config('request.jwt.claims', '', true);

ROLLBACK;

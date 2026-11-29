\ir governance_fixture.sql

SELECT pg_temp.check_true(
    NOT has_function_privilege('anon', 'public.place_multichoice_bet(uuid,uuid,uuid,numeric)', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'public.place_multichoice_bet(uuid,uuid,uuid,numeric)', 'EXECUTE')
    AND NOT has_function_privilege('service_role', 'public.place_multichoice_bet(uuid,uuid,uuid,numeric)', 'EXECUTE'),
    'API roles cannot execute option placement'
);

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '90000000-0000-0000-0000-000000000002', true);

SELECT pg_temp.reject_sql($q$
    INSERT INTO markets (title, description, creator_id, close_at, resolution_criteria, market_type)
    VALUES ('New options', 'Fixture', auth.uid(), now() + interval '1 day', 'Fixture', 'multichoice')
$q$, 'permission denied');
SELECT pg_temp.reject_sql($q$
    INSERT INTO markets (title, description, creator_id, close_at, resolution_criteria, market_type)
    VALUES ('New binary', 'Fixture', auth.uid(), now() + interval '1 day', 'Fixture', 'binary')
$q$, 'permission denied');

SELECT pg_temp.reject_sql($q$
    INSERT INTO bets (user_id, market_id, option_id, amount)
    VALUES (auth.uid(), '91000000-0000-0000-0000-000000000002', '92000000-0000-0000-0000-000000000001', 10)
$q$, 'permission denied');

SELECT pg_temp.reject_sql($q$
    SELECT place_multichoice_bet(auth.uid(), '91000000-0000-0000-0000-000000000002',
        '92000000-0000-0000-0000-000000000001', 10)
$q$, 'permission denied');

SELECT pg_temp.reject_sql($q$
    SELECT place_bet(auth.uid(), '91000000-0000-0000-0000-000000000002', 'YES', 10)
$q$, 'permission denied');

RESET ROLE;
SET LOCAL ROLE service_role;
INSERT INTO markets (title, description, creator_id, close_at, resolution_criteria, market_type)
VALUES ('New binary', 'Fixture', '90000000-0000-0000-0000-000000000002', now() + interval '1 day', 'Fixture', 'binary');
SELECT pg_temp.reject_sql($q$
    SELECT place_bet('90000000-0000-0000-0000-000000000002', '91000000-0000-0000-0000-000000000002', 'YES', 10)
$q$, 'Only binary YES/NO markets are supported.');
RESET ROLE;
SET LOCAL ROLE authenticated;

SELECT set_config('request.jwt.claim.sub', '90000000-0000-0000-0000-000000000004', true);
SELECT pg_temp.reject_sql($q$
    INSERT INTO market_options (market_id, label)
    VALUES ('91000000-0000-0000-0000-000000000002', 'New option')
$q$, 'permission denied');
SELECT pg_temp.reject_sql($q$
    UPDATE markets SET market_type = 'multichoice', multichoice_type = 'exclusive'
    WHERE id = '91000000-0000-0000-0000-000000000001'
$q$, 'permission denied');

RESET ROLE;
SELECT pg_temp.reject_sql($q$
    UPDATE markets SET market_type = 'multichoice', multichoice_type = 'exclusive'
    WHERE id = '91000000-0000-0000-0000-000000000001'
$q$, 'Market type is fixed after creation.');
SELECT pg_temp.check_true(
    (SELECT tartan_coin_balance = 1000 FROM profiles WHERE id = '90000000-0000-0000-0000-000000000002')
    AND (SELECT yes_pool_total = 0 AND no_pool_total = 0 FROM markets WHERE id = '91000000-0000-0000-0000-000000000002')
    AND (SELECT pool_total = 0 FROM market_options WHERE id = '92000000-0000-0000-0000-000000000001')
    AND NOT EXISTS (SELECT 1 FROM bets WHERE market_id = '91000000-0000-0000-0000-000000000002')
    AND NOT EXISTS (SELECT 1 FROM transactions WHERE market_id = '91000000-0000-0000-0000-000000000002'),
    'Rejected requests preserve the balance, market pools, bets and ledger'
);
ROLLBACK;

\ir governance_fixture.sql
\set market 91000000-0000-0000-0000-000000000001
\set option_market 91000000-0000-0000-0000-000000000002
\set option 92000000-0000-0000-0000-000000000001
\set bettor 90000000-0000-0000-0000-000000000002
\set late_bettor 90000000-0000-0000-0000-000000000003
\set admin 90000000-0000-0000-0000-000000000004
SELECT place_bet(:'bettor',:'market','YES',20);
SELECT place_multichoice_bet(:'bettor',:'option_market',:'option',30);

-- A failed attempt rolls back with its savepoint and records nothing, so it can be retried.
SELECT pg_temp.reject_sql(format('SELECT admin_backroll_market(%L,%L,now(),true)',:'market',:'bettor'),'Only admins can perform backroll');
UPDATE market_options SET pool_total=0 WHERE id=:'option';
SELECT pg_temp.reject_sql(format('SELECT admin_backroll_market(%L,%L,now()-interval ''1 hour'',true)',:'option_market',:'admin'),'Option pool accounting mismatch');
SELECT pg_temp.check_true((SELECT backrolled_at IS NULL AND backroll_cutoff_at IS NULL AND status='open' AND close_at>now()
    FROM markets WHERE id=:'option_market'),'failed backroll leaves no record and keeps the market open');
SELECT pg_temp.check_true((SELECT count(*)=1 FROM bets WHERE market_id=:'option_market'),'failed backroll keeps the bet');
SELECT pg_temp.check_true((SELECT tartan_coin_balance=950 FROM profiles WHERE id=:'bettor'),'failed backroll refunds nothing');
UPDATE market_options SET pool_total=30 WHERE id=:'option';

-- The retry succeeds, closes the market and records the result on the market row.
SELECT pg_temp.check_true((SELECT (r->>'bets_cancelled')::int=1 AND (r->>'total_refunded')::numeric=30 AND r->>'status'='closed'
    FROM admin_backroll_market(:'option_market',:'admin',now()-interval '1 hour',true) r),'retry after failure backrolls');
SELECT pg_temp.check_true((SELECT status='closed' AND close_at=now()-interval '1 hour' AND backrolled_at=now()
    AND backrolled_by=:'admin' AND backroll_cutoff_at=now()-interval '1 hour'
    AND backroll_bets_cancelled=1 AND backroll_total_refunded=30
    FROM markets WHERE id=:'option_market'),'closing backroll records its result');

-- Leaving the market open still completes the market's one backroll.
SELECT admin_backroll_market(:'market',:'admin',now()-interval '1 hour',false);
SELECT pg_temp.check_true((SELECT status='open' AND close_at>now() AND backrolled_at IS NOT NULL
    AND backroll_bets_cancelled=1 AND backroll_total_refunded=20
    FROM markets WHERE id=:'market'),'open backroll records its result and keeps close_at');
SELECT pg_temp.check_true((SELECT tartan_coin_balance=1000 FROM profiles WHERE id=:'bettor'),'refund restores wallet');
SELECT pg_temp.check_true((SELECT pool_total=0 FROM market_options WHERE id=:'option'),'option pool refunded');
SELECT pg_temp.check_true((SELECT bool_and(yes_pool_total=0 AND no_pool_total=0) FROM markets WHERE id::text LIKE '91000000-%'),'binary pools refunded, option refunds do not alter binary pools');
SELECT pg_temp.check_true((SELECT sum(amount)=0 AND count(*)=4 FROM transactions WHERE market_id::text LIKE '91000000-%'),'one debit and refund per bet');
SELECT pg_temp.check_true((SELECT count(*)=0 FROM bets WHERE market_id::text LIKE '91000000-%'),'refunded bets removed');

-- Repeat requests are refused, including an earlier cutoff that would reach a later bet or move close_at.
SELECT place_bet(:'late_bettor',:'market','NO',15);
SELECT pg_temp.reject_sql(format('SELECT admin_backroll_market(%L,%L,now()-interval ''2 hours'',true)',:'market',:'admin'),'Market has already been backrolled');
SELECT pg_temp.reject_sql(format('SELECT admin_backroll_market(%L,%L,now()-interval ''1 hour'',false)',:'market',:'admin'),'Market has already been backrolled');
SELECT pg_temp.reject_sql(format('SELECT admin_backroll_market(%L,%L,now()-interval ''2 hours'',true)',:'option_market',:'admin'),'Market has already been backrolled');
SELECT pg_temp.check_true((SELECT count(*)=1 FROM bets WHERE market_id=:'market' AND user_id=:'late_bettor'),'repeat request cancels no further bets');
SELECT pg_temp.check_true((SELECT tartan_coin_balance=985 FROM profiles WHERE id=:'late_bettor'),'repeat request refunds nothing');
SELECT pg_temp.check_true((SELECT status='open' AND close_at>now() AND no_pool_total=15 AND backroll_bets_cancelled=1
    FROM markets WHERE id=:'market'),'repeat request keeps the market, its pools and its record');
SELECT pg_temp.check_true((SELECT close_at=now()-interval '1 hour' AND backroll_cutoff_at=now()-interval '1 hour'
    FROM markets WHERE id=:'option_market'),'repeat request on a closed market keeps its close date');
SELECT pg_temp.reject_sql($$INSERT INTO markets (title,description,creator_id,close_at,resolution_criteria,market_type,backrolled_at)
    VALUES ('Partial','Fixture','90000000-0000-0000-0000-000000000001',now()+interval '1 day','Fixture','binary',now())$$,'markets_backroll_record_check');
SELECT pg_temp.reject_sql(format('UPDATE markets SET backroll_bets_cancelled=NULL WHERE id=%L',:'market'),'markets_backroll_record_check');
SELECT pg_temp.reject_sql(format('UPDATE markets SET backroll_total_refunded=NULL WHERE id=%L',:'market'),'markets_backroll_record_check');

-- A successful backroll with no bets still records both zeroes.
INSERT INTO markets (title,description,creator_id,close_at,resolution_criteria,status,market_type)
VALUES ('Empty market','Fixture',:'admin',now()+interval '1 day','Fixture','open','binary')
RETURNING id AS empty_market \gset
SELECT admin_backroll_market(:'empty_market',:'admin',now(),false);
SELECT pg_temp.check_true((SELECT backrolled_at IS NOT NULL AND backroll_bets_cancelled=0 AND backroll_total_refunded=0
    FROM markets WHERE id=:'empty_market'),'empty backroll records zero cancelled bets and zero refund');

UPDATE markets SET status='pending_resolution',proposed_outcome='YES',dispute_deadline=now()+interval '1 day' WHERE id=:'market';
SELECT file_dispute(:'market',:'bettor','Refunded bettor requests review.');
SELECT pg_temp.check_true((SELECT submitter_id=:'bettor' AND explanation='Refunded bettor requests review.' FROM dispute_submissions WHERE market_id=:'market'),'refunded bettor can file an explanation under the market');
SELECT pg_temp.reject_sql(format('SELECT cast_dispute_vote(%L,%L,%L)',(SELECT id FROM disputes WHERE market_id=:'market'),:'bettor','YES'),'placed bets cannot');
SELECT cast_dispute_vote(id,'90000000-0000-0000-0000-000000000005','YES') FROM disputes WHERE market_id=:'market';
ROLLBACK;

\ir governance_fixture.sql
\set market 91000000-0000-0000-0000-000000000001
\set option_market 91000000-0000-0000-0000-000000000002
\set pending 91000000-0000-0000-0000-000000000010
\set creator 90000000-0000-0000-0000-000000000001
\set bettor 90000000-0000-0000-0000-000000000002
\set admin 90000000-0000-0000-0000-000000000004

-- Each server-only RPC denies both public API roles, including implicit PUBLIC grants.
SELECT pg_temp.check_true(
    bool_and(NOT has_function_privilege('anon', signature, 'EXECUTE')
         AND NOT has_function_privilege('authenticated', signature, 'EXECUTE')
         AND has_function_privilege('service_role', signature, 'EXECUTE')),
    'trusted RPCs require the service role'
)
FROM unnest(ARRAY[
    'public.admin_backroll_market(uuid,uuid,timestamptz,boolean)',
    'public.cast_community_vote(uuid,uuid,text)',
    'public.cast_dispute_vote(uuid,uuid,text)',
    'public.check_and_award_badges(uuid)',
    'public.check_claim_eligibility(uuid)',
    'public.claim_daily_tartan_coins(uuid)',
    'public.close_expired_market(uuid)',
    'public.create_market_notification(uuid,text,text,text,uuid,jsonb)',
    'public.escalate_to_admin_review(uuid)',
    'public.expire_market_proposal(uuid)',
    'public.finalize_resolution(uuid,text)',
    'public.get_user_badge_stats(uuid)',
    'public.place_bet(uuid,uuid,text,numeric)',
    'public.propose_resolution(uuid,text,uuid)',
    'public.review_market(uuid,uuid,text,text,jsonb)',
    'public.send_resolution_reminders()'
]) AS rpc(signature);

SELECT pg_temp.check_true(
    bool_and(NOT has_table_privilege(actor, target, privilege)), 'no direct balance, vote or ledger writes'
)
FROM unnest(ARRAY['anon','authenticated']) AS roles(actor)
CROSS JOIN unnest(ARRAY['public.profiles','public.bets','public.transactions','public.user_badges',
                       'public.community_votes','public.resolution_votes','public.disputes']) AS tables(target)
CROSS JOIN unnest(ARRAY['INSERT','UPDATE','DELETE','TRUNCATE','TRIGGER','REFERENCES']) AS grants(privilege);

SELECT pg_temp.check_true(
    NOT has_any_column_privilege('authenticated', 'public.profiles', 'UPDATE')
    AND NOT has_any_column_privilege('anon', 'public.profiles', 'UPDATE')
    AND NOT has_any_column_privilege('authenticated', 'public.markets', 'UPDATE')
    AND NOT has_any_column_privilege('authenticated', 'public.markets', 'INSERT')
    AND has_table_privilege('service_role', 'public.markets', 'INSERT')
    AND NOT has_column_privilege('service_role', 'public.profiles', 'andrew_id', 'UPDATE')
    AND has_column_privilege('service_role', 'public.profiles', 'username', 'UPDATE')
    AND NOT has_table_privilege('service_role', 'public.transactions', 'INSERT')
    AND has_column_privilege('authenticated', 'public.notifications', 'is_read', 'UPDATE'),
    'sensitive data stays behind RPCs while the owner can mark notifications read'
);

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', :'bettor', true);
SELECT pg_temp.reject_sql(format('SELECT file_dispute(%L, %L, %L)', :'market', :'creator', 'Forged'), 'signed-in user');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '', true);

INSERT INTO markets (id,title,description,creator_id,close_at,resolution_criteria,status,market_type)
VALUES (:'pending','Proposal','Original description',:'creator',clock_timestamp()+interval '10 minutes',
        'Fixture','pending_review','binary');
SELECT close_at AS original_close_at FROM markets WHERE id=:'pending' \gset

SET LOCAL ROLE service_role;
SELECT pg_temp.reject_sql(
    format('SELECT review_market(%L,%L,%L,%L,%L)', :'pending', :'admin', 'deny', ' ', '{"title":"Rejected edit"}'),
    'Notes are required'
);
SELECT pg_temp.check_true((SELECT title='Proposal' AND status='pending_review' AND reviewed_by IS NULL
    FROM markets WHERE id=:'pending'), 'failed review leaves every edit and decision uncommitted');
SELECT pg_temp.reject_sql(
    format('SELECT review_market(%L,%L,%L,%L,%L)', :'pending', :'admin', 'approve', NULL, '{"close_at":"2000-01-01"}'),
    'close date has passed'
);
SELECT pg_temp.check_true(
    review_market(:'pending', :'admin', 'approve', 'Looks good', '{"title":"Approved edit"}') @>
        jsonb_build_object('title', 'Approved edit', 'status', 'open', 'reviewed_by', :'admin',
                           'close_at', :'original_close_at'::timestamptz),
    'returns the reviewed row with unchanged close date'
);
SELECT pg_temp.reject_sql(
    format('SELECT review_market(%L,%L,%L,%L,%L)', :'pending', :'admin', 'deny', 'Second action', '{"title":"Losing edit"}'),
    'not pending'
);
SELECT pg_temp.check_true((SELECT title='Approved edit' AND status='open' FROM markets WHERE id=:'pending'),
    'a later reviewer cannot overwrite the committed edit');
RESET ROLE;

-- A transaction whose clock predates close cannot use its old timestamp to place bets.
UPDATE markets SET close_at=clock_timestamp()+interval '50 milliseconds' WHERE id IN (:'market', :'option_market');
SELECT pg_sleep(0.1);
SELECT pg_temp.reject_sql(format('SELECT place_bet(%L,%L,%L,10)', :'bettor', :'market', 'YES'), 'Market has closed');
SELECT pg_temp.reject_sql(
    format('SELECT place_multichoice_bet(%L,%L,%L,10)', :'bettor', :'option_market', '92000000-0000-0000-0000-000000000001'),
    'Market has closed'
);
SELECT pg_temp.check_true(
    (SELECT bool_and(status='open' AND yes_pool_total=0 AND no_pool_total=0) FROM markets WHERE id IN (:'market', :'option_market'))
    AND (SELECT pool_total=0 FROM market_options WHERE market_id=:'option_market')
    AND (SELECT tartan_coin_balance=1000 FROM profiles WHERE id=:'bettor')
    AND NOT EXISTS (SELECT FROM bets WHERE market_id IN (:'market', :'option_market'))
    AND NOT EXISTS (SELECT FROM transactions WHERE market_id IN (:'market', :'option_market')),
    'late bets do not change wallets, pools, market state, or ledger'
);

SELECT close_expired_market(:'market');
SELECT pg_temp.check_true(send_resolution_reminders()=1, 'only the stored closed market receives a reminder');
SELECT pg_temp.check_true(send_resolution_reminders()=0, 'another call within 24 hours reports no sends');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', :'bettor', true);
SELECT pg_temp.check_true(get_unread_notification_count(:'creator')=0, 'another user cannot read the creator unread count');
SELECT set_config('request.jwt.claim.sub', :'creator', true);
SELECT pg_temp.check_true(get_unread_notification_count(:'creator')=1, 'creator can read their unread count');
DELETE FROM notifications WHERE market_id=:'market';
RESET ROLE;
SELECT pg_temp.check_true(send_resolution_reminders()=0, 'notification deletion does not reopen the dispatch window');
UPDATE markets SET resolution_reminder_sent_at=clock_timestamp()-interval '25 hours' WHERE id=:'market';
ALTER TABLE notifications ADD CONSTRAINT injected_reminder_failure CHECK (type <> 'resolution_reminder') NOT VALID;
SELECT pg_temp.reject_sql('SELECT send_resolution_reminders()', 'injected_reminder_failure');
ALTER TABLE notifications DROP CONSTRAINT injected_reminder_failure;
SELECT pg_temp.check_true(send_resolution_reminders()=1, 'an insert failure leaves the reminder eligible for retry');

SELECT propose_resolution(:'market', 'YES', :'creator');
SELECT pg_temp.reject_sql(format('SELECT finalize_resolution(%L,%L)', :'market', 'YES'), 'window has not ended');
UPDATE markets SET dispute_deadline=clock_timestamp()-interval '1 second' WHERE id=:'market';
SELECT pg_temp.reject_sql(format('SELECT finalize_resolution(%L,%L)', :'market', 'NO'), 'match the creator proposal');
SELECT finalize_resolution(:'market', 'YES');
ROLLBACK;

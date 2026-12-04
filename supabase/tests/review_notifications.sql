-- Review request notifications (#145): an admin sees a market_submitted
-- notification, in the list and the unread count, only while its market is
-- pending review. Also covers a creator who loses their admin role.
-- Everything rolls back.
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
-- What the user sees, read under their own role and row-level security: the
-- markets of their visible review requests and their unread count.
CREATE FUNCTION pg_temp.expect_requests(p_user uuid, p_markets text, p_unread integer, message text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    v_markets text;
    v_unread integer;
BEGIN
    PERFORM set_config('request.jwt.claim.sub', p_user::text, true);
    SET LOCAL ROLE authenticated;
    SELECT coalesce(string_agg(right(market_id::text, 1), ',' ORDER BY market_id), '') INTO v_markets
    FROM notifications WHERE type = 'market_submitted';
    v_unread := get_unread_notification_count(p_user);
    RESET ROLE;
    PERFORM set_config('request.jwt.claim.sub', '', true);
    PERFORM pg_temp.check_true(v_markets = p_markets AND v_unread = p_unread,
        format('%s: requests for markets [%s] with %s unread, expected [%s] with %s',
               message, v_markets, v_unread, p_markets, p_unread));
END $$;
CREATE FUNCTION pg_temp.notify_admins(p_market uuid) RETURNS void
LANGUAGE plpgsql AS $$ BEGIN
    PERFORM set_config('request.jwt.claim.sub', 'e1000000-0000-0000-0000-000000000001', true);
    SET LOCAL ROLE authenticated;
    PERFORM notify_admins_market_submitted(p_market);
    RESET ROLE;
    PERFORM set_config('request.jwt.claim.sub', '', true);
END $$;

-- A creator, an admin and a super admin.
INSERT INTO auth.users (id, email) VALUES
    ('e1000000-0000-0000-0000-000000000001', 'reviewcreator@andrew.cmu.edu'),
    ('e1000000-0000-0000-0000-000000000002', 'reviewadmin@andrew.cmu.edu'),
    ('e1000000-0000-0000-0000-000000000003', 'reviewsuper@andrew.cmu.edu');
UPDATE profiles SET role = 'admin' WHERE id = 'e1000000-0000-0000-0000-000000000002';
UPDATE profiles SET role = 'super_admin' WHERE id = 'e1000000-0000-0000-0000-000000000003';

INSERT INTO markets (id, title, description, creator_id, close_at, resolution_criteria, status, market_type)
SELECT ('e2000000-0000-0000-0000-00000000000' || n)::uuid, 'Review fixture ' || n, 'Fixture',
       'e1000000-0000-0000-0000-000000000001', now() + interval '2 days', 'Fixture', 'pending_review', 'binary'
FROM generate_series(1, 3) AS n;

-- The creator is also an admin when they submit the first proposal.
UPDATE profiles SET role = 'admin' WHERE id = 'e1000000-0000-0000-0000-000000000001';
SELECT pg_temp.notify_admins('e2000000-0000-0000-0000-000000000001');
SELECT pg_temp.expect_requests('e1000000-0000-0000-0000-000000000001', '1', 1, 'admin creator before demotion');
UPDATE profiles SET role = 'user' WHERE id = 'e1000000-0000-0000-0000-000000000001';
SELECT pg_temp.expect_requests('e1000000-0000-0000-0000-000000000001', '', 0, 'creator after demotion');
SELECT set_config('request.jwt.claim.sub', 'e1000000-0000-0000-0000-000000000001', true);
SET LOCAL ROLE authenticated;
SELECT pg_temp.check_true(EXISTS (SELECT 1 FROM markets
    WHERE id = 'e2000000-0000-0000-0000-000000000001' AND status = 'pending_review'),
    'former admin can still read their pending proposal');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '', true);

SELECT pg_temp.notify_admins('e2000000-0000-0000-0000-000000000002');
SELECT pg_temp.expect_requests('e1000000-0000-0000-0000-000000000002', '1,2', 2, 'admin before review');
SELECT pg_temp.expect_requests('e1000000-0000-0000-0000-000000000003', '1,2', 2, 'super admin before review');

-- The admin opens both requests: they are read but stay listed.
UPDATE notifications SET is_read = true
WHERE user_id = 'e1000000-0000-0000-0000-000000000002' AND type = 'market_submitted';
SELECT pg_temp.expect_requests('e1000000-0000-0000-0000-000000000002', '1,2', 0, 'read requests');

-- Reviews that fail leave the market pending and the requests visible.
SELECT pg_temp.reject($q$SELECT review_market('e2000000-0000-0000-0000-000000000001',
    'e1000000-0000-0000-0000-000000000002', 'deny', '  ')$q$, 'Notes are required');
SELECT pg_temp.reject($q$SELECT review_market('e2000000-0000-0000-0000-000000000001',
    'e1000000-0000-0000-0000-000000000001', 'approve')$q$, 'Only admins');
SELECT pg_temp.reject($q$SELECT review_market('e2000000-0000-0000-0000-000000000001',
    'e1000000-0000-0000-0000-000000000002', 'approve', NULL,
    jsonb_build_object('close_at', now() - interval '1 minute'))$q$, 'close date has passed');
SELECT pg_temp.expect_requests('e1000000-0000-0000-0000-000000000002', '1,2', 0, 'read requests after failed reviews');
SELECT pg_temp.expect_requests('e1000000-0000-0000-0000-000000000003', '1,2', 2, 'unread requests after failed reviews');

-- Approval clears market 1's request, read or unread, for both recipients.
SELECT review_market('e2000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-000000000002', 'approve');
SELECT create_market_notification('e1000000-0000-0000-0000-000000000001', 'market_approved', 'Market Approved',
    'Your market was approved.', 'e2000000-0000-0000-0000-000000000001');
SELECT pg_temp.expect_requests('e1000000-0000-0000-0000-000000000002', '2', 0, 'reviewer after approval');
SELECT pg_temp.expect_requests('e1000000-0000-0000-0000-000000000003', '2', 1, 'other admin after approval');

-- Denial clears market 2's request the same way.
SELECT review_market('e2000000-0000-0000-0000-000000000002', 'e1000000-0000-0000-0000-000000000003', 'deny',
    'Too vague to resolve');
SELECT create_market_notification('e1000000-0000-0000-0000-000000000001', 'market_denied', 'Market Not Approved',
    'Admin Feedback: Too vague to resolve', 'e2000000-0000-0000-0000-000000000002');
SELECT pg_temp.expect_requests('e1000000-0000-0000-0000-000000000002', '', 0, 'other admin after denial');
SELECT pg_temp.expect_requests('e1000000-0000-0000-0000-000000000003', '', 0, 'reviewer after denial');

-- A request written after its review has committed is never shown.
SELECT review_market('e2000000-0000-0000-0000-000000000003', 'e1000000-0000-0000-0000-000000000002', 'approve');
SELECT pg_temp.notify_admins('e2000000-0000-0000-0000-000000000003');
SELECT pg_temp.expect_requests('e1000000-0000-0000-0000-000000000002', '', 0, 'request after review');
SELECT pg_temp.expect_requests('e1000000-0000-0000-0000-000000000003', '', 0, 'request after review');

-- The creator still sees both outcomes, including the review feedback.
SELECT set_config('request.jwt.claim.sub', 'e1000000-0000-0000-0000-000000000001', true);
SET LOCAL ROLE authenticated;
SELECT pg_temp.check_true((SELECT string_agg(type, ',' ORDER BY type) FROM notifications)
    = 'market_approved,market_denied', 'creator sees the review outcomes');
SELECT pg_temp.check_true((SELECT body LIKE '%Too vague to resolve%' FROM notifications WHERE type = 'market_denied'),
    'creator sees the denial feedback');
SELECT pg_temp.check_true(get_unread_notification_count('e1000000-0000-0000-0000-000000000001') = 2,
    'creator unread count');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '', true);

-- The decisions remain on the markets, and the request rows remain stored.
SELECT pg_temp.check_true((SELECT string_agg(status || ':' || right(reviewed_by::text, 1), ',' ORDER BY id)
    FROM markets WHERE id::text LIKE 'e2000000-%') = 'open:2,denied:3,open:2', 'review history');
SET LOCAL ROLE service_role;
SELECT pg_temp.check_true((SELECT count(*) = 7 FROM notifications WHERE type = 'market_submitted'
    AND user_id::text LIKE 'e1000000-%'), 'service role reads every stored request');
RESET ROLE;
ROLLBACK;

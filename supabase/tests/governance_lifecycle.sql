\ir governance_fixture.sql
-- Time-based lifecycle transitions run in the database under a market lock.
INSERT INTO markets (id,title,description,creator_id,close_at,resolution_criteria,status,market_type)
VALUES ('91000000-0000-0000-0000-000000000010','Unreviewed','Fixture',
 '90000000-0000-0000-0000-000000000001',now()+interval '1 day','Fixture','pending_review','binary');

-- An unexpired proposal stays in review.
SELECT pg_temp.reject_sql($q$SELECT expire_market_proposal('91000000-0000-0000-0000-000000000010')$q$,'has not expired');
UPDATE markets SET close_at=now()-interval '1 second' WHERE id='91000000-0000-0000-0000-000000000010';
SELECT expire_market_proposal('91000000-0000-0000-0000-000000000010');
SELECT pg_temp.check_true((SELECT status='denied' AND reviewed_by IS NULL AND review_date IS NOT NULL
 AND review_notes LIKE 'Market expired before review.%' FROM markets WHERE id='91000000-0000-0000-0000-000000000010'),
 'expired proposal denied without a reviewer');
SELECT pg_temp.reject_sql($q$SELECT expire_market_proposal('91000000-0000-0000-0000-000000000010')$q$,'has not expired');
SELECT pg_temp.reject_sql($q$SELECT expire_market_proposal('91000000-0000-0000-0000-000000000001')$q$,'has not expired');

-- Community vote: escalates only after the window, and only without a decision.
UPDATE markets SET status='pending_resolution', resolution_window_end=now()+interval '1 hour'
WHERE id='91000000-0000-0000-0000-000000000001';
SELECT pg_temp.reject_sql($q$SELECT escalate_to_admin_review('91000000-0000-0000-0000-000000000001')$q$,'has not ended');
UPDATE markets SET resolution_window_end=now()-interval '1 second' WHERE id='91000000-0000-0000-0000-000000000001';
INSERT INTO community_votes (market_id,voter_id,selected_outcome)
SELECT '91000000-0000-0000-0000-000000000001', id, 'YES' FROM profiles
WHERE id::text IN ('90000000-0000-0000-0000-000000000002','90000000-0000-0000-0000-000000000003','90000000-0000-0000-0000-000000000005');
SELECT pg_temp.reject_sql($q$SELECT escalate_to_admin_review('91000000-0000-0000-0000-000000000001')$q$,'reached a decision');
DELETE FROM community_votes WHERE voter_id='90000000-0000-0000-0000-000000000005';
SELECT escalate_to_admin_review('91000000-0000-0000-0000-000000000001');
SELECT pg_temp.check_true((SELECT status='admin_review' FROM markets WHERE id='91000000-0000-0000-0000-000000000001'),
 'inconclusive community vote escalates');
SELECT pg_temp.reject_sql($q$SELECT escalate_to_admin_review('91000000-0000-0000-0000-000000000001')$q$,'no vote to escalate');

-- Dispute vote: same rule against the case's voting deadline.
UPDATE markets SET status='disputed', proposed_outcome='YES' WHERE id='91000000-0000-0000-0000-000000000002';
INSERT INTO disputes (market_id,voting_deadline) VALUES ('91000000-0000-0000-0000-000000000002',now()+interval '1 hour');
SELECT pg_temp.reject_sql($q$SELECT escalate_to_admin_review('91000000-0000-0000-0000-000000000002')$q$,'has not ended');
UPDATE disputes SET voting_deadline=now()-interval '1 second' WHERE market_id='91000000-0000-0000-0000-000000000002';
SELECT escalate_to_admin_review('91000000-0000-0000-0000-000000000002');
SELECT pg_temp.check_true((SELECT status='admin_review' FROM markets WHERE id='91000000-0000-0000-0000-000000000002'),
 'dispute without quorum escalates');
ROLLBACK;

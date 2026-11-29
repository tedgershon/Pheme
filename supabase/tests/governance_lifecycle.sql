\ir governance_fixture.sql
-- Time-based lifecycle transitions run in the database under a market lock.
INSERT INTO markets (id,title,description,creator_id,close_at,resolution_criteria,status)
VALUES ('91000000-0000-0000-0000-000000000010','Unreviewed','Fixture',
 '90000000-0000-0000-0000-000000000001',now()+interval '1 day','Fixture','pending_review');

-- An unexpired proposal stays in review.
SELECT pg_temp.reject_sql($q$SELECT expire_market_proposal('91000000-0000-0000-0000-000000000010')$q$,'has not expired');
UPDATE markets SET close_at=now()-interval '1 second' WHERE id='91000000-0000-0000-0000-000000000010';
SELECT expire_market_proposal('91000000-0000-0000-0000-000000000010');
SELECT pg_temp.check_true((SELECT status='denied' AND reviewed_by IS NULL AND review_date IS NOT NULL
 AND review_notes LIKE 'Market expired before review.%' FROM markets WHERE id='91000000-0000-0000-0000-000000000010'),
 'expired proposal denied without a reviewer');
SELECT pg_temp.reject_sql($q$SELECT expire_market_proposal('91000000-0000-0000-0000-000000000010')$q$,'has not expired');
SELECT pg_temp.reject_sql($q$SELECT expire_market_proposal('91000000-0000-0000-0000-000000000001')$q$,'has not expired');
ROLLBACK;

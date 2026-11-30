"""Concurrent direct RPC regression cases on the migration harness database."""

from concurrent.futures import ThreadPoolExecutor


def verify(psql, read_sql):
    # The caller owns the fixed disposable database; these rows never reach hosted DBs.
    psql(read_sql('supabase/tests/governance_fixture.sql').replace('BEGIN;', '', 1))
    market = '91000000-0000-0000-0000-000000000001'
    option_market = '91000000-0000-0000-0000-000000000002'
    bettor = '90000000-0000-0000-0000-000000000002'
    admin = '90000000-0000-0000-0000-000000000004'
    psql(f"""
        SELECT place_bet('{bettor}','{market}','YES',100);
        SELECT place_multichoice_bet('{bettor}','{option_market}','92000000-0000-0000-0000-000000000001',30);
        UPDATE markets SET status='pending_resolution', resolution_window_end=now()-interval '1 hour' WHERE id='{market}';
        INSERT INTO community_votes (market_id,voter_id,selected_outcome)
        SELECT '{market}',id,'YES' FROM profiles WHERE id::text IN (
          '{bettor}','90000000-0000-0000-0000-000000000003','90000000-0000-0000-0000-000000000005');
    """)
    def finalize(_):
        return psql(f"SET statement_timeout='15s'; SELECT finalize_resolution('{market}','YES')->>'outcome';")

    def backroll(hours):
        # Later requests use earlier cutoffs; none may cancel more or move close_at.
        try:
            psql(f"SET statement_timeout='15s'; SELECT admin_backroll_market('{option_market}','{admin}',now()-interval '{hours} hours',{str(hours > 3).lower()});")
            return True
        except RuntimeError as error:
            assert 'already been backrolled' in str(error), error
            return False

    with ThreadPoolExecutor(max_workers=6) as pool:
        assert list(pool.map(finalize, range(6))) == ['YES'] * 6
        assert sum(pool.map(backroll, range(1, 7))) == 1
    assert psql(f"SELECT backrolled_at IS NOT NULL AND backroll_bets_cancelled=1 AND backroll_total_refunded=30 FROM markets WHERE id='{option_market}'") == 't'
    assert psql(f"SELECT (status='closed') = (close_at=backroll_cutoff_at) FROM markets WHERE id='{option_market}'") == 't'
    assert psql(f"SELECT count(*) FROM transactions WHERE market_id='{market}' AND transaction_type='payout'") == '1'
    assert psql(f"SELECT count(*) FROM transactions WHERE market_id='{market}' AND transaction_type='resolution_vote_reward'") == '3'
    assert psql(f"SELECT count(*) FROM notifications WHERE market_id='{market}' AND type='market_resolved'") == '4'
    assert psql(f"SELECT count(*) FROM notifications WHERE market_id='{market}' AND type='payout_received'") == '1'
    assert psql(f"SELECT count(*) FROM transactions WHERE market_id='{option_market}' AND transaction_type='payout'") == '1'
    assert psql(f"SELECT tartan_coin_balance=1001.33 FROM profiles WHERE id='{bettor}'") == 't'
    assert psql(f"SELECT sum(amount)=0 FROM transactions WHERE market_id='{option_market}'") == 't'
    assert psql(f"SELECT pool_total=0 FROM market_options WHERE market_id='{option_market}'") == 't'
    # Concurrent admin submissions: exactly one AMBIGUOUS settlement and one refund per bettor.
    review_market = '91000000-0000-0000-0000-000000000003'
    psql(f"""
        INSERT INTO markets (id,title,description,creator_id,close_at,resolution_criteria,status,market_type)
        VALUES ('{review_market}','Review','Fixture','90000000-0000-0000-0000-000000000001',
                now()+interval '1 day','Fixture','open','binary');
        SELECT place_bet('{bettor}','{review_market}','YES',40);
        SELECT place_bet('90000000-0000-0000-0000-000000000003','{review_market}','NO',60);
        UPDATE markets SET status='admin_review' WHERE id='{review_market}';
    """)

    def admin_resolve(_):
        try:
            psql(f"SET statement_timeout='15s'; SELECT admin_resolve_market('{review_market}','AMBIGUOUS','{admin}');")
            return True
        except RuntimeError as error:
            assert 'already resolved' in str(error), error
            return False

    with ThreadPoolExecutor(max_workers=6) as pool:
        assert sum(pool.map(admin_resolve, range(6))) == 1
    assert psql(f"SELECT count(*) FROM transactions WHERE market_id='{review_market}' AND transaction_type='refund'") == '2'
    assert psql(f"SELECT count(*) FROM notifications WHERE market_id='{review_market}' AND type='payout_received'") == '2'
    assert psql(f"SELECT sum(amount)=0 FROM transactions WHERE market_id='{review_market}'") == 't'
    assert psql(f"SELECT resolved_outcome FROM markets WHERE id='{review_market}'") == 'AMBIGUOUS'
    # Concurrent submissions and retries: one case, one submission per user.
    dispute_market = '91000000-0000-0000-0000-000000000004'
    filers = [f'90000000-0000-0000-0000-00000000000{i}' for i in (2, 3, 5, 6)]
    psql(f"""
        INSERT INTO markets (id,title,description,creator_id,close_at,resolution_criteria,status,
                             proposed_outcome,dispute_deadline,market_type)
        VALUES ('{dispute_market}','Dispute','Fixture','90000000-0000-0000-0000-000000000001',
                now()+interval '1 day','Fixture','pending_resolution','YES',now()+interval '1 day','binary');
    """)

    def submit(user):
        try:
            psql(f"SET statement_timeout='15s'; SELECT file_dispute('{dispute_market}','{user}','Concern');")
            return True
        except RuntimeError as error:
            assert 'already submitted' in str(error), error
            return False

    with ThreadPoolExecutor(max_workers=8) as pool:
        assert sum(pool.map(submit, filers * 2)) == len(filers)
    assert psql(f"SELECT count(*) FROM disputes WHERE market_id='{dispute_market}'") == '1'
    assert psql(f"SELECT count(*) FROM dispute_submissions WHERE market_id='{dispute_market}'") == str(len(filers))
    assert psql(f"SELECT status FROM markets WHERE id='{dispute_market}'") == 'disputed'

    # The winning review is the only request that may update proposal fields.
    proposal = '91000000-0000-0000-0000-000000000005'
    psql(f"""
        INSERT INTO markets (id,title,description,creator_id,close_at,resolution_criteria,status,market_type)
        VALUES ('{proposal}','Proposal','Fixture','90000000-0000-0000-0000-000000000001',
                now()+interval '1 day','Fixture','pending_review','binary');
    """)

    def review(request):
        try:
            title = psql(f"""
                SET statement_timeout='15s';
                SELECT review_market('{proposal}', '{admin}', 'approve', NULL,
                                     jsonb_build_object('title', 'Review {request}'))->>'title';
            """)
            return title
        except RuntimeError as error:
            assert 'not pending' in str(error), error
            return None

    with ThreadPoolExecutor(max_workers=6) as pool:
        approved_titles = [title for title in pool.map(review, range(6)) if title is not None]
    assert len(approved_titles) == 1
    assert psql(f"SELECT title FROM markets WHERE id='{proposal}' AND status='open'") == approved_titles[0]

    # The winning backroll may have closed the option market. Process its reminder
    # before making the proposal the only market due in the reminder race.
    psql("SELECT send_resolution_reminders();")
    psql(f"UPDATE markets SET status='closed' WHERE id='{proposal}'")
    with ThreadPoolExecutor(max_workers=6) as pool:
        counts = pool.map(lambda _: psql("SET statement_timeout='15s'; SELECT send_resolution_reminders();"), range(6))
        assert sorted(counts) == ['0', '0', '0', '0', '0', '1']
    assert psql(f"SELECT count(*) FROM notifications WHERE market_id='{proposal}' AND type='resolution_reminder'") == '1'

    # Concurrent badge checks must report an award only for the caller that wrote it.
    psql(f"UPDATE profiles SET tartan_coin_balance=5000 WHERE id='{bettor}'")

    def check_badges(_):
        return psql(f"SET statement_timeout='15s'; SELECT jsonb_array_length(check_and_award_badges('{bettor}'));")

    with ThreadPoolExecutor(max_workers=6) as pool:
        assert sorted(pool.map(check_badges, range(6))) == ['0', '0', '0', '0', '0', '1']
    assert psql(f"SELECT count(*) FROM notifications WHERE user_id='{bettor}' AND type='badge_earned'") == '1'

    psql("""
        DELETE FROM dispute_submissions WHERE market_id::text LIKE '91000000-%';
        DELETE FROM disputes WHERE market_id::text LIKE '91000000-%';
        DELETE FROM community_votes WHERE market_id::text LIKE '91000000-%';
        DELETE FROM bets WHERE market_id::text LIKE '91000000-%';
        DELETE FROM market_options WHERE market_id::text LIKE '91000000-%';
        DELETE FROM transactions WHERE user_id::text LIKE '90000000-%';
        DELETE FROM markets WHERE id::text LIKE '91000000-%';
        DELETE FROM auth.users WHERE id::text LIKE '90000000-%';
    """)

-- Historical creator proposals have no admin attribution.
ALTER TABLE public.markets
    ADD COLUMN admin_proposer_id uuid REFERENCES public.profiles(id),
    ADD COLUMN admin_proposer_name text,
    ADD COLUMN proposal_evidence text;
-- Starting a community vote clears any attribution left by an earlier backroll.
GRANT UPDATE (admin_proposer_id, admin_proposer_name, proposal_evidence) ON public.markets TO service_role;

CREATE VIEW public.creator_follow_up_markets WITH (security_invoker = true) AS
    SELECT id, slug, title, close_at, resolution_criteria FROM public.markets
    WHERE status IN ('closed', 'open') AND market_type = 'binary'
      AND proposed_outcome IS NULL AND close_at <= now() - interval '72 hours';
REVOKE ALL ON public.creator_follow_up_markets FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.creator_follow_up_markets TO service_role;

CREATE FUNCTION public.admin_propose_resolution(
    p_market_id uuid, p_admin_id uuid, p_outcome text, p_evidence text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO public, pg_temp AS $$
DECLARE
    m markets%ROWTYPE;
    actor text;
    started timestamptz;
    evidence text := btrim(coalesce(p_evidence, ''));
BEGIN
    SELECT * INTO m FROM markets WHERE id = p_market_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Market not found'; END IF;
    SELECT coalesce(nullif(display_name, ''), 'Admin') INTO actor FROM profiles
      WHERE id = p_admin_id AND role IN ('admin', 'super_admin') FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Admin access required'; END IF;
    IF p_outcome IS NULL OR p_outcome NOT IN ('YES', 'NO') OR length(evidence) NOT BETWEEN 1 AND 1000 THEN
        RAISE EXCEPTION 'Invalid proposal';
    END IF;
    started := clock_timestamp();
    IF m.status <> 'closed' OR m.market_type <> 'binary' OR m.proposed_outcome IS NOT NULL
       OR m.close_at > started - interval '72 hours' THEN
        RAISE EXCEPTION 'Market is not eligible for creator follow-up';
    END IF;
    UPDATE markets SET status = 'pending_resolution', proposed_outcome = p_outcome,
        proposed_at = started, dispute_deadline = started + interval '24 hours',
        admin_proposer_id = p_admin_id, admin_proposer_name = actor, proposal_evidence = evidence
    WHERE id = m.id;
    INSERT INTO notifications (user_id, type, title, body, metadata)
    VALUES (m.creator_id, 'system', 'An admin proposed a market outcome',
        format('%s proposed %s for “%s”. Open the market to review the evidence or file a concern by %s.',
            actor, p_outcome, m.title, to_char((started + interval '24 hours') AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS "UTC"')),
        jsonb_build_object('market_id', m.id));
    RETURN jsonb_build_object('market_id', m.id, 'status', 'pending_resolution',
        'proposed_outcome', p_outcome, 'dispute_deadline', started + interval '24 hours');
END;
$$;
REVOKE ALL ON FUNCTION public.admin_propose_resolution(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_propose_resolution(uuid, uuid, text, text) TO service_role;

CREATE OR REPLACE FUNCTION "public"."file_dispute"("p_market_id" "uuid", "p_submitter_id" "uuid", "p_explanation" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
    v_claims        JSONB := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
    v_explanation   TEXT := btrim(coalesce(p_explanation, ''));
    v_market        markets%ROWTYPE;
    v_dispute       disputes%ROWTYPE;
    v_submission    dispute_submissions%ROWTYPE;
    v_opened        BOOLEAN := FALSE;
BEGIN
    -- API calls carry the submitter's JWT; a client cannot file as someone else.
    IF (current_setting('role', true) = 'authenticated'
        OR (v_claims IS NOT NULL AND coalesce(v_claims ->> 'role', '') <> 'service_role'))
       AND (auth.uid() IS NULL OR auth.uid() IS DISTINCT FROM p_submitter_id) THEN
        RAISE EXCEPTION 'Disputes can only be filed as the signed-in user';
    END IF;

    IF char_length(v_explanation) NOT BETWEEN 1 AND 1000 THEN
        RAISE EXCEPTION 'Explanation must be 1 to 1000 characters';
    END IF;

    -- The market lock serializes concurrent submissions and retries.
    SELECT * INTO v_market FROM markets WHERE id = p_market_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Market not found';
    END IF;
    IF p_submitter_id = v_market.admin_proposer_id THEN
        RAISE EXCEPTION 'Cannot dispute your own admin proposal';
    END IF;
    IF v_market.admin_proposer_id IS NULL AND p_submitter_id = v_market.creator_id THEN
        RAISE EXCEPTION 'Market creator cannot file disputes';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM profiles WHERE id = p_submitter_id) THEN
        RAISE EXCEPTION 'User not found';
    END IF;

    IF v_market.status = 'pending_resolution' THEN
        IF v_market.proposed_outcome IS NULL OR v_market.dispute_deadline IS NULL THEN
            RAISE EXCEPTION 'A creator proposal and dispute deadline are required';
        END IF;
        IF clock_timestamp() >= v_market.dispute_deadline THEN
            RAISE EXCEPTION 'Dispute window has expired';
        END IF;

        INSERT INTO disputes (market_id, voting_deadline)
        VALUES (p_market_id, now() + interval '48 hours')
        RETURNING * INTO v_dispute;
        UPDATE markets SET status = 'disputed' WHERE id = p_market_id;
        v_opened := TRUE;
    ELSIF v_market.status = 'disputed' THEN
        SELECT * INTO v_dispute FROM disputes WHERE market_id = p_market_id;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Dispute not found';
        END IF;
        IF clock_timestamp() >= v_dispute.voting_deadline THEN
            RAISE EXCEPTION 'Dispute submission window has expired';
        END IF;
        IF EXISTS (
            SELECT 1 FROM dispute_submissions
            WHERE dispute_id = v_dispute.id AND submitter_id = p_submitter_id
        ) THEN
            RAISE EXCEPTION 'You have already submitted a concern for this market';
        END IF;
    ELSE
        RAISE EXCEPTION 'Market is not in pending_resolution or disputed status';
    END IF;

    INSERT INTO dispute_submissions (dispute_id, market_id, submitter_id, explanation)
    VALUES (v_dispute.id, p_market_id, p_submitter_id, v_explanation)
    RETURNING * INTO v_submission;

    RETURN jsonb_build_object(
        'id', v_submission.id,
        'dispute_id', v_dispute.id,
        'market_id', p_market_id,
        'submitter_id', p_submitter_id,
        'explanation', v_submission.explanation,
        'voting_deadline', v_dispute.voting_deadline,
        'opened_case', v_opened,
        'created_at', v_submission.created_at
    );
END;
$$;

CREATE OR REPLACE FUNCTION "public"."cast_dispute_vote"("p_dispute_id" "uuid", "p_voter_id" "uuid", "p_vote" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
    v_market_id       UUID;
    v_market_status   TEXT;
    v_creator_id      UUID;
    v_admin_proposer_id UUID;
    v_voting_deadline TIMESTAMPTZ;
    v_vote_id         UUID;
BEGIN
    IF p_vote NOT IN ('YES', 'NO') THEN
        RAISE EXCEPTION 'Invalid vote: must be YES or NO';
    END IF;

    SELECT market_id, voting_deadline INTO v_market_id, v_voting_deadline
    FROM disputes WHERE id = p_dispute_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Dispute not found';
    END IF;

    SELECT status, creator_id, admin_proposer_id INTO v_market_status, v_creator_id, v_admin_proposer_id
    FROM markets WHERE id = v_market_id FOR UPDATE;

    IF clock_timestamp() >= v_voting_deadline THEN
        RAISE EXCEPTION 'Voting window has expired';
    END IF;

    IF v_market_status != 'disputed' THEN
        RAISE EXCEPTION 'Market is not in disputed status';
    END IF;

    -- neutrality: not the creator
    IF p_voter_id = v_creator_id THEN
        RAISE EXCEPTION 'Market creator cannot vote on disputes';
    END IF;

    IF p_voter_id = v_admin_proposer_id THEN
        RAISE EXCEPTION 'Cannot vote on your own admin proposal';
    END IF;

    -- neutrality: not a bettor
    IF EXISTS (SELECT 1 FROM bets WHERE market_id = v_market_id AND user_id = p_voter_id) OR EXISTS (SELECT 1 FROM transactions WHERE market_id = v_market_id AND user_id = p_voter_id AND transaction_type = 'bet_placement') THEN
        RAISE EXCEPTION 'Users who placed bets cannot vote on disputes';
    END IF;

    INSERT INTO resolution_votes (dispute_id, market_id, voter_id, selected_outcome)
    VALUES (p_dispute_id, v_market_id, p_voter_id, p_vote)
    RETURNING id INTO v_vote_id;

    RETURN jsonb_build_object(
        'id', v_vote_id,
        'dispute_id', p_dispute_id,
        'market_id', v_market_id,
        'voter_id', p_voter_id,
        'selected_outcome', p_vote
    );
END;
$$;

CREATE OR REPLACE FUNCTION "public"."admin_resolve_market"("p_market_id" "uuid", "p_outcome" "text", "p_admin_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
    v_claims       JSONB := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
    v_market       markets%ROWTYPE;
    v_refund       RECORD;
    v_refunded     NUMERIC := 0;
    v_refund_users INTEGER := 0;
BEGIN
    IF p_outcome IS NULL OR p_outcome NOT IN ('YES', 'NO', 'AMBIGUOUS') THEN
        RAISE EXCEPTION 'Invalid outcome: must be YES, NO or AMBIGUOUS';
    END IF;

    -- API calls carry the acting admin's JWT; a client cannot name another admin.
    IF (current_setting('role', true) = 'authenticated'
        OR (v_claims IS NOT NULL AND coalesce(v_claims ->> 'role', '') <> 'service_role'))
       AND (auth.uid() IS NULL OR auth.uid() IS DISTINCT FROM p_admin_id) THEN
        RAISE EXCEPTION 'Only admins can resolve markets in admin review';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM profiles WHERE id = p_admin_id AND role IN ('admin', 'super_admin')
    ) THEN
        RAISE EXCEPTION 'Only admins can resolve markets in admin review';
    END IF;

    -- Market lock first (as betting/backroll do); waiters re-read the committed status.
    SELECT * INTO v_market FROM markets WHERE id = p_market_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Market not found';
    END IF;
    IF v_market.status = 'resolved' THEN
        RAISE EXCEPTION 'Market is already resolved';
    END IF;
    IF v_market.status <> 'admin_review' THEN
        RAISE EXCEPTION 'Market is not in admin_review status';
    END IF;
    IF v_market.creator_id = p_admin_id THEN
        RAISE EXCEPTION 'Market creators cannot resolve their own markets';
    END IF;

    IF v_market.admin_proposer_id = p_admin_id THEN
        RAISE EXCEPTION 'Cannot adjudicate your own admin proposal';
    END IF;

    UPDATE disputes SET resolved_by_admin = TRUE WHERE market_id = p_market_id;

    IF p_outcome = 'AMBIGUOUS' THEN
        -- Refund every stake (binary or option) once; pools stay as historical totals.
        PERFORM 1 FROM profiles
        WHERE id IN (SELECT user_id FROM bets WHERE market_id = p_market_id)
        ORDER BY id FOR UPDATE;

        UPDATE markets SET
            status           = 'resolved',
            resolved_outcome = 'AMBIGUOUS',
            resolved_at      = now()
        WHERE id = p_market_id;

        FOR v_refund IN
            SELECT user_id, SUM(amount) AS total
            FROM bets WHERE market_id = p_market_id
            GROUP BY user_id ORDER BY user_id
        LOOP
            UPDATE profiles SET tartan_coin_balance = tartan_coin_balance + v_refund.total
            WHERE id = v_refund.user_id;

            INSERT INTO transactions (user_id, market_id, transaction_type, amount)
            VALUES (v_refund.user_id, p_market_id, 'refund', v_refund.total);

            IF v_refund.total > 0 THEN
                PERFORM private.notify_market_settlement(
                    v_refund.user_id, p_market_id, v_market.title, p_outcome, v_refund.total, true
                );
            END IF;

            v_refunded := v_refunded + v_refund.total;
            v_refund_users := v_refund_users + 1;
        END LOOP;

        PERFORM private.notify_market_resolved(p_market_id, v_market.title, v_market.creator_id, p_outcome);

        RETURN jsonb_build_object(
            'market_id', p_market_id,
            'status', 'resolved',
            'outcome', 'AMBIGUOUS',
            'refunded_total', v_refunded,
            'refunded_users', v_refund_users
        );
    END IF;

    IF v_market.market_type <> 'binary' THEN
        RAISE EXCEPTION 'YES/NO admin resolution requires a binary market';
    END IF;

    RETURN private.settle_binary_market(p_market_id, p_outcome);
END;
$$;

CREATE OR REPLACE FUNCTION "public"."propose_resolution"("p_market_id" "uuid", "p_outcome" "text", "p_proposer_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
    v_status     TEXT;
    v_creator_id UUID;
BEGIN
    IF p_outcome NOT IN ('YES', 'NO') THEN
        RAISE EXCEPTION 'Invalid outcome: must be YES or NO';
    END IF;

    SELECT status, creator_id INTO v_status, v_creator_id
    FROM markets WHERE id = p_market_id FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Market not found';
    END IF;

    IF v_status != 'closed' THEN
        RAISE EXCEPTION 'Market must be closed before proposing resolution';
    END IF;

    IF p_proposer_id != v_creator_id THEN
        RAISE EXCEPTION 'Only the market creator can propose a resolution';
    END IF;

    UPDATE markets SET
        status            = 'pending_resolution',
        admin_proposer_id = NULL, admin_proposer_name = NULL, proposal_evidence = NULL,
        proposed_outcome  = p_outcome,
        proposed_at       = now(),
        dispute_deadline  = now() + interval '24 hours'
    WHERE id = p_market_id;

    RETURN jsonb_build_object(
        'market_id', p_market_id,
        'status', 'pending_resolution',
        'proposed_outcome', p_outcome,
        'dispute_deadline', now() + interval '24 hours'
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_market_queues()
RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO public, pg_temp
    AS $$
DECLARE
    v_now timestamptz := now();
    v_result jsonb;
BEGIN
    PERFORM private.require_dashboard_reader();

    SELECT jsonb_build_object(
        'generated_at', v_now,
        -- A proposal can only be approved before its close date.
        'awaiting_approval', (
            SELECT jsonb_build_object('count', count(*), 'oldest_at', min(created_at))
            FROM markets
            WHERE status = 'pending_review' AND close_at > v_now
        ),
        -- One dispute case per market; its vote is still running.
        'disputes_to_monitor', (
            SELECT jsonb_build_object('count', count(DISTINCT m.id),
                                      'next_deadline_at', min(d.voting_deadline))
            FROM markets AS m
            JOIN disputes AS d ON d.market_id = m.id
            WHERE m.status = 'disputed' AND d.voting_deadline > v_now
        ),
        -- The wait starts when the inconclusive vote ended: the dispute vote's
        -- deadline, or the community window for a market with no dispute case.
        'awaiting_resolution', (
            SELECT jsonb_build_object(
                'count', count(*),
                'oldest_at', min(coalesce(d.voting_deadline, m.resolution_window_end)))
            FROM markets AS m
            LEFT JOIN disputes AS d ON d.market_id = m.id
            WHERE m.status = 'admin_review'
        ),
        -- Betting ended and the creator has started neither resolution track.
        'awaiting_creator', (
            SELECT jsonb_build_object('count', count(*), 'oldest_at', min(close_at))
            FROM markets
            WHERE status = 'closed' OR (status = 'open' AND close_at <= v_now)
        ),
        'creator_follow_up', (
            SELECT jsonb_build_object('count', count(*), 'oldest_at', min(close_at))
            FROM creator_follow_up_markets
        ),
        'next_change_at', (
            SELECT min(t) FROM (
                SELECT close_at AS t FROM markets
                WHERE status IN ('pending_review', 'open') AND close_at > v_now
                UNION ALL
                SELECT close_at + interval '72 hours' FROM markets
                WHERE status IN ('open', 'closed') AND market_type = 'binary' AND proposed_outcome IS NULL
                UNION ALL
                SELECT d.voting_deadline FROM disputes AS d
                JOIN markets AS m ON m.id = d.market_id
                WHERE m.status = 'disputed' AND d.voting_deadline > v_now
                UNION ALL
                SELECT CASE WHEN proposed_outcome IS NULL
                            THEN resolution_window_end ELSE dispute_deadline END
                FROM markets
                WHERE status = 'pending_resolution'
            ) AS deadlines
            WHERE t > v_now
        )
    ) INTO v_result;
    RETURN v_result;
END;
$$;

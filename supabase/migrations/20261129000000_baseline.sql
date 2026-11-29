-- Pheme schema baseline: tables, the transactional betting and settlement
-- engine, row-level security, grants and badge definitions. Generated from the
-- final schema of the earlier migration chain; later changes are new
-- timestamped files. Never replay this file on an existing application database.

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

CREATE SCHEMA IF NOT EXISTS "private";

ALTER SCHEMA "private" OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "private"."create_market_notification"("p_user_id" "uuid", "p_type" "text", "p_title" "text", "p_body" "text", "p_market_id" "uuid", "p_metadata" "jsonb" DEFAULT '{}'::"jsonb") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
    v_id uuid;
    v_metadata jsonb;
BEGIN
    -- keep the blast radius of this SECURITY DEFINER narrow
    IF p_type NOT IN (
        'market_approved','market_denied','market_closed',
        'market_resolved','payout_received','market_submitted'
    ) THEN
        RAISE EXCEPTION 'type % not allowed through create_market_notification', p_type;
    END IF;
    IF p_market_id IS NULL THEN
        RAISE EXCEPTION 'p_market_id is required';
    END IF;

    v_metadata := COALESCE(p_metadata, '{}'::jsonb)
                  || jsonb_build_object('market_id', p_market_id::text);

    INSERT INTO public.notifications (user_id, type, title, body, metadata)
    VALUES (p_user_id, p_type, p_title, p_body, v_metadata)
    ON CONFLICT (user_id, type, market_id)
        WHERE market_id IS NOT NULL
            AND type IN (
                'market_approved','market_denied','market_closed',
                'market_resolved','payout_received','market_submitted'
            )
    DO NOTHING
    RETURNING id INTO v_id;

    RETURN v_id;  -- NULL when dedup hit
END;
$$;

ALTER FUNCTION "private"."create_market_notification"("p_user_id" "uuid", "p_type" "text", "p_title" "text", "p_body" "text", "p_market_id" "uuid", "p_metadata" "jsonb") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "private"."guard_market_type"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
BEGIN
    RAISE EXCEPTION 'Market type is fixed after creation.';
END;
$$;

ALTER FUNCTION "private"."guard_market_type"() OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "private"."distribute_voter_rewards"("p_market_id" "uuid", "p_winning_outcome" "text") RETURNS "void"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
-- Called only by private.settle_binary_market, inside its transaction and after
-- it has locked the market and every credited profile.
DECLARE
    v_total_pool   NUMERIC;
    v_winner_count INTEGER;
    v_reward_each  NUMERIC;
    v_voter        RECORD;
BEGIN
    SELECT yes_pool_total + no_pool_total INTO v_total_pool
    FROM markets WHERE id = p_market_id;

    SELECT count(*) INTO v_winner_count
    FROM community_votes
    WHERE market_id = p_market_id AND selected_outcome = p_winning_outcome;

    IF v_total_pool <= 0 OR v_winner_count = 0 THEN
        RETURN;
    END IF;

    v_reward_each := round(v_total_pool * 0.04 / v_winner_count, 2);
    IF v_reward_each <= 0 THEN
        RETURN;
    END IF;

    FOR v_voter IN
        SELECT voter_id FROM community_votes
        WHERE market_id = p_market_id AND selected_outcome = p_winning_outcome ORDER BY voter_id
    LOOP
        UPDATE profiles
        SET tartan_coin_balance = tartan_coin_balance + v_reward_each
        WHERE id = v_voter.voter_id;

        INSERT INTO transactions (user_id, market_id, transaction_type, amount)
        VALUES (v_voter.voter_id, p_market_id, 'resolution_vote_reward', v_reward_each);
    END LOOP;
END;
$$;

ALTER FUNCTION "private"."distribute_voter_rewards"("p_market_id" "uuid", "p_winning_outcome" "text") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "private"."notify_badge_earned"("p_user_id" "uuid", "p_track" "text", "p_tier" integer, "p_name" "text") RETURNS "void"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
BEGIN
    INSERT INTO notifications (user_id, type, title, body, metadata)
    VALUES (
        p_user_id, 'badge_earned', 'Badge Earned',
        format('You earned %s (tier %s).', p_name, p_tier),
        jsonb_build_object('track', p_track, 'tier', p_tier, 'name', p_name)
    )
    ON CONFLICT (user_id, (metadata->>'track'), (metadata->>'tier'))
        WHERE type = 'badge_earned'
    DO NOTHING;
EXCEPTION WHEN OTHERS THEN
    -- Keep the award when its notification cannot be stored.
    RAISE WARNING 'Could not create badge_earned notification (SQLSTATE %)', SQLSTATE;
END;
$$;

ALTER FUNCTION "private"."notify_badge_earned"("p_user_id" "uuid", "p_track" "text", "p_tier" integer, "p_name" "text") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "private"."notify_market_resolved"("p_market_id" "uuid", "p_market_title" "text", "p_creator_id" "uuid", "p_outcome" "text") RETURNS "void"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
    v_user_id uuid;
BEGIN
    FOR v_user_id IN
        SELECT p_creator_id
        UNION SELECT user_id FROM bets WHERE market_id = p_market_id
        UNION SELECT voter_id FROM community_votes WHERE market_id = p_market_id
        UNION SELECT submitter_id FROM dispute_submissions WHERE market_id = p_market_id
        UNION SELECT vote.voter_id
              FROM resolution_votes AS vote JOIN disputes AS dispute ON dispute.id = vote.dispute_id
              WHERE dispute.market_id = p_market_id
        ORDER BY 1
    LOOP
        PERFORM private.notify_market_settlement(v_user_id, p_market_id, p_market_title, p_outcome);
    END LOOP;
EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'Could not deliver market resolution notifications (SQLSTATE %)', SQLSTATE;
END;
$$;

ALTER FUNCTION "private"."notify_market_resolved"("p_market_id" "uuid", "p_market_title" "text", "p_creator_id" "uuid", "p_outcome" "text") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "private"."notify_market_settlement"("p_user_id" "uuid", "p_market_id" "uuid", "p_market_title" "text", "p_outcome" "text", "p_amount" numeric DEFAULT NULL::numeric, "p_is_refund" boolean DEFAULT false) RETURNS "void"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
    v_type text := 'market_resolved';
    v_title text := 'Market Resolved';
    v_body text := format('Outcome: %s. "%s" has resolved.', p_outcome, p_market_title);
    v_metadata jsonb := jsonb_build_object('outcome', p_outcome);
BEGIN
    IF p_amount IS NOT NULL THEN
        v_type := 'payout_received';
        v_title := CASE WHEN p_is_refund THEN 'Stake Refunded' ELSE 'Payout Received' END;
        v_body := format('%s Tartan Coins %s for "%s".',
            trim_scale(p_amount), CASE WHEN p_is_refund THEN 'refunded' ELSE 'paid' END, p_market_title);
        v_metadata := v_metadata || jsonb_build_object('amount', p_amount, 'is_refund', p_is_refund);
    END IF;

    PERFORM private.create_market_notification(p_user_id, v_type, v_title, v_body, p_market_id, v_metadata);
EXCEPTION WHEN OTHERS THEN
    -- A delivery failure rolls back only this notification attempt.
    RAISE WARNING 'Could not create % notification (SQLSTATE %)', v_type, SQLSTATE;
END;
$$;

ALTER FUNCTION "private"."notify_market_settlement"("p_user_id" "uuid", "p_market_id" "uuid", "p_market_title" "text", "p_outcome" "text", "p_amount" numeric, "p_is_refund" boolean) OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "private"."settle_binary_market"("p_market_id" "uuid", "p_outcome" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
    v_status TEXT;
    v_market markets%ROWTYPE;
    v_yes integer;
    v_no integer;
    v_community boolean;
    v_yes_pool     NUMERIC;
    v_no_pool      NUMERIC;
    v_total_pool   NUMERIC;
    v_winning_pool NUMERIC;
    v_credit       RECORD;
BEGIN
    IF p_outcome NOT IN ('YES', 'NO') THEN
        RAISE EXCEPTION 'Invalid outcome: must be YES or NO';
    END IF;

    SELECT status, yes_pool_total, no_pool_total
    INTO v_status, v_yes_pool, v_no_pool
    FROM markets WHERE id = p_market_id FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Market not found';
    END IF;

    SELECT * INTO v_market FROM markets WHERE id=p_market_id;
    v_community := v_status='pending_resolution' AND v_market.proposed_outcome IS NULL;
    IF v_community THEN
        IF v_market.market_type <> 'binary' OR v_market.resolution_window_end IS NULL OR clock_timestamp() < v_market.resolution_window_end THEN
            RAISE EXCEPTION 'Community resolution window has not ended or market is not binary';
        END IF;
        SELECT count(*) FILTER (WHERE selected_outcome='YES'), count(*) FILTER (WHERE selected_outcome='NO')
        INTO v_yes,v_no FROM community_votes WHERE market_id=p_market_id;
        IF v_yes+v_no < 3 OR v_yes=v_no OR p_outcome <> (CASE WHEN v_yes>v_no THEN 'YES' ELSE 'NO' END) THEN
            RAISE EXCEPTION 'Community quorum and majority must match outcome';
        END IF;
    END IF;
    -- Deterministic profile lock order across payouts and voter rewards.
    PERFORM 1 FROM profiles WHERE id IN (
        SELECT user_id FROM bets WHERE market_id=p_market_id
        UNION SELECT voter_id FROM community_votes WHERE market_id=p_market_id
    ) ORDER BY id FOR UPDATE;
    IF v_status NOT IN ('pending_resolution', 'disputed', 'admin_review') THEN
        RAISE EXCEPTION 'Market cannot be finalized from status: %', v_status;
    END IF;

    UPDATE markets SET
        status           = 'resolved',
        resolved_outcome = p_outcome,
        resolved_at      = now()
    WHERE id = p_market_id;

    v_total_pool := v_yes_pool + v_no_pool;

    IF p_outcome = 'YES' THEN
        v_winning_pool := v_yes_pool;
    ELSE
        v_winning_pool := v_no_pool;
    END IF;

    -- Keep one ledger entry per stake when refunding and one per winner otherwise.
    -- Aggregate just the credits posted by this settlement for wallet and delivery.
    FOR v_credit IN
        WITH credits AS (
            SELECT user_id, amount FROM bets
            WHERE market_id = p_market_id AND v_winning_pool = 0
            UNION ALL
            SELECT user_id, trunc(sum(amount) * (v_total_pool / nullif(v_winning_pool, 0)), 2)
            FROM bets
            WHERE market_id = p_market_id AND v_winning_pool <> 0 AND side = p_outcome
            GROUP BY user_id
        ), posted AS (
            INSERT INTO transactions (user_id, market_id, transaction_type, amount)
            SELECT user_id, p_market_id, 'payout', amount FROM credits
            RETURNING user_id, amount
        )
        SELECT user_id, sum(amount) AS amount FROM posted GROUP BY user_id ORDER BY user_id
    LOOP
        UPDATE profiles SET tartan_coin_balance = tartan_coin_balance + v_credit.amount
        WHERE id = v_credit.user_id;

        IF v_credit.amount > 0 THEN
            PERFORM private.notify_market_settlement(
                v_credit.user_id, p_market_id, v_market.title, p_outcome,
                v_credit.amount, v_winning_pool = 0
            );
        END IF;
    END LOOP;

    IF v_community THEN PERFORM private.distribute_voter_rewards(p_market_id, p_outcome); END IF;
    PERFORM private.notify_market_resolved(p_market_id, v_market.title, v_market.creator_id, p_outcome);

    RETURN jsonb_build_object(
        'market_id', p_market_id,
        'status', 'resolved',
        'outcome', p_outcome
    );
END;
$$;

ALTER FUNCTION "private"."settle_binary_market"("p_market_id" "uuid", "p_outcome" "text") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."admin_backroll_market"("p_market_id" "uuid", "p_admin_id" "uuid", "p_cutoff_date" timestamp with time zone, "p_close_market" boolean DEFAULT true) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
    v_is_admin BOOLEAN;
    v_status TEXT;
    v_bet RECORD;
    v_total_refunded NUMERIC := 0;
    v_bets_cancelled INTEGER := 0;
    v_yes_refund NUMERIC := 0;
    v_no_refund NUMERIC := 0;
BEGIN
    IF p_cutoff_date IS NULL THEN RAISE EXCEPTION 'Cutoff is required'; END IF;
    -- Verify admin
    SELECT (role IN ('admin', 'super_admin')) INTO v_is_admin
    FROM profiles WHERE id = p_admin_id;

    IF v_is_admin IS NOT TRUE THEN
        RAISE EXCEPTION 'Only admins can perform backroll';
    END IF;

    -- Lock market
    SELECT status INTO v_status FROM markets WHERE id = p_market_id FOR UPDATE;

    IF NOT FOUND THEN RAISE EXCEPTION 'Market not found'; END IF;

    IF v_status = 'resolved' THEN
        RAISE EXCEPTION 'Cannot backroll a resolved market. Resolve must happen after backroll.';
    END IF;

    -- Find and refund bets placed after the cutoff
    FOR v_bet IN
        SELECT id, user_id, side, option_id, amount
        FROM bets
        WHERE market_id = p_market_id
          AND created_at > p_cutoff_date
        ORDER BY user_id, id
    LOOP
        -- Refund the user
        UPDATE profiles SET tartan_coin_balance = tartan_coin_balance + v_bet.amount
        WHERE id = v_bet.user_id;

        -- Record refund transaction
        INSERT INTO transactions (user_id, market_id, transaction_type, amount)
        VALUES (v_bet.user_id, p_market_id, 'payout', v_bet.amount);

        -- Track pool adjustments
        IF v_bet.option_id IS NOT NULL THEN
            UPDATE market_options SET pool_total = pool_total - v_bet.amount
            WHERE id = v_bet.option_id AND pool_total >= v_bet.amount;
            IF NOT FOUND THEN RAISE EXCEPTION 'Option pool accounting mismatch'; END IF;
        ELSIF v_bet.side = 'YES' THEN
            v_yes_refund := v_yes_refund + v_bet.amount;
        ELSE
            v_no_refund := v_no_refund + v_bet.amount;
        END IF;

        v_total_refunded := v_total_refunded + v_bet.amount;
        v_bets_cancelled := v_bets_cancelled + 1;

        -- Delete the bet
        DELETE FROM bets WHERE id = v_bet.id;
    END LOOP;

    -- Adjust pool totals
    UPDATE markets SET
        yes_pool_total = yes_pool_total - v_yes_refund,
        no_pool_total = no_pool_total - v_no_refund
    WHERE id = p_market_id;

    -- Optionally close the market with the cutoff as the true close time
    IF p_close_market THEN
        UPDATE markets SET
            status = 'closed',
            close_at = p_cutoff_date
        WHERE id = p_market_id;
    END IF;

    RETURN jsonb_build_object(
        'market_id', p_market_id,
        'bets_cancelled', v_bets_cancelled,
        'total_refunded', v_total_refunded,
        'new_close_at', p_cutoff_date,
        'status', CASE WHEN p_close_market THEN 'closed' ELSE v_status END
    );
END;
$$;

ALTER FUNCTION "public"."admin_backroll_market"("p_market_id" "uuid", "p_admin_id" "uuid", "p_cutoff_date" timestamp with time zone, "p_close_market" boolean) OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."admin_dispute_submissions"("p_market_ids" "uuid"[]) RETURNS TABLE("id" "uuid", "market_id" "uuid", "explanation" "text", "created_at" timestamp with time zone, "submitter_id" "uuid", "andrew_id" "text", "display_name" "text", "bettor_context" "text")
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
    v_claims JSONB := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
BEGIN
    IF coalesce(v_claims ->> 'role', '') <> 'service_role' AND NOT EXISTS (
        SELECT 1 FROM profiles WHERE profiles.id = auth.uid() AND profiles.role IN ('admin', 'super_admin')
    ) THEN
        RAISE EXCEPTION 'Only admins can review dispute submissions';
    END IF;

    RETURN QUERY
    SELECT s.id, s.market_id, s.explanation, s.created_at, s.submitter_id,
           p.andrew_id, p.display_name,
           CASE
               WHEN EXISTS (SELECT 1 FROM bets b WHERE b.market_id = s.market_id AND b.user_id = s.submitter_id)
                   THEN 'active'
               WHEN EXISTS (
                   SELECT 1 FROM transactions t
                   WHERE t.market_id = s.market_id AND t.user_id = s.submitter_id
                     AND t.transaction_type = 'bet_placement'
               ) THEN 'refunded'
               ELSE 'none'
           END
    FROM dispute_submissions s
    JOIN profiles p ON p.id = s.submitter_id
    WHERE s.market_id = ANY (p_market_ids)
    ORDER BY s.created_at, s.id;
END;
$$;

ALTER FUNCTION "public"."admin_dispute_submissions"("p_market_ids" "uuid"[]) OWNER TO "postgres";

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
    IF v_claims IS NOT NULL
       AND coalesce(v_claims ->> 'role', '') <> 'service_role'
       AND (v_claims ->> 'sub') IS DISTINCT FROM p_admin_id::text THEN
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

ALTER FUNCTION "public"."admin_resolve_market"("p_market_id" "uuid", "p_outcome" "text", "p_admin_id" "uuid") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."approve_market"("p_market_id" "uuid", "p_admin_id" "uuid", "p_notes" "text" DEFAULT NULL::"text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    AS $$
DECLARE
    v_status TEXT;
BEGIN
    SELECT status INTO v_status FROM markets WHERE id = p_market_id FOR UPDATE;

    IF NOT FOUND THEN RAISE EXCEPTION 'Market not found'; END IF;

    IF v_status != 'pending_review' THEN
        RAISE EXCEPTION 'Market is not pending review (current status: %)', v_status;
    END IF;

    UPDATE markets SET
        status = 'open',
        reviewed_by = p_admin_id,
        review_date = now(),
        review_notes = p_notes
    WHERE id = p_market_id;

    RETURN jsonb_build_object(
        'market_id', p_market_id,
        'status', 'open',
        'reviewed_by', p_admin_id
    );
END;
$$;

ALTER FUNCTION "public"."approve_market"("p_market_id" "uuid", "p_admin_id" "uuid", "p_notes" "text") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."cast_community_vote"("p_market_id" "uuid", "p_voter_id" "uuid", "p_vote" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
    v_status TEXT;
    v_resolution_end TIMESTAMPTZ;
    v_creator_id UUID;
    v_vote_id UUID;
BEGIN
    IF p_vote NOT IN ('YES', 'NO') THEN
        RAISE EXCEPTION 'Invalid vote: must be YES or NO';
    END IF;

    SELECT status, resolution_window_end, creator_id
    INTO v_status, v_resolution_end, v_creator_id
    FROM markets WHERE id = p_market_id FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Market not found';
    END IF;

    -- Allow voting during closed, pending_resolution states while within resolution window
    IF v_status NOT IN ('closed', 'pending_resolution') THEN
        RAISE EXCEPTION 'Market is not in the resolution period';
    END IF;

    IF v_resolution_end IS NULL THEN
        RAISE EXCEPTION 'Resolution window has not been set for this market';
    END IF;

    IF clock_timestamp() >= v_resolution_end THEN
        RAISE EXCEPTION 'Resolution voting window has expired';
    END IF;

    IF p_voter_id = v_creator_id THEN
        RAISE EXCEPTION 'Market creators cannot cast community votes on their own market';
    END IF;

    INSERT INTO community_votes (market_id, voter_id, selected_outcome)
    VALUES (p_market_id, p_voter_id, p_vote)
    RETURNING id INTO v_vote_id;

    RETURN jsonb_build_object(
        'id', v_vote_id,
        'market_id', p_market_id,
        'voter_id', p_voter_id,
        'selected_outcome', p_vote
    );
END;
$$;

ALTER FUNCTION "public"."cast_community_vote"("p_market_id" "uuid", "p_voter_id" "uuid", "p_vote" "text") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."cast_dispute_vote"("p_dispute_id" "uuid", "p_voter_id" "uuid", "p_vote" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
    v_market_id       UUID;
    v_market_status   TEXT;
    v_creator_id      UUID;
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

    IF now() >= v_voting_deadline THEN
        RAISE EXCEPTION 'Voting window has expired';
    END IF;

    SELECT status, creator_id INTO v_market_status, v_creator_id
    FROM markets WHERE id = v_market_id FOR UPDATE;

    IF v_market_status != 'disputed' THEN
        RAISE EXCEPTION 'Market is not in disputed status';
    END IF;

    -- neutrality: not the creator
    IF p_voter_id = v_creator_id THEN
        RAISE EXCEPTION 'Market creator cannot vote on disputes';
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

ALTER FUNCTION "public"."cast_dispute_vote"("p_dispute_id" "uuid", "p_voter_id" "uuid", "p_vote" "text") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."check_and_award_badges"("p_user_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
    v_balance NUMERIC;
    v_correct_bets INTEGER;
    v_markets_created INTEGER;
    v_total_bets INTEGER;
    v_max_single_bet NUMERIC;
    v_badge RECORD;
    v_new_badges JSONB := '[]'::JSONB;
BEGIN
    SELECT tartan_coin_balance INTO v_balance FROM profiles WHERE id = p_user_id;

    SELECT COUNT(*) INTO v_correct_bets
    FROM bets b JOIN markets m ON b.market_id = m.id
    WHERE b.user_id = p_user_id
      AND m.status = 'resolved'
      AND b.side = m.resolved_outcome;

    SELECT COUNT(*) INTO v_markets_created
    FROM markets
    WHERE creator_id = p_user_id
      AND status NOT IN ('pending_review', 'denied');

    SELECT COUNT(*) INTO v_total_bets FROM bets WHERE user_id = p_user_id;

    SELECT COALESCE(MAX(amount), 0) INTO v_max_single_bet FROM bets WHERE user_id = p_user_id;

    FOR v_badge IN
        SELECT * FROM badge_definitions ORDER BY track, tier DESC
    LOOP
        DECLARE
            v_current_value NUMERIC;
            v_current_tier INTEGER;
        BEGIN
            v_current_value := CASE v_badge.track
                WHEN 'steel_baron' THEN v_balance
                WHEN 'oracle' THEN v_correct_bets
                WHEN 'architect' THEN v_markets_created
                WHEN 'degen' THEN v_total_bets
                WHEN 'whale' THEN v_max_single_bet
            END;

            IF v_current_value >= v_badge.threshold THEN
                SELECT tier INTO v_current_tier
                FROM user_badges WHERE user_id = p_user_id AND track = v_badge.track;

                IF NOT FOUND OR v_current_tier < v_badge.tier THEN
                    INSERT INTO user_badges AS earned (user_id, badge_id, track, tier)
                    VALUES (p_user_id, v_badge.id, v_badge.track, v_badge.tier)
                    ON CONFLICT (user_id, track) DO UPDATE
                    SET badge_id = EXCLUDED.badge_id, tier = EXCLUDED.tier, earned_at = now()
                    WHERE earned.tier < EXCLUDED.tier;

                    -- A concurrent check may have already awarded this tier or a higher one.
                    IF FOUND THEN
                        v_new_badges := v_new_badges || jsonb_build_object(
                            'track', v_badge.track,
                            'tier', v_badge.tier,
                            'name', v_badge.name
                        );
                        PERFORM private.notify_badge_earned(
                            p_user_id, v_badge.track, v_badge.tier, v_badge.name
                        );
                    END IF;
                END IF;

                CONTINUE;
            END IF;
        END;
    END LOOP;

    RETURN v_new_badges;
END;
$$;

ALTER FUNCTION "public"."check_and_award_badges"("p_user_id" "uuid") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."check_claim_eligibility"("p_user_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    AS $$
DECLARE
    v_today DATE;
    v_balance NUMERIC;
    v_claimed_today BOOLEAN;
    v_eligible BOOLEAN;
    v_claim_amount NUMERIC;
    v_cap NUMERIC := 5000;
BEGIN
    v_today := (now() AT TIME ZONE 'America/New_York')::date;

    SELECT tartan_coin_balance INTO v_balance FROM profiles WHERE id = p_user_id;

    IF NOT FOUND THEN RAISE EXCEPTION 'User not found'; END IF;

    v_claimed_today := EXISTS (
        SELECT 1 FROM transactions
        WHERE user_id = p_user_id
          AND transaction_type = 'daily_claim'
          AND (created_at AT TIME ZONE 'America/New_York')::date = v_today
    );

    v_eligible := NOT v_claimed_today AND v_balance < v_cap;
    v_claim_amount := CASE
        WHEN NOT v_eligible THEN 0
        ELSE LEAST(1000, v_cap - v_balance)
    END;

    RETURN jsonb_build_object(
        'eligible', v_eligible,
        'claimed_today', v_claimed_today,
        'balance', v_balance,
        'claim_amount', v_claim_amount,
        'cap', v_cap,
        'above_cap', v_balance >= v_cap
    );
END;
$$;

ALTER FUNCTION "public"."check_claim_eligibility"("p_user_id" "uuid") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."claim_daily_tartan_coins"("p_user_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    AS $$
DECLARE
    v_today   DATE;
    v_balance NUMERIC;
    v_claim_amount NUMERIC;
    v_cap NUMERIC := 5000;
BEGIN
    v_today := (now() AT TIME ZONE 'America/New_York')::date;

    SELECT tartan_coin_balance INTO v_balance FROM profiles WHERE id = p_user_id FOR UPDATE;

    IF NOT FOUND THEN RAISE EXCEPTION 'User not found'; END IF;

    IF EXISTS (
        SELECT 1 FROM transactions
        WHERE user_id = p_user_id
          AND transaction_type = 'daily_claim'
          AND (created_at AT TIME ZONE 'America/New_York')::date = v_today
    ) THEN
        RAISE EXCEPTION 'Already claimed today';
    END IF;

    IF v_balance >= v_cap THEN
        RAISE EXCEPTION 'Balance is at or above the daily claim cap of 5000';
    END IF;

    v_claim_amount := LEAST(1000, v_cap - v_balance);

    IF v_claim_amount <= 0 THEN
        RAISE EXCEPTION 'Balance is at or above the daily claim cap of 5000';
    END IF;

    UPDATE profiles SET tartan_coin_balance = tartan_coin_balance + v_claim_amount WHERE id = p_user_id;

    INSERT INTO transactions (user_id, transaction_type, amount)
    VALUES (p_user_id, 'daily_claim', v_claim_amount);

    RETURN jsonb_build_object(
        'new_balance', v_balance + v_claim_amount,
        'claimed_amount', v_claim_amount,
        'claimed_at', now()
    );
END;
$$;

ALTER FUNCTION "public"."claim_daily_tartan_coins"("p_user_id" "uuid") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."close_expired_market"("p_market_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
-- Lifecycle transition: the only path that closes an open market at its close
-- time. place_bet checks close_at itself, so betting stops on time regardless.
DECLARE
    v_market markets%ROWTYPE;
BEGIN
    SELECT * INTO v_market FROM markets WHERE id = p_market_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Market not found';
    END IF;
    IF v_market.status <> 'open' OR v_market.close_at > now() THEN
        RAISE EXCEPTION 'Market has not reached its close time';
    END IF;

    UPDATE markets SET status = 'closed' WHERE id = p_market_id;
    RETURN jsonb_build_object('market_id', p_market_id, 'status', 'closed');
END;
$$;

ALTER FUNCTION "public"."close_expired_market"("p_market_id" "uuid") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."create_market_notification"("p_user_id" "uuid", "p_type" "text", "p_title" "text", "p_body" "text", "p_market_id" "uuid", "p_metadata" "jsonb" DEFAULT '{}'::"jsonb") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
BEGIN
    IF p_type IN ('market_resolved', 'payout_received') THEN
        RAISE EXCEPTION 'Settlement notifications are generated by market settlement';
    END IF;

    RETURN private.create_market_notification(p_user_id, p_type, p_title, p_body, p_market_id, p_metadata);
END;
$$;

ALTER FUNCTION "public"."create_market_notification"("p_user_id" "uuid", "p_type" "text", "p_title" "text", "p_body" "text", "p_market_id" "uuid", "p_metadata" "jsonb") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."deny_market"("p_market_id" "uuid", "p_admin_id" "uuid", "p_notes" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    AS $$
DECLARE
    v_status TEXT;
BEGIN
    SELECT status INTO v_status FROM markets WHERE id = p_market_id FOR UPDATE;

    IF NOT FOUND THEN RAISE EXCEPTION 'Market not found'; END IF;

    IF v_status != 'pending_review' THEN
        RAISE EXCEPTION 'Market is not pending review (current status: %)', v_status;
    END IF;

    IF p_notes IS NULL OR trim(p_notes) = '' THEN
        RAISE EXCEPTION 'Notes are required when denying a market';
    END IF;

    UPDATE markets SET
        status = 'denied',
        reviewed_by = p_admin_id,
        review_date = now(),
        review_notes = p_notes
    WHERE id = p_market_id;

    RETURN jsonb_build_object(
        'market_id', p_market_id,
        'status', 'denied',
        'reviewed_by', p_admin_id
    );
END;
$$;

ALTER FUNCTION "public"."deny_market"("p_market_id" "uuid", "p_admin_id" "uuid", "p_notes" "text") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."enforce_cmu_email_domain"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
BEGIN
    IF NEW.email IS NULL OR (
        lower(NEW.email) NOT LIKE '%@andrew.cmu.edu'
        AND NOT EXISTS (
            SELECT FROM private.signup_email_exceptions
            WHERE email = lower(NEW.email)
        )
    ) THEN
        RAISE EXCEPTION 'Only @andrew.cmu.edu emails or operator-approved accounts are allowed.';
    END IF;
    RETURN NEW;
END;
$$;

ALTER FUNCTION "public"."enforce_cmu_email_domain"() OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."escalate_to_admin_review"("p_market_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
-- Lifecycle transition: a dispute vote or community vote that ended without a
-- quorum of 3 and a clear majority goes to admin review.
DECLARE
    v_market   markets%ROWTYPE;
    v_deadline TIMESTAMPTZ;
    v_yes      INTEGER;
    v_no       INTEGER;
BEGIN
    SELECT * INTO v_market FROM markets WHERE id = p_market_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Market not found';
    END IF;

    IF v_market.status = 'disputed' THEN
        SELECT voting_deadline INTO v_deadline FROM disputes WHERE market_id = p_market_id;
        SELECT count(*) FILTER (WHERE selected_outcome = 'YES'), count(*) FILTER (WHERE selected_outcome = 'NO')
        INTO v_yes, v_no FROM resolution_votes WHERE market_id = p_market_id;
    ELSIF v_market.status = 'pending_resolution' AND v_market.proposed_outcome IS NULL THEN
        v_deadline := v_market.resolution_window_end;
        SELECT count(*) FILTER (WHERE selected_outcome = 'YES'), count(*) FILTER (WHERE selected_outcome = 'NO')
        INTO v_yes, v_no FROM community_votes WHERE market_id = p_market_id;
    ELSE
        RAISE EXCEPTION 'Market has no vote to escalate';
    END IF;

    IF v_deadline IS NULL OR clock_timestamp() < v_deadline THEN
        RAISE EXCEPTION 'Market vote has not ended';
    END IF;
    IF v_yes + v_no >= 3 AND v_yes <> v_no THEN
        RAISE EXCEPTION 'Market vote reached a decision';
    END IF;

    UPDATE markets SET status = 'admin_review' WHERE id = p_market_id;
    RETURN jsonb_build_object('market_id', p_market_id, 'status', 'admin_review');
END;
$$;

ALTER FUNCTION "public"."escalate_to_admin_review"("p_market_id" "uuid") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."expire_market_proposal"("p_market_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
-- Lifecycle transition: a proposal still unreviewed at its close time is denied.
-- No reviewer is recorded because no admin reviewed it.
DECLARE
    v_market markets%ROWTYPE;
BEGIN
    SELECT * INTO v_market FROM markets WHERE id = p_market_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Market not found';
    END IF;
    IF v_market.status <> 'pending_review' OR v_market.close_at > now() THEN
        RAISE EXCEPTION 'Market proposal has not expired';
    END IF;

    UPDATE markets SET
        status       = 'denied',
        review_date  = now(),
        review_notes = 'Market expired before review. Sorry we could not review your market in time. For best results, propose markets at least 72 hours before close time.'
    WHERE id = p_market_id;

    RETURN jsonb_build_object('market_id', p_market_id, 'status', 'denied');
END;
$$;

ALTER FUNCTION "public"."expire_market_proposal"("p_market_id" "uuid") OWNER TO "postgres";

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
    IF v_claims IS NOT NULL
       AND coalesce(v_claims ->> 'role', '') <> 'service_role'
       AND (v_claims ->> 'sub') IS DISTINCT FROM p_submitter_id::text THEN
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
    IF p_submitter_id = v_market.creator_id THEN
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

ALTER FUNCTION "public"."file_dispute"("p_market_id" "uuid", "p_submitter_id" "uuid", "p_explanation" "text") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."finalize_resolution"("p_market_id" "uuid", "p_outcome" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
    v_status TEXT;
BEGIN
    SELECT status INTO v_status FROM markets WHERE id = p_market_id FOR UPDATE;
    -- Lifecycle settlement (creator proposal, dispute vote, community vote).
    -- Escalated markets settle only through admin_resolve_market.
    IF v_status = 'admin_review' THEN
        RAISE EXCEPTION 'Markets in admin_review require admin resolution';
    END IF;
    RETURN private.settle_binary_market(p_market_id, p_outcome);
END;
$$;

ALTER FUNCTION "public"."finalize_resolution"("p_market_id" "uuid", "p_outcome" "text") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."get_gains_leaderboard"("p_since" timestamp with time zone, "p_limit" integer) RETURNS TABLE("id" "uuid", "andrew_id" "text", "display_name" "text", "tartan_coin_balance" numeric, "gains" numeric)
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    AS $$
BEGIN
    RETURN QUERY
    WITH agg AS (
        SELECT t.user_id AS uid, SUM(t.amount)::NUMERIC AS total
        FROM transactions t
        WHERE t.transaction_type = 'payout'
          AND (p_since IS NULL OR t.created_at >= p_since)
        GROUP BY t.user_id
        HAVING SUM(t.amount) > 0
    )
    SELECT
        p.id,
        p.andrew_id,
        p.display_name,
        p.tartan_coin_balance,
        ROUND(a.total, 2) AS gains
    FROM agg a
    JOIN profiles p ON p.id = a.uid
    ORDER BY a.total DESC
    LIMIT p_limit;
END;
$$;

ALTER FUNCTION "public"."get_gains_leaderboard"("p_since" timestamp with time zone, "p_limit" integer) OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."get_networth_leaderboard"("p_limit" integer) RETURNS TABLE("id" "uuid", "andrew_id" "text", "display_name" "text", "tartan_coin_balance" numeric, "gain" numeric, "equipped_badges" "jsonb", "avatar_url" "text")
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
    WITH open_stakes AS (
        SELECT b.user_id, COALESCE(SUM(b.amount), 0) AS stake
        FROM bets b
        JOIN markets m ON m.id = b.market_id
        WHERE m.status NOT IN ('resolved', 'denied')
        GROUP BY b.user_id
    ),
    deposits AS (
        SELECT t.user_id, COALESCE(SUM(t.amount), 0) AS total
        FROM transactions t
        WHERE t.transaction_type IN ('initial_grant', 'daily_claim')
        GROUP BY t.user_id
    )
    SELECT
        p.id,
        p.andrew_id,
        p.display_name,
        p.tartan_coin_balance,
        (p.tartan_coin_balance + COALESCE(s.stake, 0) - COALESCE(d.total, 0)) AS gain,
        p.equipped_badges,
        p.avatar_url
    FROM profiles p
    LEFT JOIN open_stakes s ON s.user_id = p.id
    LEFT JOIN deposits d ON d.user_id = p.id
    ORDER BY gain DESC
    LIMIT p_limit;
$$;

ALTER FUNCTION "public"."get_networth_leaderboard"("p_limit" integer) OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."get_unread_notification_count"("p_user_id" "uuid") RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
    RETURN (
        SELECT COUNT(*)::INTEGER
        FROM notifications
        WHERE user_id = p_user_id AND is_read = FALSE
    );
END;
$$;

ALTER FUNCTION "public"."get_unread_notification_count"("p_user_id" "uuid") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."get_user_badge_stats"("p_user_id" "uuid") RETURNS TABLE("steel_baron" numeric, "oracle" bigint, "architect" bigint, "degen" bigint, "whale" numeric)
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    AS $$
BEGIN
    RETURN QUERY
    SELECT
        COALESCE((SELECT tartan_coin_balance FROM profiles WHERE id = p_user_id), 0)::NUMERIC
            AS steel_baron,
        (
            SELECT COUNT(*)
            FROM bets b
            JOIN markets m ON b.market_id = m.id
            WHERE b.user_id = p_user_id
              AND m.status = 'resolved'
              AND b.side = m.resolved_outcome
        ) AS oracle,
        (
            SELECT COUNT(*)
            FROM markets
            WHERE creator_id = p_user_id
              AND status NOT IN ('pending_review', 'denied')
        ) AS architect,
        (
            SELECT COUNT(*)
            FROM bets
            WHERE user_id = p_user_id
        ) AS degen,
        COALESCE(
            (SELECT MAX(amount) FROM bets WHERE user_id = p_user_id),
            0
        )::NUMERIC AS whale;
END;
$$;

ALTER FUNCTION "public"."get_user_badge_stats"("p_user_id" "uuid") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."handle_new_user"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
BEGIN
    INSERT INTO public.profiles (id, andrew_id, display_name)
    VALUES (
        NEW.id,
        COALESCE(NEW.raw_user_meta_data->>'andrew_id', split_part(NEW.email, '@', 1)),
        COALESCE(NEW.raw_user_meta_data->>'full_name', split_part(NEW.email, '@', 1))
    );
    INSERT INTO public.transactions (user_id, transaction_type, amount)
    VALUES (NEW.id, 'initial_grant', 1000);
    RETURN NEW;
END;
$$;

ALTER FUNCTION "public"."handle_new_user"() OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."list_dispute_submissions"("p_market_id" "uuid", "p_limit" integer DEFAULT 50, "p_offset" integer DEFAULT 0) RETURNS "jsonb"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
    SELECT jsonb_build_object(
        'total', (SELECT count(*) FROM dispute_submissions WHERE market_id = p_market_id),
        'has_submitted', coalesce(auth.uid() IS NOT NULL AND EXISTS (
            SELECT 1 FROM dispute_submissions
            WHERE market_id = p_market_id AND submitter_id = auth.uid()
        ), FALSE),
        'items', coalesce((
            SELECT jsonb_agg(item ORDER BY created_at, id) FROM (
                SELECT jsonb_build_object(
                           'id', id,
                           'explanation', explanation,
                           'created_at', created_at,
                           'is_mine', submitter_id IS NOT DISTINCT FROM auth.uid()
                       ) AS item, created_at, id
                FROM dispute_submissions
                WHERE market_id = p_market_id
                ORDER BY created_at, id
                LIMIT least(greatest(p_limit, 1), 100) OFFSET greatest(p_offset, 0)
            ) page
        ), '[]'::jsonb)
    );
$$;

ALTER FUNCTION "public"."list_dispute_submissions"("p_market_id" "uuid", "p_limit" integer, "p_offset" integer) OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."notify_admins_market_submitted"("p_market_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  m markets%ROWTYPE;
  creator_name text;
  admin_record RECORD;
  notification_body text;
BEGIN
  SELECT * INTO m FROM markets WHERE id = p_market_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Market not found';
  END IF;
  IF m.creator_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Only the market creator can trigger admin notifications for this market';
  END IF;

  SELECT COALESCE(display_name, andrew_id, 'Unknown') INTO creator_name
  FROM profiles WHERE id = m.creator_id;

  notification_body := format(
    E'A new market has been submitted for review by %s.\n\nTitle: %s\nDescription: %s\nCategory: %s\nClose Date: %s\n\nPlease review the market in the Admin panel.',
    creator_name,
    m.title,
    m.description,
    m.category,
    m.close_at::text
  );

  FOR admin_record IN
    SELECT id FROM profiles WHERE role IN ('admin', 'super_admin')
  LOOP
    INSERT INTO notifications (user_id, type, title, body, metadata)
    VALUES (
      admin_record.id,
      'market_submitted',
      'New Market Awaiting Review',
      notification_body,
      jsonb_build_object('market_id', m.id::text, 'creator_id', m.creator_id::text)
    );
  END LOOP;
END;
$$;

ALTER FUNCTION "public"."notify_admins_market_submitted"("p_market_id" "uuid") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."place_bet"("p_user_id" "uuid", "p_market_id" "uuid", "p_side" "text", "p_amount" numeric) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
    v_balance       NUMERIC;
    v_market_status TEXT;
    v_market_type   TEXT;
    v_close_at      TIMESTAMPTZ;
    v_creator_id    UUID;
    v_bet_id        UUID;
BEGIN
    IF p_side NOT IN ('YES', 'NO') THEN
        RAISE EXCEPTION 'Invalid side: must be YES or NO';
    END IF;
    IF p_amount <= 0 THEN
        RAISE EXCEPTION 'Bet amount must be positive';
    END IF;

    SELECT status, market_type, close_at, creator_id
    INTO v_market_status, v_market_type, v_close_at, v_creator_id
    FROM markets WHERE id = p_market_id FOR UPDATE;

    IF NOT FOUND THEN RAISE EXCEPTION 'Market not found'; END IF;
    IF v_market_type <> 'binary' THEN
        RAISE EXCEPTION 'Only binary YES/NO markets are supported.';
    END IF;

    -- Creator cannot bet on their own market
    IF p_user_id = v_creator_id THEN
        RAISE EXCEPTION 'Market creators cannot place bets on their own markets';
    END IF;

    -- Check both status AND close_at timestamp
    IF v_market_status != 'open' THEN
        RAISE EXCEPTION 'Market is not open for betting';
    END IF;

    IF v_close_at <= now() THEN
        UPDATE markets SET status = 'closed' WHERE id = p_market_id;
        RAISE EXCEPTION 'Market has closed';
    END IF;

    SELECT tartan_coin_balance INTO v_balance
    FROM profiles WHERE id = p_user_id FOR UPDATE;

    IF NOT FOUND THEN RAISE EXCEPTION 'User not found'; END IF;
    IF v_balance < p_amount THEN RAISE EXCEPTION 'Insufficient balance'; END IF;

    UPDATE profiles SET tartan_coin_balance = tartan_coin_balance - p_amount WHERE id = p_user_id;

    IF p_side = 'YES' THEN
        UPDATE markets SET yes_pool_total = yes_pool_total + p_amount WHERE id = p_market_id;
    ELSE
        UPDATE markets SET no_pool_total = no_pool_total + p_amount WHERE id = p_market_id;
    END IF;

    INSERT INTO bets (user_id, market_id, side, amount)
    VALUES (p_user_id, p_market_id, p_side, p_amount)
    RETURNING id INTO v_bet_id;

    INSERT INTO transactions (user_id, market_id, transaction_type, amount)
    VALUES (p_user_id, p_market_id, 'bet_placement', -p_amount);

    RETURN jsonb_build_object(
        'bet_id', v_bet_id,
        'new_balance', v_balance - p_amount
    );
END;
$$;

ALTER FUNCTION "public"."place_bet"("p_user_id" "uuid", "p_market_id" "uuid", "p_side" "text", "p_amount" numeric) OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."place_multichoice_bet"("p_user_id" "uuid", "p_market_id" "uuid", "p_option_id" "uuid", "p_amount" numeric) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
    v_balance NUMERIC;
    v_creator UUID;
    v_close_at TIMESTAMPTZ;
    v_market_status TEXT;
    v_market_type   TEXT;
    v_option_market UUID;
    v_bet_id        UUID;
BEGIN
    IF p_amount <= 0 THEN
        RAISE EXCEPTION 'Bet amount must be positive';
    END IF;

    -- Verify option belongs to the market
    SELECT market_id INTO v_option_market
    FROM market_options WHERE id = p_option_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Option not found';
    END IF;

    IF v_option_market != p_market_id THEN
        RAISE EXCEPTION 'Option does not belong to this market';
    END IF;

    -- Lock user and check balance
    SELECT status, market_type, creator_id, close_at INTO v_market_status, v_market_type, v_creator, v_close_at
    FROM markets WHERE id = p_market_id FOR UPDATE;

    IF NOT FOUND THEN RAISE EXCEPTION 'Market not found'; END IF;
    IF v_market_status != 'open' THEN RAISE EXCEPTION 'Market is not open for betting'; END IF;
    IF v_market_type != 'multichoice' THEN RAISE EXCEPTION 'Market is not multichoice'; END IF;

    IF p_user_id = v_creator THEN RAISE EXCEPTION 'Market creators cannot place bets on their own markets'; END IF;
    IF clock_timestamp() >= v_close_at THEN RAISE EXCEPTION 'Market has closed'; END IF;

    SELECT tartan_coin_balance INTO v_balance
    FROM profiles WHERE id = p_user_id FOR UPDATE;

    IF NOT FOUND THEN RAISE EXCEPTION 'User not found'; END IF;
    IF v_balance < p_amount THEN RAISE EXCEPTION 'Insufficient balance'; END IF;

    -- Lock market and check status

    -- Deduct balance
    UPDATE profiles SET tartan_coin_balance = tartan_coin_balance - p_amount WHERE id = p_user_id;

    -- Update option pool
    UPDATE market_options SET pool_total = pool_total + p_amount WHERE id = p_option_id;

    -- Record the bet
    INSERT INTO bets (user_id, market_id, option_id, amount)
    VALUES (p_user_id, p_market_id, p_option_id, p_amount)
    RETURNING id INTO v_bet_id;

    -- Record transaction
    INSERT INTO transactions (user_id, market_id, transaction_type, amount)
    VALUES (p_user_id, p_market_id, 'bet_placement', -p_amount);

    RETURN jsonb_build_object(
        'bet_id', v_bet_id,
        'new_balance', v_balance - p_amount
    );
END;
$$;

ALTER FUNCTION "public"."place_multichoice_bet"("p_user_id" "uuid", "p_market_id" "uuid", "p_option_id" "uuid", "p_amount" numeric) OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."prevent_resolved_market_update"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
BEGIN
    IF OLD.status = 'resolved' AND NEW.status = 'resolved' THEN
        IF NEW.title != OLD.title OR NEW.description != OLD.description
           OR NEW.resolution_criteria != OLD.resolution_criteria THEN
            RAISE EXCEPTION 'Cannot modify a resolved market';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

ALTER FUNCTION "public"."prevent_resolved_market_update"() OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."propose_resolution"("p_market_id" "uuid", "p_outcome" "text", "p_proposer_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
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

ALTER FUNCTION "public"."propose_resolution"("p_market_id" "uuid", "p_outcome" "text", "p_proposer_id" "uuid") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."resolve_multichoice_market"("p_market_id" "uuid", "p_winning_option_ids" "uuid"[]) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    AS $$
DECLARE
    v_market_type TEXT;
    v_multichoice_type TEXT;
    v_status TEXT;
    v_total_pool NUMERIC := 0;
    v_winning_pool NUMERIC := 0;
    v_opt RECORD;
    v_bet RECORD;
    v_payout NUMERIC;
BEGIN
    SELECT market_type, multichoice_type, status
    INTO v_market_type, v_multichoice_type, v_status
    FROM markets WHERE id = p_market_id FOR UPDATE;

    IF NOT FOUND THEN RAISE EXCEPTION 'Market not found'; END IF;
    IF v_market_type != 'multichoice' THEN RAISE EXCEPTION 'Not a multichoice market'; END IF;
    IF v_status NOT IN ('pending_resolution', 'disputed', 'admin_review', 'closed') THEN
        RAISE EXCEPTION 'Market cannot be resolved from status: %', v_status;
    END IF;

    IF v_multichoice_type = 'exclusive' AND array_length(p_winning_option_ids, 1) != 1 THEN
        RAISE EXCEPTION 'Exclusive markets must have exactly one winner';
    END IF;

    UPDATE market_options SET is_winner = FALSE WHERE market_id = p_market_id;
    UPDATE market_options SET is_winner = TRUE WHERE id = ANY(p_winning_option_ids);

    SELECT COALESCE(SUM(pool_total), 0) INTO v_total_pool
    FROM market_options WHERE market_id = p_market_id;

    SELECT COALESCE(SUM(pool_total), 0) INTO v_winning_pool
    FROM market_options WHERE id = ANY(p_winning_option_ids);

    UPDATE markets SET
        status = 'resolved',
        resolved_at = now()
    WHERE id = p_market_id;

    IF v_winning_pool = 0 THEN
        FOR v_bet IN
            SELECT user_id, amount FROM bets WHERE market_id = p_market_id
        LOOP
            UPDATE profiles SET tartan_coin_balance = tartan_coin_balance + v_bet.amount WHERE id = v_bet.user_id;
            INSERT INTO transactions (user_id, market_id, transaction_type, amount)
            VALUES (v_bet.user_id, p_market_id, 'payout', v_bet.amount);
        END LOOP;
    ELSE
        FOR v_bet IN
            SELECT user_id, SUM(amount) AS user_total
            FROM bets
            WHERE market_id = p_market_id AND option_id = ANY(p_winning_option_ids)
            GROUP BY user_id
        LOOP
            v_payout := TRUNC(v_bet.user_total * (v_total_pool / v_winning_pool), 2);
            UPDATE profiles SET tartan_coin_balance = tartan_coin_balance + v_payout WHERE id = v_bet.user_id;
            INSERT INTO transactions (user_id, market_id, transaction_type, amount)
            VALUES (v_bet.user_id, p_market_id, 'payout', v_payout);
        END LOOP;
    END IF;

    RETURN jsonb_build_object(
        'market_id', p_market_id,
        'status', 'resolved',
        'winning_options', p_winning_option_ids
    );
END;
$$;

ALTER FUNCTION "public"."resolve_multichoice_market"("p_market_id" "uuid", "p_winning_option_ids" "uuid"[]) OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."set_resolution_window"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
BEGIN
    IF NEW.status = 'closed' AND OLD.status = 'open' AND NEW.resolution_window_end IS NULL THEN
        NEW.resolution_window_end := now() + interval '24 hours';
    END IF;
    RETURN NEW;
END;
$$;

ALTER FUNCTION "public"."set_resolution_window"() OWNER TO "postgres";

SET default_tablespace = '';

SET default_table_access_method = "heap";

CREATE TABLE IF NOT EXISTS "private"."signup_email_exceptions" (
    "email" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "signup_email_exceptions_email_check" CHECK ((("email" = "lower"("btrim"("email"))) AND ("email" ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'::"text")))
);

ALTER TABLE "private"."signup_email_exceptions" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."badge_definitions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "track" "text" NOT NULL,
    "tier" integer NOT NULL,
    "name" "text" NOT NULL,
    "description" "text" NOT NULL,
    "threshold" numeric NOT NULL,
    "color" "text" NOT NULL,
    CONSTRAINT "badge_definitions_tier_check" CHECK ((("tier" >= 1) AND ("tier" <= 5)))
);

ALTER TABLE "public"."badge_definitions" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."bets" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "market_id" "uuid" NOT NULL,
    "side" "text",
    "amount" numeric NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "option_id" "uuid",
    CONSTRAINT "bets_amount_check" CHECK (("amount" > (0)::numeric)),
    CONSTRAINT "bets_side_or_option_check" CHECK (((("side" IS NOT NULL) AND ("option_id" IS NULL)) OR (("side" IS NULL) AND ("option_id" IS NOT NULL))))
);

ALTER TABLE "public"."bets" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."community_votes" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "market_id" "uuid" NOT NULL,
    "voter_id" "uuid" NOT NULL,
    "selected_outcome" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "community_votes_selected_outcome_check" CHECK (("selected_outcome" = ANY (ARRAY['YES'::"text", 'NO'::"text"])))
);

ALTER TABLE "public"."community_votes" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."dispute_submissions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "dispute_id" "uuid" NOT NULL,
    "market_id" "uuid" NOT NULL,
    "submitter_id" "uuid" NOT NULL,
    "explanation" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);

ALTER TABLE "public"."dispute_submissions" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."disputes" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "market_id" "uuid" NOT NULL,
    "voting_deadline" timestamp with time zone NOT NULL,
    "resolved_by_admin" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);

ALTER TABLE "public"."disputes" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."market_options" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "market_id" "uuid" NOT NULL,
    "label" "text" NOT NULL,
    "pool_total" numeric DEFAULT 0 NOT NULL,
    "sort_order" integer DEFAULT 0 NOT NULL,
    "is_winner" boolean,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);

ALTER TABLE "public"."market_options" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."markets" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "title" "text" NOT NULL,
    "description" "text" NOT NULL,
    "creator_id" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "close_at" timestamp with time zone NOT NULL,
    "status" "text" DEFAULT 'pending_review'::"text" NOT NULL,
    "resolution_criteria" "text" NOT NULL,
    "category" "text" DEFAULT 'General'::"text" NOT NULL,
    "yes_pool_total" numeric DEFAULT 0 NOT NULL,
    "no_pool_total" numeric DEFAULT 0 NOT NULL,
    "resolved_outcome" "text",
    "resolved_at" timestamp with time zone,
    "official_source" "text",
    "yes_criteria" "text",
    "no_criteria" "text",
    "ambiguity_criteria" "text",
    "proposed_outcome" "text",
    "proposed_at" timestamp with time zone,
    "dispute_deadline" timestamp with time zone,
    "reviewed_by" "uuid",
    "review_date" timestamp with time zone,
    "review_notes" "text",
    "link" "text",
    "market_type" "text" DEFAULT 'binary'::"text" NOT NULL,
    "multichoice_type" "text",
    "resolution_window_end" timestamp with time zone,
    CONSTRAINT "markets_market_type_check" CHECK (("market_type" = ANY (ARRAY['binary'::"text", 'multichoice'::"text"]))),
    CONSTRAINT "markets_multichoice_type_check" CHECK (("multichoice_type" = ANY (ARRAY['exclusive'::"text", 'non_exclusive'::"text"]))),
    CONSTRAINT "markets_proposed_outcome_check" CHECK (("proposed_outcome" = ANY (ARRAY['YES'::"text", 'NO'::"text"]))),
    CONSTRAINT "markets_resolved_outcome_check" CHECK (("resolved_outcome" = ANY (ARRAY['YES'::"text", 'NO'::"text", 'AMBIGUOUS'::"text"]))),
    CONSTRAINT "markets_status_check" CHECK (("status" = ANY (ARRAY['pending_review'::"text", 'open'::"text", 'closed'::"text", 'pending_resolution'::"text", 'disputed'::"text", 'admin_review'::"text", 'resolved'::"text", 'denied'::"text"])))
);

ALTER TABLE "public"."markets" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."notifications" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "type" "text" NOT NULL,
    "title" "text" NOT NULL,
    "body" "text" NOT NULL,
    "metadata" "jsonb" DEFAULT '{}'::"jsonb",
    "is_read" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "market_id" "uuid" GENERATED ALWAYS AS ((("metadata" ->> 'market_id'::"text"))::"uuid") STORED,
    CONSTRAINT "notifications_type_check" CHECK (("type" = ANY (ARRAY['market_approved'::"text", 'market_denied'::"text", 'market_closed'::"text", 'market_resolved'::"text", 'payout_received'::"text", 'badge_earned'::"text", 'system'::"text", 'market_submitted'::"text", 'resolution_reminder'::"text"])))
);

ALTER TABLE "public"."notifications" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."profiles" (
    "id" "uuid" NOT NULL,
    "andrew_id" "text" NOT NULL,
    "display_name" "text" NOT NULL,
    "tartan_coin_balance" numeric DEFAULT 1000 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "role" "text" DEFAULT 'user'::"text" NOT NULL,
    "avatar_url" "text",
    "equipped_badges" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    CONSTRAINT "profiles_role_check" CHECK (("role" = ANY (ARRAY['user'::"text", 'admin'::"text", 'super_admin'::"text"])))
);

ALTER TABLE "public"."profiles" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."resolution_votes" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "market_id" "uuid" NOT NULL,
    "voter_id" "uuid" NOT NULL,
    "selected_outcome" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "dispute_id" "uuid",
    CONSTRAINT "resolution_votes_selected_outcome_check" CHECK (("selected_outcome" = ANY (ARRAY['YES'::"text", 'NO'::"text"])))
);

ALTER TABLE "public"."resolution_votes" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."transactions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "market_id" "uuid",
    "transaction_type" "text" NOT NULL,
    "amount" numeric NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "transactions_transaction_type_check" CHECK (("transaction_type" = ANY (ARRAY['initial_grant'::"text", 'bet_placement'::"text", 'payout'::"text", 'daily_claim'::"text", 'resolution_vote_reward'::"text", 'refund'::"text"])))
);

ALTER TABLE "public"."transactions" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."user_badges" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "badge_id" "uuid" NOT NULL,
    "track" "text" NOT NULL,
    "tier" integer NOT NULL,
    "earned_at" timestamp with time zone DEFAULT "now"() NOT NULL
);

ALTER TABLE "public"."user_badges" OWNER TO "postgres";

ALTER TABLE ONLY "private"."signup_email_exceptions"
    ADD CONSTRAINT "signup_email_exceptions_pkey" PRIMARY KEY ("email");

ALTER TABLE ONLY "public"."badge_definitions"
    ADD CONSTRAINT "badge_definitions_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."badge_definitions"
    ADD CONSTRAINT "badge_definitions_track_tier_key" UNIQUE ("track", "tier");

ALTER TABLE ONLY "public"."bets"
    ADD CONSTRAINT "bets_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."community_votes"
    ADD CONSTRAINT "community_votes_market_id_voter_id_key" UNIQUE ("market_id", "voter_id");

ALTER TABLE ONLY "public"."community_votes"
    ADD CONSTRAINT "community_votes_pkey" PRIMARY KEY ("id");

ALTER TABLE "public"."dispute_submissions"
    ADD CONSTRAINT "dispute_submissions_explanation_check" CHECK ((("explanation" = "btrim"("explanation")) AND (("char_length"("explanation") >= 1) AND ("char_length"("explanation") <= 1000))));

ALTER TABLE ONLY "public"."dispute_submissions"
    ADD CONSTRAINT "dispute_submissions_one_per_user" UNIQUE ("dispute_id", "submitter_id");

ALTER TABLE ONLY "public"."dispute_submissions"
    ADD CONSTRAINT "dispute_submissions_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."disputes"
    ADD CONSTRAINT "disputes_market_id_key" UNIQUE ("market_id");

ALTER TABLE ONLY "public"."disputes"
    ADD CONSTRAINT "disputes_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."market_options"
    ADD CONSTRAINT "market_options_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."markets"
    ADD CONSTRAINT "markets_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."notifications"
    ADD CONSTRAINT "notifications_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_andrew_id_key" UNIQUE ("andrew_id");

ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."resolution_votes"
    ADD CONSTRAINT "resolution_votes_dispute_id_voter_id_key" UNIQUE ("dispute_id", "voter_id");

ALTER TABLE ONLY "public"."resolution_votes"
    ADD CONSTRAINT "resolution_votes_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."transactions"
    ADD CONSTRAINT "transactions_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."user_badges"
    ADD CONSTRAINT "user_badges_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY "public"."user_badges"
    ADD CONSTRAINT "user_badges_user_id_track_key" UNIQUE ("user_id", "track");

CREATE INDEX "idx_bets_market_id" ON "public"."bets" USING "btree" ("market_id");

CREATE INDEX "idx_bets_user_id" ON "public"."bets" USING "btree" ("user_id");

CREATE INDEX "idx_community_votes_market_id" ON "public"."community_votes" USING "btree" ("market_id");

CREATE INDEX "idx_dispute_submissions_market_id" ON "public"."dispute_submissions" USING "btree" ("market_id", "created_at");

CREATE INDEX "idx_disputes_market_id" ON "public"."disputes" USING "btree" ("market_id");

CREATE INDEX "idx_market_options_market_id" ON "public"."market_options" USING "btree" ("market_id");

CREATE INDEX "idx_markets_close_at" ON "public"."markets" USING "btree" ("close_at");

CREATE INDEX "idx_markets_creator_id" ON "public"."markets" USING "btree" ("creator_id");

CREATE INDEX "idx_markets_dispute_deadline" ON "public"."markets" USING "btree" ("dispute_deadline");

CREATE INDEX "idx_markets_review_status" ON "public"."markets" USING "btree" ("status") WHERE ("status" = ANY (ARRAY['pending_review'::"text", 'denied'::"text"]));

CREATE INDEX "idx_markets_status" ON "public"."markets" USING "btree" ("status");

CREATE UNIQUE INDEX "idx_notifications_one_per_badge_tier" ON "public"."notifications" USING "btree" ("user_id", (("metadata" ->> 'track'::"text")), (("metadata" ->> 'tier'::"text"))) WHERE ("type" = 'badge_earned'::"text");

CREATE UNIQUE INDEX "idx_notifications_one_per_market_event" ON "public"."notifications" USING "btree" ("user_id", "type", "market_id") WHERE (("market_id" IS NOT NULL) AND ("type" = ANY (ARRAY['market_approved'::"text", 'market_denied'::"text", 'market_closed'::"text", 'market_resolved'::"text", 'payout_received'::"text", 'market_submitted'::"text"])));

CREATE INDEX "idx_notifications_user_id" ON "public"."notifications" USING "btree" ("user_id");

CREATE INDEX "idx_notifications_user_unread" ON "public"."notifications" USING "btree" ("user_id", "is_read") WHERE ("is_read" = false);

CREATE INDEX "idx_profiles_andrew_id" ON "public"."profiles" USING "btree" ("andrew_id");

CREATE INDEX "idx_resolution_votes_dispute_id" ON "public"."resolution_votes" USING "btree" ("dispute_id");

CREATE INDEX "idx_resolution_votes_market_id" ON "public"."resolution_votes" USING "btree" ("market_id");

CREATE INDEX "idx_transactions_market_id" ON "public"."transactions" USING "btree" ("market_id");

CREATE INDEX "idx_transactions_user_id" ON "public"."transactions" USING "btree" ("user_id");

CREATE UNIQUE INDEX "idx_unique_daily_claim" ON "public"."transactions" USING "btree" ("user_id", ((("created_at" AT TIME ZONE 'America/New_York'::"text"))::"date")) WHERE ("transaction_type" = 'daily_claim'::"text");

CREATE INDEX "idx_user_badges_user_id" ON "public"."user_badges" USING "btree" ("user_id");

CREATE OR REPLACE TRIGGER "auto_set_resolution_window" BEFORE UPDATE ON "public"."markets" FOR EACH ROW EXECUTE FUNCTION "public"."set_resolution_window"();

CREATE OR REPLACE TRIGGER "guard_market_type" BEFORE UPDATE OF "market_type" ON "public"."markets" FOR EACH ROW WHEN (("old"."market_type" IS DISTINCT FROM "new"."market_type")) EXECUTE FUNCTION "private"."guard_market_type"();

CREATE OR REPLACE TRIGGER "guard_resolved_market" BEFORE UPDATE ON "public"."markets" FOR EACH ROW EXECUTE FUNCTION "public"."prevent_resolved_market_update"();

ALTER TABLE ONLY "public"."bets"
    ADD CONSTRAINT "bets_market_id_fkey" FOREIGN KEY ("market_id") REFERENCES "public"."markets"("id");

ALTER TABLE ONLY "public"."bets"
    ADD CONSTRAINT "bets_option_id_fkey" FOREIGN KEY ("option_id") REFERENCES "public"."market_options"("id");

ALTER TABLE ONLY "public"."bets"
    ADD CONSTRAINT "bets_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id");

ALTER TABLE ONLY "public"."community_votes"
    ADD CONSTRAINT "community_votes_market_id_fkey" FOREIGN KEY ("market_id") REFERENCES "public"."markets"("id");

ALTER TABLE ONLY "public"."community_votes"
    ADD CONSTRAINT "community_votes_voter_id_fkey" FOREIGN KEY ("voter_id") REFERENCES "public"."profiles"("id");

ALTER TABLE ONLY "public"."dispute_submissions"
    ADD CONSTRAINT "dispute_submissions_dispute_id_fkey" FOREIGN KEY ("dispute_id") REFERENCES "public"."disputes"("id");

ALTER TABLE ONLY "public"."dispute_submissions"
    ADD CONSTRAINT "dispute_submissions_market_id_fkey" FOREIGN KEY ("market_id") REFERENCES "public"."markets"("id");

ALTER TABLE ONLY "public"."dispute_submissions"
    ADD CONSTRAINT "dispute_submissions_submitter_id_fkey" FOREIGN KEY ("submitter_id") REFERENCES "public"."profiles"("id");

ALTER TABLE ONLY "public"."disputes"
    ADD CONSTRAINT "disputes_market_id_fkey" FOREIGN KEY ("market_id") REFERENCES "public"."markets"("id");

ALTER TABLE ONLY "public"."market_options"
    ADD CONSTRAINT "market_options_market_id_fkey" FOREIGN KEY ("market_id") REFERENCES "public"."markets"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."markets"
    ADD CONSTRAINT "markets_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "public"."profiles"("id");

ALTER TABLE ONLY "public"."markets"
    ADD CONSTRAINT "markets_reviewed_by_fkey" FOREIGN KEY ("reviewed_by") REFERENCES "public"."profiles"("id");

ALTER TABLE ONLY "public"."notifications"
    ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_id_fkey" FOREIGN KEY ("id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;

ALTER TABLE ONLY "public"."resolution_votes"
    ADD CONSTRAINT "resolution_votes_dispute_id_fkey" FOREIGN KEY ("dispute_id") REFERENCES "public"."disputes"("id");

ALTER TABLE ONLY "public"."resolution_votes"
    ADD CONSTRAINT "resolution_votes_market_id_fkey" FOREIGN KEY ("market_id") REFERENCES "public"."markets"("id");

ALTER TABLE ONLY "public"."resolution_votes"
    ADD CONSTRAINT "resolution_votes_voter_id_fkey" FOREIGN KEY ("voter_id") REFERENCES "public"."profiles"("id");

ALTER TABLE ONLY "public"."transactions"
    ADD CONSTRAINT "transactions_market_id_fkey" FOREIGN KEY ("market_id") REFERENCES "public"."markets"("id");

ALTER TABLE ONLY "public"."transactions"
    ADD CONSTRAINT "transactions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id");

ALTER TABLE ONLY "public"."user_badges"
    ADD CONSTRAINT "user_badges_badge_id_fkey" FOREIGN KEY ("badge_id") REFERENCES "public"."badge_definitions"("id");

ALTER TABLE ONLY "public"."user_badges"
    ADD CONSTRAINT "user_badges_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;

ALTER TABLE "private"."signup_email_exceptions" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins can update any market" ON "public"."markets" FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM "public"."profiles"
  WHERE (("profiles"."id" = "auth"."uid"()) AND ("profiles"."role" = ANY (ARRAY['admin'::"text", 'super_admin'::"text"]))))));

CREATE POLICY "Admins can view all transactions" ON "public"."transactions" FOR SELECT USING ((("auth"."uid"() = "user_id") OR (EXISTS ( SELECT 1
   FROM "public"."profiles"
  WHERE (("profiles"."id" = "auth"."uid"()) AND ("profiles"."role" = ANY (ARRAY['admin'::"text", 'super_admin'::"text"])))))));

CREATE POLICY "Authenticated users can cast community votes" ON "public"."community_votes" FOR INSERT WITH CHECK (("auth"."uid"() = "voter_id"));

CREATE POLICY "Authenticated users can create markets" ON "public"."markets" FOR INSERT WITH CHECK ((("auth"."uid"() = "creator_id") AND ("market_type" = 'binary'::"text") AND ("multichoice_type" IS NULL)));

CREATE POLICY "Authenticated users can vote" ON "public"."resolution_votes" FOR INSERT WITH CHECK (("auth"."uid"() = "voter_id"));

CREATE POLICY "Badge definitions are viewable by everyone" ON "public"."badge_definitions" FOR SELECT USING (true);

CREATE POLICY "Bets are viewable by everyone" ON "public"."bets" FOR SELECT USING (true);

CREATE POLICY "Community votes are viewable by everyone" ON "public"."community_votes" FOR SELECT USING (true);

CREATE POLICY "Disputes are viewable by everyone" ON "public"."disputes" FOR SELECT USING (true);

CREATE POLICY "Market options follow market visibility" ON "public"."market_options" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."markets"
  WHERE ("markets"."id" = "market_options"."market_id"))));

CREATE POLICY "Markets visible to public or creator or admin" ON "public"."markets" FOR SELECT USING ((("status" <> ALL (ARRAY['pending_review'::"text", 'denied'::"text"])) OR ("creator_id" = ( SELECT "auth"."uid"() AS "uid")) OR (EXISTS ( SELECT 1
   FROM "public"."profiles"
  WHERE (("profiles"."id" = ( SELECT "auth"."uid"() AS "uid")) AND ("profiles"."role" = ANY (ARRAY['admin'::"text", 'super_admin'::"text"])))))));

CREATE POLICY "Profiles are viewable by everyone" ON "public"."profiles" FOR SELECT USING (true);

CREATE POLICY "Resolution votes are viewable by everyone" ON "public"."resolution_votes" FOR SELECT USING (true);

CREATE POLICY "Super admin can update any profile" ON "public"."profiles" FOR UPDATE USING ((("auth"."uid"() = "id") OR (EXISTS ( SELECT 1
   FROM "public"."profiles" "profiles_1"
  WHERE (("profiles_1"."id" = "auth"."uid"()) AND ("profiles_1"."role" = 'super_admin'::"text"))))));

CREATE POLICY "System can insert transactions" ON "public"."transactions" FOR INSERT WITH CHECK (true);

CREATE POLICY "System can manage user badges" ON "public"."user_badges" WITH CHECK (true);

CREATE POLICY "User badges are viewable by everyone" ON "public"."user_badges" FOR SELECT USING (true);

CREATE POLICY "Users can delete own notifications" ON "public"."notifications" FOR DELETE TO "authenticated" USING (("auth"."uid"() = "user_id"));

CREATE POLICY "Users can mark own notifications read" ON "public"."notifications" FOR UPDATE TO "authenticated" USING (("auth"."uid"() = "user_id")) WITH CHECK ((("auth"."uid"() = "user_id") AND ("is_read" = true)));

CREATE POLICY "Users can update own profile" ON "public"."profiles" FOR UPDATE USING (("auth"."uid"() = "id"));

CREATE POLICY "Users can view own notifications" ON "public"."notifications" FOR SELECT USING (("auth"."uid"() = "user_id"));

CREATE POLICY "Users can view own transactions" ON "public"."transactions" FOR SELECT USING (("auth"."uid"() = "user_id"));

ALTER TABLE "public"."badge_definitions" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."bets" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."community_votes" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."dispute_submissions" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."disputes" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."market_options" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."markets" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."notifications" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."profiles" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."resolution_votes" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."transactions" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."user_badges" ENABLE ROW LEVEL SECURITY;

ALTER PUBLICATION "supabase_realtime" OWNER TO "postgres";

-- Auth hooks: CMU-domain enforcement and profile/initial grant on signup.
CREATE TRIGGER "enforce_cmu_email_domain" BEFORE INSERT OR UPDATE OF "email" ON "auth"."users" FOR EACH ROW EXECUTE FUNCTION "public"."enforce_cmu_email_domain"();
CREATE TRIGGER "on_auth_user_created" AFTER INSERT ON "auth"."users" FOR EACH ROW EXECUTE FUNCTION "public"."handle_new_user"();

-- Public avatar bucket; users write only inside their own folder.
INSERT INTO "storage"."buckets" ("id", "name", "public", "file_size_limit", "allowed_mime_types")
VALUES ('avatars', 'avatars', true, 5242880, ARRAY['image/jpeg', 'image/png', 'image/gif', 'image/webp']);

CREATE POLICY "Avatars are publicly accessible" ON "storage"."objects" FOR SELECT USING (("bucket_id" = 'avatars'::"text"));
CREATE POLICY "Users can upload own avatar" ON "storage"."objects" FOR INSERT WITH CHECK ((("bucket_id" = 'avatars'::"text") AND ("auth"."uid"() IS NOT NULL) AND (("storage"."foldername"("name"))[1] = ("auth"."uid"())::"text")));
CREATE POLICY "Users can update own avatar" ON "storage"."objects" FOR UPDATE USING ((("bucket_id" = 'avatars'::"text") AND ("auth"."uid"() IS NOT NULL) AND (("storage"."foldername"("name"))[1] = ("auth"."uid"())::"text")));
CREATE POLICY "Users can delete own avatar" ON "storage"."objects" FOR DELETE USING ((("bucket_id" = 'avatars'::"text") AND ("auth"."uid"() IS NOT NULL) AND (("storage"."foldername"("name"))[1] = ("auth"."uid"())::"text")));

-- Badge catalog: five tiers per track.
INSERT INTO "public"."badge_definitions" ("track", "tier", "name", "description", "threshold", "color") VALUES
    ('steel_baron', 1, 'Mill Apprentice', 'Reach 5,000 coin balance', 5000, '#4ade80'),
    ('steel_baron', 2, 'Steelworker', 'Reach 7,500 coin balance', 7500, '#a3e635'),
    ('steel_baron', 3, 'Mill Foreman', 'Reach 10,000 coin balance', 10000, '#eab308'),
    ('steel_baron', 4, 'Mill Owner', 'Reach 20,000 coin balance', 20000, '#f59e0b'),
    ('steel_baron', 5, 'Steel Baron', 'Reach 50,000 coin balance', 50000, '#d97706'),
    ('oracle', 1, 'Lucky Guess', 'Win 3 correct predictions', 3, '#93c5fd'),
    ('oracle', 2, 'Sharp Eye', 'Win 5 correct predictions', 5, '#3b82f6'),
    ('oracle', 3, 'Fortune Teller', 'Win 10 correct predictions', 10, '#a855f7'),
    ('oracle', 4, 'Clairvoyant', 'Win 20 correct predictions', 20, '#7c3aed'),
    ('oracle', 5, 'Oracle', 'Win 50 correct predictions', 50, '#4f46e5'),
    ('architect', 1, 'Market Maker', 'Create 1 approved market', 1, '#5eead4'),
    ('architect', 2, 'Question Crafter', 'Create 2 approved markets', 2, '#14b8a6'),
    ('architect', 3, 'Trend Setter', 'Create 5 approved markets', 5, '#06b6d4'),
    ('architect', 4, 'Market Maven', 'Create 10 approved markets', 10, '#0d9488'),
    ('architect', 5, 'Architect', 'Create 25 approved markets', 25, '#0f766e'),
    ('degen', 1, 'Casual Better', 'Place 5 bets', 5, '#fdba74'),
    ('degen', 2, 'Regular', 'Place 10 bets', 10, '#fb923c'),
    ('degen', 3, 'Enthusiast', 'Place 20 bets', 20, '#f97316'),
    ('degen', 4, 'Addicted', 'Place 50 bets', 50, '#ea580c'),
    ('degen', 5, 'Degen', 'Place 100 bets', 100, '#dc2626'),
    ('whale', 1, 'Small Fish', 'Place a single bet of 1,000+', 1000, '#f9a8d4'),
    ('whale', 2, 'Dolphin', 'Place a single bet of 2,000+', 2000, '#f472b6'),
    ('whale', 3, 'Shark', 'Place a single bet of 5,000+', 5000, '#ec4899'),
    ('whale', 4, 'Orca', 'Place a single bet of 10,000+', 10000, '#db2777'),
    ('whale', 5, 'Whale', 'Place a single bet of 25,000+', 25000, '#be185d');

-- Exact API-role privileges. Supabase default privileges grant every new
-- object to anon, authenticated and service_role; these statements replace
-- them with the intended access.
REVOKE ALL ON TABLE private.signup_email_exceptions FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public.badge_definitions FROM PUBLIC, anon, authenticated, service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public.badge_definitions TO anon;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public.badge_definitions TO authenticated;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public.badge_definitions TO service_role;
REVOKE ALL ON TABLE public.bets FROM PUBLIC, anon, authenticated, service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public.bets TO anon;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public.bets TO authenticated;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public.bets TO service_role;
REVOKE ALL ON TABLE public.community_votes FROM PUBLIC, anon, authenticated, service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public.community_votes TO anon;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public.community_votes TO authenticated;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public.community_votes TO service_role;
REVOKE ALL ON TABLE public.dispute_submissions FROM PUBLIC, anon, authenticated, service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public.dispute_submissions TO service_role;
REVOKE ALL ON TABLE public.disputes FROM PUBLIC, anon, authenticated, service_role;
GRANT MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE ON TABLE public.disputes TO anon;
GRANT MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE ON TABLE public.disputes TO authenticated;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public.disputes TO service_role;
REVOKE ALL ON TABLE public.market_options FROM PUBLIC, anon, authenticated, service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public.market_options TO anon;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public.market_options TO authenticated;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public.market_options TO service_role;
REVOKE ALL ON TABLE public.markets FROM PUBLIC, anon, authenticated, service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public.markets TO anon;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public.markets TO authenticated;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public.markets TO service_role;
REVOKE ALL ON TABLE public.notifications FROM PUBLIC, anon, authenticated, service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public.notifications TO anon;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE ON TABLE public.notifications TO authenticated;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public.notifications TO service_role;
REVOKE ALL ON TABLE public.profiles FROM PUBLIC, anon, authenticated, service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public.profiles TO anon;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public.profiles TO authenticated;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public.profiles TO service_role;
REVOKE ALL ON TABLE public.resolution_votes FROM PUBLIC, anon, authenticated, service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public.resolution_votes TO anon;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public.resolution_votes TO authenticated;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public.resolution_votes TO service_role;
REVOKE ALL ON TABLE public.transactions FROM PUBLIC, anon, authenticated, service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public.transactions TO anon;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public.transactions TO authenticated;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public.transactions TO service_role;
REVOKE ALL ON TABLE public.user_badges FROM PUBLIC, anon, authenticated, service_role;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public.user_badges TO anon;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public.user_badges TO authenticated;
GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public.user_badges TO service_role;
REVOKE ALL ON FUNCTION private.create_market_notification(p_user_id uuid, p_type text, p_title text, p_body text, p_market_id uuid, p_metadata jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.guard_market_type() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.guard_market_type() TO PUBLIC;
REVOKE ALL ON FUNCTION private.distribute_voter_rewards(p_market_id uuid, p_winning_outcome text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.notify_badge_earned(p_user_id uuid, p_track text, p_tier integer, p_name text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.notify_market_resolved(p_market_id uuid, p_market_title text, p_creator_id uuid, p_outcome text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.notify_market_settlement(p_user_id uuid, p_market_id uuid, p_market_title text, p_outcome text, p_amount numeric, p_is_refund boolean) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.settle_binary_market(p_market_id uuid, p_outcome text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.admin_backroll_market(p_market_id uuid, p_admin_id uuid, p_cutoff_date timestamp with time zone, p_close_market boolean) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_backroll_market(p_market_id uuid, p_admin_id uuid, p_cutoff_date timestamp with time zone, p_close_market boolean) TO anon;
GRANT EXECUTE ON FUNCTION public.admin_backroll_market(p_market_id uuid, p_admin_id uuid, p_cutoff_date timestamp with time zone, p_close_market boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_backroll_market(p_market_id uuid, p_admin_id uuid, p_cutoff_date timestamp with time zone, p_close_market boolean) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_backroll_market(p_market_id uuid, p_admin_id uuid, p_cutoff_date timestamp with time zone, p_close_market boolean) TO service_role;
REVOKE ALL ON FUNCTION public.admin_dispute_submissions(p_market_ids uuid[]) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_dispute_submissions(p_market_ids uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_dispute_submissions(p_market_ids uuid[]) TO service_role;
REVOKE ALL ON FUNCTION public.admin_resolve_market(p_market_id uuid, p_outcome text, p_admin_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_resolve_market(p_market_id uuid, p_outcome text, p_admin_id uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_resolve_market(p_market_id uuid, p_outcome text, p_admin_id uuid) TO service_role;
REVOKE ALL ON FUNCTION public.approve_market(p_market_id uuid, p_admin_id uuid, p_notes text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.approve_market(p_market_id uuid, p_admin_id uuid, p_notes text) TO anon;
GRANT EXECUTE ON FUNCTION public.approve_market(p_market_id uuid, p_admin_id uuid, p_notes text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.approve_market(p_market_id uuid, p_admin_id uuid, p_notes text) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public.approve_market(p_market_id uuid, p_admin_id uuid, p_notes text) TO service_role;
REVOKE ALL ON FUNCTION public.cast_community_vote(p_market_id uuid, p_voter_id uuid, p_vote text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cast_community_vote(p_market_id uuid, p_voter_id uuid, p_vote text) TO anon;
GRANT EXECUTE ON FUNCTION public.cast_community_vote(p_market_id uuid, p_voter_id uuid, p_vote text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cast_community_vote(p_market_id uuid, p_voter_id uuid, p_vote text) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public.cast_community_vote(p_market_id uuid, p_voter_id uuid, p_vote text) TO service_role;
REVOKE ALL ON FUNCTION public.cast_dispute_vote(p_dispute_id uuid, p_voter_id uuid, p_vote text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cast_dispute_vote(p_dispute_id uuid, p_voter_id uuid, p_vote text) TO anon;
GRANT EXECUTE ON FUNCTION public.cast_dispute_vote(p_dispute_id uuid, p_voter_id uuid, p_vote text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cast_dispute_vote(p_dispute_id uuid, p_voter_id uuid, p_vote text) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public.cast_dispute_vote(p_dispute_id uuid, p_voter_id uuid, p_vote text) TO service_role;
REVOKE ALL ON FUNCTION public.check_and_award_badges(p_user_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.check_and_award_badges(p_user_id uuid) TO anon;
GRANT EXECUTE ON FUNCTION public.check_and_award_badges(p_user_id uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.check_and_award_badges(p_user_id uuid) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public.check_and_award_badges(p_user_id uuid) TO service_role;
REVOKE ALL ON FUNCTION public.check_claim_eligibility(p_user_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.check_claim_eligibility(p_user_id uuid) TO anon;
GRANT EXECUTE ON FUNCTION public.check_claim_eligibility(p_user_id uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.check_claim_eligibility(p_user_id uuid) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public.check_claim_eligibility(p_user_id uuid) TO service_role;
REVOKE ALL ON FUNCTION public.claim_daily_tartan_coins(p_user_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.claim_daily_tartan_coins(p_user_id uuid) TO anon;
GRANT EXECUTE ON FUNCTION public.claim_daily_tartan_coins(p_user_id uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.claim_daily_tartan_coins(p_user_id uuid) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_daily_tartan_coins(p_user_id uuid) TO service_role;
REVOKE ALL ON FUNCTION public.close_expired_market(p_market_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.close_expired_market(p_market_id uuid) TO anon;
GRANT EXECUTE ON FUNCTION public.close_expired_market(p_market_id uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.close_expired_market(p_market_id uuid) TO service_role;
REVOKE ALL ON FUNCTION public.create_market_notification(p_user_id uuid, p_type text, p_title text, p_body text, p_market_id uuid, p_metadata jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.create_market_notification(p_user_id uuid, p_type text, p_title text, p_body text, p_market_id uuid, p_metadata jsonb) TO anon;
GRANT EXECUTE ON FUNCTION public.create_market_notification(p_user_id uuid, p_type text, p_title text, p_body text, p_market_id uuid, p_metadata jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_market_notification(p_user_id uuid, p_type text, p_title text, p_body text, p_market_id uuid, p_metadata jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.deny_market(p_market_id uuid, p_admin_id uuid, p_notes text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.deny_market(p_market_id uuid, p_admin_id uuid, p_notes text) TO anon;
GRANT EXECUTE ON FUNCTION public.deny_market(p_market_id uuid, p_admin_id uuid, p_notes text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.deny_market(p_market_id uuid, p_admin_id uuid, p_notes text) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public.deny_market(p_market_id uuid, p_admin_id uuid, p_notes text) TO service_role;
REVOKE ALL ON FUNCTION public.enforce_cmu_email_domain() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.enforce_cmu_email_domain() TO anon;
GRANT EXECUTE ON FUNCTION public.enforce_cmu_email_domain() TO authenticated;
GRANT EXECUTE ON FUNCTION public.enforce_cmu_email_domain() TO PUBLIC;
GRANT EXECUTE ON FUNCTION public.enforce_cmu_email_domain() TO service_role;
REVOKE ALL ON FUNCTION public.escalate_to_admin_review(p_market_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.escalate_to_admin_review(p_market_id uuid) TO anon;
GRANT EXECUTE ON FUNCTION public.escalate_to_admin_review(p_market_id uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.escalate_to_admin_review(p_market_id uuid) TO service_role;
REVOKE ALL ON FUNCTION public.expire_market_proposal(p_market_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.expire_market_proposal(p_market_id uuid) TO anon;
GRANT EXECUTE ON FUNCTION public.expire_market_proposal(p_market_id uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.expire_market_proposal(p_market_id uuid) TO service_role;
REVOKE ALL ON FUNCTION public.file_dispute(p_market_id uuid, p_submitter_id uuid, p_explanation text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.file_dispute(p_market_id uuid, p_submitter_id uuid, p_explanation text) TO anon;
GRANT EXECUTE ON FUNCTION public.file_dispute(p_market_id uuid, p_submitter_id uuid, p_explanation text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.file_dispute(p_market_id uuid, p_submitter_id uuid, p_explanation text) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public.file_dispute(p_market_id uuid, p_submitter_id uuid, p_explanation text) TO service_role;
REVOKE ALL ON FUNCTION public.finalize_resolution(p_market_id uuid, p_outcome text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.finalize_resolution(p_market_id uuid, p_outcome text) TO anon;
GRANT EXECUTE ON FUNCTION public.finalize_resolution(p_market_id uuid, p_outcome text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_resolution(p_market_id uuid, p_outcome text) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public.finalize_resolution(p_market_id uuid, p_outcome text) TO service_role;
REVOKE ALL ON FUNCTION public.get_gains_leaderboard(p_since timestamp with time zone, p_limit integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_gains_leaderboard(p_since timestamp with time zone, p_limit integer) TO anon;
GRANT EXECUTE ON FUNCTION public.get_gains_leaderboard(p_since timestamp with time zone, p_limit integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_gains_leaderboard(p_since timestamp with time zone, p_limit integer) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_gains_leaderboard(p_since timestamp with time zone, p_limit integer) TO service_role;
REVOKE ALL ON FUNCTION public.get_networth_leaderboard(p_limit integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_networth_leaderboard(p_limit integer) TO anon;
GRANT EXECUTE ON FUNCTION public.get_networth_leaderboard(p_limit integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_networth_leaderboard(p_limit integer) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_networth_leaderboard(p_limit integer) TO service_role;
REVOKE ALL ON FUNCTION public.get_unread_notification_count(p_user_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_unread_notification_count(p_user_id uuid) TO anon;
GRANT EXECUTE ON FUNCTION public.get_unread_notification_count(p_user_id uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_unread_notification_count(p_user_id uuid) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_unread_notification_count(p_user_id uuid) TO service_role;
REVOKE ALL ON FUNCTION public.get_user_badge_stats(p_user_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_user_badge_stats(p_user_id uuid) TO anon;
GRANT EXECUTE ON FUNCTION public.get_user_badge_stats(p_user_id uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_user_badge_stats(p_user_id uuid) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_user_badge_stats(p_user_id uuid) TO service_role;
REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.handle_new_user() TO anon;
GRANT EXECUTE ON FUNCTION public.handle_new_user() TO authenticated;
GRANT EXECUTE ON FUNCTION public.handle_new_user() TO PUBLIC;
GRANT EXECUTE ON FUNCTION public.handle_new_user() TO service_role;
REVOKE ALL ON FUNCTION public.list_dispute_submissions(p_market_id uuid, p_limit integer, p_offset integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.list_dispute_submissions(p_market_id uuid, p_limit integer, p_offset integer) TO anon;
GRANT EXECUTE ON FUNCTION public.list_dispute_submissions(p_market_id uuid, p_limit integer, p_offset integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_dispute_submissions(p_market_id uuid, p_limit integer, p_offset integer) TO service_role;
REVOKE ALL ON FUNCTION public.notify_admins_market_submitted(p_market_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.notify_admins_market_submitted(p_market_id uuid) TO anon;
GRANT EXECUTE ON FUNCTION public.notify_admins_market_submitted(p_market_id uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.notify_admins_market_submitted(p_market_id uuid) TO service_role;
REVOKE ALL ON FUNCTION public.place_bet(p_user_id uuid, p_market_id uuid, p_side text, p_amount numeric) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.place_bet(p_user_id uuid, p_market_id uuid, p_side text, p_amount numeric) TO anon;
GRANT EXECUTE ON FUNCTION public.place_bet(p_user_id uuid, p_market_id uuid, p_side text, p_amount numeric) TO authenticated;
GRANT EXECUTE ON FUNCTION public.place_bet(p_user_id uuid, p_market_id uuid, p_side text, p_amount numeric) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public.place_bet(p_user_id uuid, p_market_id uuid, p_side text, p_amount numeric) TO service_role;
REVOKE ALL ON FUNCTION public.place_multichoice_bet(p_user_id uuid, p_market_id uuid, p_option_id uuid, p_amount numeric) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.prevent_resolved_market_update() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.prevent_resolved_market_update() TO anon;
GRANT EXECUTE ON FUNCTION public.prevent_resolved_market_update() TO authenticated;
GRANT EXECUTE ON FUNCTION public.prevent_resolved_market_update() TO PUBLIC;
GRANT EXECUTE ON FUNCTION public.prevent_resolved_market_update() TO service_role;
REVOKE ALL ON FUNCTION public.propose_resolution(p_market_id uuid, p_outcome text, p_proposer_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.propose_resolution(p_market_id uuid, p_outcome text, p_proposer_id uuid) TO anon;
GRANT EXECUTE ON FUNCTION public.propose_resolution(p_market_id uuid, p_outcome text, p_proposer_id uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.propose_resolution(p_market_id uuid, p_outcome text, p_proposer_id uuid) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public.propose_resolution(p_market_id uuid, p_outcome text, p_proposer_id uuid) TO service_role;
REVOKE ALL ON FUNCTION public.resolve_multichoice_market(p_market_id uuid, p_winning_option_ids uuid[]) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.resolve_multichoice_market(p_market_id uuid, p_winning_option_ids uuid[]) TO anon;
GRANT EXECUTE ON FUNCTION public.resolve_multichoice_market(p_market_id uuid, p_winning_option_ids uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_multichoice_market(p_market_id uuid, p_winning_option_ids uuid[]) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public.resolve_multichoice_market(p_market_id uuid, p_winning_option_ids uuid[]) TO service_role;
REVOKE ALL ON FUNCTION public.set_resolution_window() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.set_resolution_window() TO anon;
GRANT EXECUTE ON FUNCTION public.set_resolution_window() TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_resolution_window() TO PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_resolution_window() TO service_role;
GRANT UPDATE (is_read) ON TABLE public.notifications TO authenticated;

RESET ALL;

-- A market can be backrolled once. The first successful backroll records its
-- result on the market row, and admin_backroll_market refuses any later call
-- under the same row lock, so concurrent or repeated submissions cannot cancel
-- more bets or move close_at again. A failed call rolls back with its
-- transaction and records nothing, leaving the backroll available for retry.

ALTER TABLE public.markets
    ADD COLUMN backrolled_at timestamp with time zone,
    ADD COLUMN backrolled_by uuid REFERENCES public.profiles(id),
    ADD COLUMN backroll_cutoff_at timestamp with time zone,
    ADD COLUMN backroll_bets_cancelled integer,
    ADD COLUMN backroll_total_refunded numeric,
    ADD CONSTRAINT markets_backroll_record_check CHECK (
        (backrolled_at IS NULL AND backrolled_by IS NULL AND backroll_cutoff_at IS NULL
            AND backroll_bets_cancelled IS NULL AND backroll_total_refunded IS NULL)
        OR (backrolled_at IS NOT NULL AND backrolled_by IS NOT NULL AND backroll_cutoff_at IS NOT NULL
            AND backroll_bets_cancelled IS NOT NULL AND backroll_bets_cancelled >= 0
            AND backroll_total_refunded IS NOT NULL AND backroll_total_refunded >= 0)
    );

CREATE OR REPLACE FUNCTION public.admin_backroll_market(
    p_market_id uuid,
    p_admin_id uuid,
    p_cutoff_date timestamp with time zone,
    p_close_market boolean DEFAULT true
) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
    v_is_admin BOOLEAN;
    v_status TEXT;
    v_backrolled_at TIMESTAMPTZ;
    v_bet RECORD;
    v_total_refunded NUMERIC := 0;
    v_bets_cancelled INTEGER := 0;
    v_yes_refund NUMERIC := 0;
    v_no_refund NUMERIC := 0;
    v_now TIMESTAMPTZ := now();
BEGIN
    IF p_cutoff_date IS NULL THEN RAISE EXCEPTION 'Cutoff is required'; END IF;
    -- Verify admin
    SELECT (role IN ('admin', 'super_admin')) INTO v_is_admin
    FROM profiles WHERE id = p_admin_id;

    IF v_is_admin IS NOT TRUE THEN
        RAISE EXCEPTION 'Only admins can perform backroll';
    END IF;

    -- Lock market. A concurrent call waits here and then sees the record below.
    SELECT status, backrolled_at INTO v_status, v_backrolled_at
    FROM markets WHERE id = p_market_id FOR UPDATE;

    IF NOT FOUND THEN RAISE EXCEPTION 'Market not found'; END IF;

    IF v_status = 'resolved' THEN
        RAISE EXCEPTION 'Cannot backroll a resolved market. Resolve must happen after backroll.';
    END IF;

    IF v_backrolled_at IS NOT NULL THEN
        RAISE EXCEPTION 'Market has already been backrolled';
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

    -- Adjust pool totals and record the completed backroll
    UPDATE markets SET
        yes_pool_total = yes_pool_total - v_yes_refund,
        no_pool_total = no_pool_total - v_no_refund,
        backrolled_at = v_now,
        backrolled_by = p_admin_id,
        backroll_cutoff_at = p_cutoff_date,
        backroll_bets_cancelled = v_bets_cancelled,
        backroll_total_refunded = v_total_refunded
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
        'backrolled_at', v_now,
        'status', CASE WHEN p_close_market THEN 'closed' ELSE v_status END
    );
END;
$$;

ALTER FUNCTION public.admin_backroll_market(uuid, uuid, timestamp with time zone, boolean) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.admin_backroll_market(uuid, uuid, timestamp with time zone, boolean)
    FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_backroll_market(uuid, uuid, timestamp with time zone, boolean)
    TO service_role;

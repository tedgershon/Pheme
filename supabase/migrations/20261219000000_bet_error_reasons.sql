-- Stable machine-readable reasons for every place_bet refusal (#223).
--
-- Each RAISE keeps its SQLSTATE (P0001) and its message, so an API build that
-- still reads message text keeps working while this migration is deployed first.
-- DETAIL now carries `pheme.reason=<domain>.<reason>`: the field the API reads.
-- Message wording is diagnostic and may change without changing a response; a
-- reason, once released, is never renamed or reused for a different refusal.
-- Contract and rollout: docs/OBSERVABILITY.md#database-error-reasons.
-- Balance changes, locking and the order of the checks are unchanged.

CREATE OR REPLACE FUNCTION public.place_bet(p_user_id uuid, p_market_id uuid, p_side text, p_amount numeric)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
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
        RAISE EXCEPTION 'Invalid side: must be YES or NO'
            USING DETAIL = 'pheme.reason=bet.invalid_side';
    END IF;
    IF p_amount <= 0 THEN
        RAISE EXCEPTION 'Bet amount must be positive'
            USING DETAIL = 'pheme.reason=bet.invalid_amount';
    END IF;

    SELECT status, market_type, close_at, creator_id
    INTO v_market_status, v_market_type, v_close_at, v_creator_id
    FROM markets WHERE id = p_market_id FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Market not found'
            USING DETAIL = 'pheme.reason=bet.market_not_found';
    END IF;
    IF v_market_type <> 'binary' THEN
        RAISE EXCEPTION 'Only binary YES/NO markets are supported.'
            USING DETAIL = 'pheme.reason=bet.market_not_binary';
    END IF;

    -- Creator cannot bet on their own market
    IF p_user_id = v_creator_id THEN
        RAISE EXCEPTION 'Market creators cannot place bets on their own markets'
            USING DETAIL = 'pheme.reason=bet.creator_restricted';
    END IF;

    -- Check both status AND close_at timestamp
    IF v_market_status != 'open' THEN
        RAISE EXCEPTION 'Market is not open for betting'
            USING DETAIL = 'pheme.reason=bet.market_not_open';
    END IF;

    SELECT tartan_coin_balance INTO v_balance
    FROM profiles WHERE id = p_user_id FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'User not found'
            USING DETAIL = 'pheme.reason=bet.user_not_found';
    END IF;
    IF v_close_at <= clock_timestamp() THEN
        RAISE EXCEPTION 'Market has closed'
            USING DETAIL = 'pheme.reason=bet.market_closed';
    END IF;
    IF v_balance < p_amount THEN
        RAISE EXCEPTION 'Insufficient balance'
            USING DETAIL = 'pheme.reason=bet.insufficient_balance';
    END IF;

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

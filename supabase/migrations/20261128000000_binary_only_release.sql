-- Existing multichoice positions can still be read and refunded through governance.
ALTER POLICY "Authenticated users can create markets" ON public.markets
    WITH CHECK (auth.uid() = creator_id AND market_type = 'binary' AND multichoice_type IS NULL);

DROP POLICY "Authenticated users can create options with markets" ON public.market_options;
DROP POLICY "Authenticated users can place bets" ON public.bets;

CREATE FUNCTION private.guard_market_type() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
    RAISE EXCEPTION 'Market type is fixed after creation.';
END;
$$;

CREATE TRIGGER guard_market_type BEFORE UPDATE OF market_type ON public.markets
    FOR EACH ROW WHEN (OLD.market_type IS DISTINCT FROM NEW.market_type)
    EXECUTE FUNCTION private.guard_market_type();

-- Remove the option placement RPC from API roles. The privileged test harness
-- still uses it to construct historical positions for refund regression tests.
REVOKE EXECUTE ON FUNCTION public.place_multichoice_bet(uuid, uuid, uuid, numeric)
    FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.place_bet(
    p_user_id   UUID,
    p_market_id UUID,
    p_side      TEXT,
    p_amount    NUMERIC
) RETURNS JSONB AS $$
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
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

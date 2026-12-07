-- Admin dashboard aggregates (#164): platform activity for a leaderboard
-- period, and the market queues that need an admin or a creator now.
--
-- Both functions count the whole table in SQL, so PostgREST row limits and
-- pagination cannot truncate a total. Only admins, super admins and the API's
-- service credential may call them.

CREATE FUNCTION private.require_dashboard_reader()
RETURNS void
    LANGUAGE plpgsql STABLE
    SET search_path TO public, pg_temp
    AS $$
DECLARE
    v_claims jsonb := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
BEGIN
    IF coalesce(v_claims ->> 'role', '') <> 'service_role' AND NOT EXISTS (
        SELECT 1 FROM profiles WHERE id = auth.uid() AND role IN ('admin', 'super_admin')
    ) THEN
        RAISE EXCEPTION 'Only admins can view dashboard statistics';
    END IF;
END;
$$;

-- Users, markets, bets and Tartan Coins traded. The period ('weekly',
-- 'monthly' or 'all_time') uses the leaderboard's Eastern calendar boundaries
-- and applies to closed markets, bets, bettors and coins; user, market and
-- open totals are current.
CREATE FUNCTION public.admin_dashboard_activity(p_period text)
RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO public, pg_temp
    AS $$
DECLARE
    v_now timestamptz := now();
    v_from timestamptz;
    v_users jsonb;
    v_markets jsonb;
    v_placements bigint;
    v_bettors bigint;
    v_traded numeric;
    v_active bigint;
BEGIN
    PERFORM private.require_dashboard_reader();
    IF p_period IS NULL OR p_period NOT IN ('weekly', 'monthly', 'all_time') THEN
        RAISE EXCEPTION 'Invalid dashboard period';
    END IF;
    v_from := private.ranking_period_start(p_period, v_now);

    SELECT jsonb_build_object(
        'total', count(*),
        'users', count(*) FILTER (WHERE role NOT IN ('admin', 'super_admin')),
        'admins', count(*) FILTER (WHERE role IN ('admin', 'super_admin'))
    ) INTO v_users FROM profiles;

    -- A market stops taking bets at close_at (backroll moves it to the
    -- cutoff), whether or not a read has applied the close yet. Proposals that
    -- were never approved never opened.
    SELECT jsonb_build_object(
        'total', count(*),
        'open_now', count(*) FILTER (WHERE status = 'open' AND close_at > v_now),
        'closed_in_period', count(*) FILTER (
            WHERE status NOT IN ('pending_review', 'denied')
              AND close_at <= v_now
              AND (v_from IS NULL OR close_at >= v_from))
    ) INTO v_markets FROM markets;

    -- Each placement writes one bet_placement entry, which a later refund or
    -- backroll never removes.
    SELECT count(*), count(DISTINCT user_id), coalesce(sum(abs(amount)), 0)
    INTO v_placements, v_bettors, v_traded
    FROM transactions
    WHERE transaction_type = 'bet_placement'
      AND (v_from IS NULL OR created_at >= v_from);

    -- Stakes still outstanding, including those awaiting admin resolution. The
    -- rest of the period's bets settled, were refunded on an AMBIGUOUS
    -- resolution, or were cancelled and refunded by a backroll.
    SELECT count(*) INTO v_active
    FROM bets AS b
    JOIN markets AS m ON m.id = b.market_id
    WHERE m.status IN ('open', 'closed', 'pending_resolution', 'disputed', 'admin_review')
      AND (v_from IS NULL OR b.created_at >= v_from);

    RETURN jsonb_build_object(
        'period', p_period,
        'period_start', v_from,
        'generated_at', v_now,
        'users', v_users,
        'markets', v_markets,
        'bets', jsonb_build_object(
            'total', v_active + greatest(v_placements - v_active, 0),
            'active', v_active,
            'past', greatest(v_placements - v_active, 0),
            'bettors', v_bettors
        ),
        'tartan_coins_traded', v_traded
    );
END;
$$;

-- Current queue sizes with the timestamp each timer starts from, and the next
-- deadline at which a market can move between queues. Callers apply expired
-- transitions first; a lapsed proposal or vote is left out here even if not.
CREATE FUNCTION public.admin_market_queues()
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
        'next_change_at', (
            SELECT min(t) FROM (
                SELECT close_at AS t FROM markets
                WHERE status IN ('pending_review', 'open') AND close_at > v_now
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

ALTER FUNCTION private.require_dashboard_reader() OWNER TO postgres;
ALTER FUNCTION public.admin_dashboard_activity(text) OWNER TO postgres;
ALTER FUNCTION public.admin_market_queues() OWNER TO postgres;

REVOKE ALL ON FUNCTION private.require_dashboard_reader()
    FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.admin_dashboard_activity(text)
    FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.admin_market_queues()
    FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_dashboard_activity(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_market_queues() TO authenticated, service_role;

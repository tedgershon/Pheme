-- Rankings by points: Tartan Coin net profit from bets on resolved markets.
--
-- A user's net on a market is the sum of their bet_placement, payout and refund
-- ledger entries on it, so refunds and backrolled bets cancel their stakes.
-- Voting rewards, daily claims and the starting grant are not points. The
-- net-worth and weekly leaderboards are unaffected.

-- One row per user and resolved market on which they hold a bet. Shared by the
-- ranking functions and usable for owner-scoped analytics.
CREATE VIEW private.market_net_results AS
SELECT t.user_id, t.market_id, m.resolved_at, m.categories, sum(t.amount) AS net
FROM public.transactions AS t
JOIN public.markets AS m ON m.id = t.market_id
WHERE m.status = 'resolved'
  AND t.transaction_type IN ('bet_placement', 'payout', 'refund')
  -- Backroll removes the bet rows it cancels; a user left with none did not take part.
  AND EXISTS (
      SELECT 1 FROM public.bets AS b
      WHERE b.market_id = t.market_id AND b.user_id = t.user_id
  )
GROUP BY t.user_id, t.market_id, m.id;

-- Start of the calendar day, week (from Monday) or month containing p_at in
-- Eastern time; NULL for all time.
CREATE FUNCTION private.ranking_period_start(p_period text, p_at timestamptz)
RETURNS timestamptz
    LANGUAGE sql STABLE
    SET search_path TO pg_catalog
    AS $$
    SELECT CASE p_period
        WHEN 'daily' THEN date_trunc('day', p_at AT TIME ZONE 'America/New_York')
        WHEN 'weekly' THEN date_trunc('week', p_at AT TIME ZONE 'America/New_York')
        WHEN 'monthly' THEN date_trunc('month', p_at AT TIME ZONE 'America/New_York')
    END AT TIME ZONE 'America/New_York'
$$;

-- Points and rank over markets resolved in [p_from, p_before); a NULL bound is
-- open. A category counts each matching market's full points; NULL counts every
-- market once. "All" means no specific topic, so it is never a ranking of its own.
CREATE FUNCTION private.points_standings(
    p_from timestamptz, p_before timestamptz, p_category text
)
RETURNS TABLE (user_id uuid, points numeric, rank bigint)
    LANGUAGE sql STABLE
    SET search_path TO public, pg_temp
    AS $$
    SELECT r.user_id,
           round(sum(r.net), 2),
           rank() OVER (ORDER BY round(sum(r.net), 2) DESC)
    FROM private.market_net_results AS r
    WHERE (p_from IS NULL OR r.resolved_at >= p_from)
      AND (p_before IS NULL OR r.resolved_at < p_before)
      AND (p_category IS NULL
           OR (p_category <> 'All' AND p_category = ANY (r.categories)))
    GROUP BY r.user_id
$$;

CREATE FUNCTION public.get_points_leaderboard(
    p_period text, p_category text DEFAULT NULL, p_limit integer DEFAULT 25
)
RETURNS TABLE (
    rank bigint,
    id uuid,
    andrew_id text,
    display_name text,
    points numeric,
    equipped_badges jsonb,
    avatar_url text
)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO public, pg_temp
    AS $$
BEGIN
    IF p_period IS NULL OR p_period NOT IN ('daily', 'weekly', 'monthly', 'all_time') THEN
        RAISE EXCEPTION 'Invalid ranking period';
    END IF;

    RETURN QUERY
    SELECT s.rank, p.id, p.andrew_id, p.display_name, s.points, p.equipped_badges, p.avatar_url
    FROM private.points_standings(
        private.ranking_period_start(p_period, now()), NULL, p_category
    ) AS s
    JOIN profiles AS p ON p.id = s.user_id
    ORDER BY s.rank, p.andrew_id, p.id
    LIMIT least(greatest(coalesce(p_limit, 25), 1), 100);
END;
$$;

ALTER VIEW private.market_net_results OWNER TO postgres;
ALTER FUNCTION private.ranking_period_start(text, timestamptz) OWNER TO postgres;
ALTER FUNCTION private.points_standings(timestamptz, timestamptz, text) OWNER TO postgres;
ALTER FUNCTION public.get_points_leaderboard(text, text, integer) OWNER TO postgres;

REVOKE ALL ON private.market_net_results FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.ranking_period_start(text, timestamptz)
    FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.points_standings(timestamptz, timestamptz, text)
    FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.get_points_leaderboard(text, text, integer)
    FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_points_leaderboard(text, text, integer)
    TO anon, authenticated, service_role;

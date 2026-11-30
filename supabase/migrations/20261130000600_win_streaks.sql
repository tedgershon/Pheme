-- Win streaks: consecutive resolved markets on which a user came out ahead.
-- Calculated from the same per-market net as the points rankings
-- (private.market_net_results), so nothing is stored and history counts.
--
-- A positive net is a win and a negative net a loss. A zero net, as after a
-- refund, neither extends nor ends a streak. Markets count in the order they
-- resolved; the market ID breaks ties between equal resolution times.

-- Current and longest streaks for every user with a win or loss, or for one user.
CREATE FUNCTION private.win_streaks(p_user_id uuid DEFAULT NULL)
RETURNS TABLE (user_id uuid, current_streak integer, longest_streak integer)
    LANGUAGE sql STABLE
    SET search_path TO public, pg_temp
    AS $$
    WITH decided AS (
        -- Number each result by the losses so far: wins sharing a number are
        -- consecutive.
        SELECT r.user_id,
               r.net > 0 AS won,
               count(*) FILTER (WHERE r.net < 0) OVER (
                   PARTITION BY r.user_id ORDER BY r.resolved_at, r.market_id
               ) AS losses_before,
               count(*) FILTER (WHERE r.net < 0) OVER (PARTITION BY r.user_id) AS losses
        FROM private.market_net_results AS r
        WHERE r.net <> 0 AND (p_user_id IS NULL OR r.user_id = p_user_id)
    ), runs AS (
        SELECT d.user_id,
               d.losses_before = d.losses AS is_latest,
               count(*) FILTER (WHERE d.won) AS wins
        FROM decided AS d
        GROUP BY d.user_id, d.losses_before, d.losses
    )
    SELECT runs.user_id,
           (max(runs.wins) FILTER (WHERE runs.is_latest))::integer,
           max(runs.wins)::integer
    FROM runs
    GROUP BY runs.user_id
$$;

-- One user's streaks, for the API to return to that user.
CREATE FUNCTION public.get_user_win_streak(p_user_id uuid)
RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO public, pg_temp
    AS $$
    SELECT jsonb_build_object(
        'current_streak', coalesce(max(s.current_streak), 0),
        'longest_streak', coalesce(max(s.longest_streak), 0))
    FROM private.win_streaks(p_user_id) AS s
    -- A NULL ID must not read as "every user".
    WHERE s.user_id = p_user_id
$$;

CREATE FUNCTION public.get_win_streak_leaderboard(p_limit integer DEFAULT 25)
RETURNS TABLE (
    rank bigint,
    id uuid,
    andrew_id text,
    display_name text,
    current_streak integer,
    longest_streak integer,
    equipped_badges jsonb,
    avatar_url text
)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO public, pg_temp
    AS $$
    SELECT rank() OVER (ORDER BY s.current_streak DESC),
           p.id, p.andrew_id, p.display_name, s.current_streak, s.longest_streak,
           p.equipped_badges, p.avatar_url
    FROM private.win_streaks() AS s
    JOIN profiles AS p ON p.id = s.user_id
    -- Only streaks that are still running.
    WHERE s.current_streak > 0
    ORDER BY s.current_streak DESC, p.andrew_id, p.id
    LIMIT least(greatest(coalesce(p_limit, 25), 1), 100)
$$;

ALTER FUNCTION private.win_streaks(uuid) OWNER TO postgres;
ALTER FUNCTION public.get_user_win_streak(uuid) OWNER TO postgres;
ALTER FUNCTION public.get_win_streak_leaderboard(integer) OWNER TO postgres;

REVOKE ALL ON FUNCTION private.win_streaks(uuid)
    FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.get_user_win_streak(uuid)
    FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.get_win_streak_leaderboard(integer)
    FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_user_win_streak(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_win_streak_leaderboard(integer)
    TO anon, authenticated, service_role;

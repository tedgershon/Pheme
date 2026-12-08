-- Private Andrew IDs (#160). Other members see a display name; an Andrew ID is
-- visible only to its owner and, through the API's service credential, to the
-- admin workflows that already need it.
--
-- 1. Guests and signed-in users can read every public profile column except
--    andrew_id. A query that names andrew_id, or uses `select *`, is refused.
-- 2. The public leaderboard functions no longer return andrew_id, and break
--    ties by display name and then the user's UUID instead.
-- 3. New members start with a neutral name instead of their Google name or
--    email prefix, and legacy names that equal the member's ID are replaced.

REVOKE SELECT ON TABLE public.profiles FROM anon, authenticated;
GRANT SELECT (id, display_name, tartan_coin_balance, created_at, role, avatar_url, equipped_badges)
    ON TABLE public.profiles TO anon, authenticated;

-- A member who has not chosen a display name is shown as 'Pheme member'.
CREATE OR REPLACE FUNCTION public.handle_new_user() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
    INSERT INTO public.profiles (id, andrew_id, display_name)
    VALUES (
        NEW.id,
        COALESCE(NEW.raw_user_meta_data->>'andrew_id', split_part(NEW.email, '@', 1)),
        'Pheme member'
    );
    INSERT INTO public.transactions (user_id, transaction_type, amount)
    VALUES (NEW.id, 'initial_grant', 1000);
    RETURN NEW;
END;
$$;

-- The previous trigger defaulted the name to the email prefix, which is usually
-- the Andrew ID. Names a member chose themselves are kept.
UPDATE public.profiles AS p
SET display_name = 'Pheme member'
WHERE lower(btrim(p.display_name)) = lower(btrim(p.andrew_id))
   OR EXISTS (
       SELECT 1 FROM auth.users AS u
       WHERE u.id = p.id
         AND lower(btrim(p.display_name)) = lower(split_part(u.email, '@', 1))
   );

-- Changing a function's result columns requires dropping it first.
DROP FUNCTION public.get_networth_leaderboard(integer);
DROP FUNCTION public.get_gains_leaderboard(timestamp with time zone, integer);
DROP FUNCTION public.get_points_leaderboard(text, text, integer);
DROP FUNCTION public.get_top_climbers(text, text, integer);
DROP FUNCTION public.get_win_streak_leaderboard(integer);

CREATE FUNCTION public.get_networth_leaderboard(p_limit integer)
RETURNS TABLE (
    id uuid,
    display_name text,
    tartan_coin_balance numeric,
    gain numeric,
    equipped_badges jsonb,
    avatar_url text
)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO public, pg_temp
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
        p.display_name,
        p.tartan_coin_balance,
        (p.tartan_coin_balance + COALESCE(s.stake, 0) - COALESCE(d.total, 0)) AS gain,
        p.equipped_badges,
        p.avatar_url
    FROM profiles p
    LEFT JOIN open_stakes s ON s.user_id = p.id
    LEFT JOIN deposits d ON d.user_id = p.id
    ORDER BY gain DESC, p.display_name, p.id
    LIMIT p_limit;
$$;

CREATE FUNCTION public.get_gains_leaderboard(p_since timestamp with time zone, p_limit integer)
RETURNS TABLE (
    id uuid,
    display_name text,
    tartan_coin_balance numeric,
    gains numeric
)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO public, pg_temp
    AS $$
    WITH agg AS (
        SELECT t.user_id AS uid, SUM(t.amount)::numeric AS total
        FROM transactions t
        WHERE t.transaction_type = 'payout'
          AND (p_since IS NULL OR t.created_at >= p_since)
        GROUP BY t.user_id
        HAVING SUM(t.amount) > 0
    )
    SELECT p.id, p.display_name, p.tartan_coin_balance, ROUND(a.total, 2) AS gains
    FROM agg a
    JOIN profiles p ON p.id = a.uid
    ORDER BY a.total DESC, p.display_name, p.id
    LIMIT p_limit;
$$;

CREATE FUNCTION public.get_points_leaderboard(
    p_period text, p_category text DEFAULT NULL, p_limit integer DEFAULT 25
)
RETURNS TABLE (
    rank bigint,
    id uuid,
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
    SELECT s.rank, p.id, p.display_name, s.points, p.equipped_badges, p.avatar_url
    FROM private.points_standings(
        private.ranking_period_start(p_period, now()), NULL, p_category
    ) AS s
    JOIN profiles AS p ON p.id = s.user_id
    ORDER BY s.rank, p.display_name, p.id
    LIMIT least(greatest(coalesce(p_limit, 25), 1), 100);
END;
$$;

CREATE FUNCTION public.get_top_climbers(
    p_period text, p_category text DEFAULT NULL, p_limit integer DEFAULT 25
)
RETURNS TABLE (
    id uuid,
    display_name text,
    starting_rank bigint,
    current_rank bigint,
    places_gained bigint,
    equipped_badges jsonb,
    avatar_url text
)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO public, pg_temp
    AS $$
BEGIN
    -- All time has no starting ranking to climb from.
    IF p_period IS NULL OR p_period NOT IN ('daily', 'weekly', 'monthly') THEN
        RAISE EXCEPTION 'Invalid ranking period';
    END IF;

    -- The inner join leaves out users with no rank when the period began.
    RETURN QUERY
    SELECT p.id, p.display_name,
           before.rank, latest.rank, before.rank - latest.rank,
           p.equipped_badges, p.avatar_url
    FROM private.points_standings(
        NULL, private.ranking_period_start(p_period, now()), p_category
    ) AS before
    JOIN private.points_standings(NULL, NULL, p_category) AS latest
      ON latest.user_id = before.user_id
    JOIN profiles AS p ON p.id = latest.user_id
    WHERE before.rank > latest.rank
    ORDER BY before.rank - latest.rank DESC, latest.rank, p.display_name, p.id
    LIMIT least(greatest(coalesce(p_limit, 25), 1), 100);
END;
$$;

CREATE FUNCTION public.get_win_streak_leaderboard(p_limit integer DEFAULT 25)
RETURNS TABLE (
    rank bigint,
    id uuid,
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
           p.id, p.display_name, s.current_streak, s.longest_streak,
           p.equipped_badges, p.avatar_url
    FROM private.win_streaks() AS s
    JOIN profiles AS p ON p.id = s.user_id
    -- Only streaks that are still running.
    WHERE s.current_streak > 0
    ORDER BY s.current_streak DESC, p.display_name, p.id
    LIMIT least(greatest(coalesce(p_limit, 25), 1), 100)
$$;

ALTER FUNCTION public.get_networth_leaderboard(integer) OWNER TO postgres;
ALTER FUNCTION public.get_gains_leaderboard(timestamp with time zone, integer) OWNER TO postgres;
ALTER FUNCTION public.get_points_leaderboard(text, text, integer) OWNER TO postgres;
ALTER FUNCTION public.get_top_climbers(text, text, integer) OWNER TO postgres;
ALTER FUNCTION public.get_win_streak_leaderboard(integer) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.get_networth_leaderboard(integer)
    FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.get_gains_leaderboard(timestamp with time zone, integer)
    FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.get_points_leaderboard(text, text, integer)
    FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.get_top_climbers(text, text, integer)
    FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.get_win_streak_leaderboard(integer)
    FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_networth_leaderboard(integer)
    TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_gains_leaderboard(timestamp with time zone, integer)
    TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_points_leaderboard(text, text, integer)
    TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_top_climbers(text, text, integer)
    TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_win_streak_leaderboard(integer)
    TO anon, authenticated, service_role;

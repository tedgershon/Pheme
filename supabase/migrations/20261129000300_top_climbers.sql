-- Top climbers: places gained on the cumulative points ranking since the current
-- day, week or month began. Both rankings are recalculated from the dated
-- ledger by private.points_standings, so nothing is stored or scheduled.

CREATE FUNCTION public.get_top_climbers(
    p_period text, p_category text DEFAULT NULL, p_limit integer DEFAULT 25
)
RETURNS TABLE (
    id uuid,
    andrew_id text,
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
    SELECT p.id, p.andrew_id, p.display_name,
           before.rank, latest.rank, before.rank - latest.rank,
           p.equipped_badges, p.avatar_url
    FROM private.points_standings(
        NULL, private.ranking_period_start(p_period, now()), p_category
    ) AS before
    JOIN private.points_standings(NULL, NULL, p_category) AS latest
      ON latest.user_id = before.user_id
    JOIN profiles AS p ON p.id = latest.user_id
    WHERE before.rank > latest.rank
    ORDER BY before.rank - latest.rank DESC, latest.rank, p.andrew_id, p.id
    LIMIT least(greatest(coalesce(p_limit, 25), 1), 100);
END;
$$;

ALTER FUNCTION public.get_top_climbers(text, text, integer) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.get_top_climbers(text, text, integer)
    FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_top_climbers(text, text, integer)
    TO anon, authenticated, service_role;

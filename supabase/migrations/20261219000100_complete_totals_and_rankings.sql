-- Complete participant sets, totals and rankings (#227).
--
-- PostgREST returns at most max_rows (1,000) rows per request, from tables and
-- set-returning functions alike. These functions aggregate every row in SQL and
-- return one value, or let the API sort before it limits. Additive: the earlier
-- backend keeps working against this schema.

-- Everyone whose badges a settlement can change: the creator and each bettor
-- once, however many bets they placed. Null or unknown markets have nobody.
CREATE FUNCTION public.market_participants(p_market_id uuid)
RETURNS uuid[]
    LANGUAGE sql STABLE
    SET search_path TO public, pg_temp
    AS $$
    SELECT coalesce(array_agg(user_id ORDER BY user_id), '{}')
    FROM (
        SELECT creator_id AS user_id FROM markets WHERE id = p_market_id
        UNION
        SELECT user_id FROM bets WHERE market_id = p_market_id
    ) AS participants
$$;

-- Vote counts and distinct bettors for each requested market, keyed by its ID.
-- Runs as the caller: votes and bets are publicly readable, and row-level
-- security still decides.
CREATE FUNCTION public.market_tallies(p_market_ids uuid[])
RETURNS jsonb
    LANGUAGE sql STABLE
    SET search_path TO public, pg_temp
    AS $$
    SELECT coalesce(jsonb_object_agg(requested.id, jsonb_build_object(
        'community_votes', (
            SELECT jsonb_build_object(
                'yes', count(*) FILTER (WHERE selected_outcome = 'YES'),
                'no', count(*) FILTER (WHERE selected_outcome = 'NO'))
            FROM community_votes WHERE market_id = requested.id),
        'dispute_votes', (
            SELECT jsonb_build_object(
                'yes', count(*) FILTER (WHERE selected_outcome = 'YES'),
                'no', count(*) FILTER (WHERE selected_outcome = 'NO'))
            FROM resolution_votes WHERE market_id = requested.id),
        'bettor_count', (
            SELECT count(DISTINCT user_id) FROM bets WHERE market_id = requested.id)
    )), '{}')
    FROM (SELECT DISTINCT unnest(p_market_ids) AS id) AS requested
$$;

-- Platform Statistics: all-time totals over every row. An active bet is one on
-- a market that has opened and is not yet resolved, as in
-- admin_dashboard_activity.
CREATE FUNCTION public.admin_platform_stats()
RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO public, pg_temp
    AS $$
BEGIN
    PERFORM private.require_dashboard_reader();
    RETURN jsonb_build_object(
        'total_users', (SELECT count(*) FROM profiles),
        'users_by_role', (
            SELECT coalesce(jsonb_object_agg(role, total), '{}')
            FROM (SELECT role, count(*) AS total FROM profiles GROUP BY role) AS roles),
        'total_markets', (SELECT count(*) FROM markets),
        'markets_by_status', (
            SELECT coalesce(jsonb_object_agg(status, total), '{}')
            FROM (SELECT status, count(*) AS total FROM markets GROUP BY status) AS statuses),
        'total_tartan_coins_traded', (
            SELECT coalesce(sum(abs(amount)), 0) FROM transactions
            WHERE transaction_type = 'bet_placement'),
        'total_active_bets', (
            SELECT count(*) FROM bets AS b JOIN markets AS m ON m.id = b.market_id
            WHERE m.status IN ('open', 'closed', 'pending_resolution', 'disputed', 'admin_review'))
    );
END;
$$;

-- PostgREST computed fields on markets: a request can filter and sort by them,
-- and select=* leaves them out.
-- Coins in the Yes and No pools, which the hot, top and trending lists rank by.
CREATE FUNCTION public.yes_no_pool(public.markets)
RETURNS numeric
    LANGUAGE sql IMMUTABLE
    AS $$ SELECT $1.yes_pool_total + $1.no_pool_total $$;

-- Coins staked: option pools on legacy multichoice markets, else Yes plus No.
-- Trending's fallback to older open markets ranks by it.
CREATE FUNCTION public.staked_pool(public.markets)
RETURNS numeric
    LANGUAGE sql STABLE
    SET search_path TO public, pg_temp
    AS $$
    SELECT CASE WHEN $1.market_type = 'multichoice'
        THEN (SELECT coalesce(sum(pool_total), 0) FROM market_options WHERE market_id = $1.id)
        ELSE $1.yes_pool_total + $1.no_pool_total
    END
$$;

ALTER FUNCTION public.market_participants(uuid) OWNER TO postgres;
ALTER FUNCTION public.market_tallies(uuid[]) OWNER TO postgres;
ALTER FUNCTION public.admin_platform_stats() OWNER TO postgres;
ALTER FUNCTION public.yes_no_pool(public.markets) OWNER TO postgres;
ALTER FUNCTION public.staked_pool(public.markets) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.market_participants(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.market_tallies(uuid[]) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.admin_platform_stats() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.yes_no_pool(public.markets) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.staked_pool(public.markets) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.market_participants(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.market_tallies(uuid[]) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_platform_stats() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.yes_no_pool(public.markets) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.staked_pool(public.markets) TO anon, authenticated, service_role;

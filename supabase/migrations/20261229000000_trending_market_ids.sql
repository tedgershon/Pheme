CREATE INDEX idx_bets_created_at ON public.bets (created_at);

CREATE FUNCTION public.trending_market_ids(p_limit integer)
RETURNS TABLE (id uuid)
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
    SELECT b.market_id
    FROM public.bets b
    JOIN public.markets m ON m.id = b.market_id
    WHERE m.status = 'open' AND m.close_at > now()
      AND b.created_at >= now() - interval '24 hours' AND b.created_at <= now()
    GROUP BY b.market_id
    ORDER BY count(DISTINCT b.user_id) DESC, sum(b.amount) DESC, max(b.created_at) DESC, b.market_id
    LIMIT least(greatest(p_limit, 0), 10)
$$;

REVOKE ALL ON FUNCTION public.trending_market_ids(integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.trending_market_ids(integer) TO anon, authenticated, service_role;

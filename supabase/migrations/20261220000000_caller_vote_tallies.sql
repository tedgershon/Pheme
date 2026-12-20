-- One market's complete vote totals with the calling user's own votes (#227).
--
-- The public tally routes read the totals and the caller's vote in two requests,
-- so a vote committed between them could be acknowledged but not counted. One
-- statement reads each table once, in one snapshot, so the two always agree.
-- Additive: the earlier backend keeps working against this schema.

-- Runs as the caller: votes are publicly readable, and auth.uid() is the user of
-- the request's own token (null for a guest, whose vote is then null).
CREATE FUNCTION public.caller_vote_tallies(p_market_id uuid)
RETURNS jsonb
    LANGUAGE sql STABLE
    SET search_path TO public, pg_temp
    AS $$
    SELECT jsonb_build_object(
        'community_votes', (
            SELECT jsonb_build_object(
                'yes', count(*) FILTER (WHERE selected_outcome = 'YES'),
                'no', count(*) FILTER (WHERE selected_outcome = 'NO'),
                'vote', max(selected_outcome) FILTER (WHERE voter_id = (SELECT auth.uid())))
            FROM community_votes WHERE market_id = p_market_id),
        'dispute_votes', (
            SELECT jsonb_build_object(
                'yes', count(*) FILTER (WHERE selected_outcome = 'YES'),
                'no', count(*) FILTER (WHERE selected_outcome = 'NO'),
                'vote', max(selected_outcome) FILTER (WHERE voter_id = (SELECT auth.uid())))
            FROM resolution_votes WHERE market_id = p_market_id)
    )
$$;

ALTER FUNCTION public.caller_vote_tallies(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.caller_vote_tallies(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.caller_vote_tallies(uuid) TO anon, authenticated;

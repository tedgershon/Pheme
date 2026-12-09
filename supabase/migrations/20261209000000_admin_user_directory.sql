-- The Manage User Roles directory (#161): every account, ordered by Andrew ID
-- A to Z without regard to case, read in batches by the API's service
-- credential after its super-admin check.
--
-- Rows are ordered by the lowercased Andrew ID and then by the stored Andrew
-- ID, both compared byte by byte (COLLATE "C"), so the order is the same on
-- every database. Andrew IDs are unique, so the pair is a total order and the
-- last Andrew ID of one batch is the cursor for the next: an account added or
-- removed between batches neither repeats nor hides another account.
--
-- p_query keeps accounts whose Andrew ID contains it, ignoring case; it is a
-- plain substring, so % and _ match only themselves. Blank means everyone.

CREATE INDEX idx_profiles_andrew_id_directory
    ON public.profiles ((lower(andrew_id) COLLATE "C"), (andrew_id COLLATE "C"));

CREATE FUNCTION public.admin_list_users(p_query text, p_after text, p_limit integer)
RETURNS TABLE (
    id uuid,
    andrew_id text,
    username text,
    display_name text,
    role text,
    created_at timestamp with time zone
)
LANGUAGE sql STABLE
SET search_path TO ''
AS $$
    SELECT p.id, p.andrew_id, p.username, p.display_name, p.role, p.created_at
    FROM public.profiles AS p
    WHERE (nullif(btrim(p_query), '') IS NULL
           OR strpos(lower(p.andrew_id), lower(btrim(p_query))) > 0)
      AND (p_after IS NULL
           OR (lower(p.andrew_id) COLLATE "C", p.andrew_id COLLATE "C")
              > (lower(p_after) COLLATE "C", p_after COLLATE "C"))
    ORDER BY lower(p.andrew_id) COLLATE "C", p.andrew_id COLLATE "C"
    LIMIT least(greatest(coalesce(p_limit, 1), 1), 1000);
$$;

-- Only the API's service credential may list Andrew IDs.
REVOKE ALL ON FUNCTION public.admin_list_users(text, text, integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_list_users(text, text, integer) TO service_role;

-- Private Andrew IDs and public usernames (#160).
--
-- Other users see a username, and a display name when one is set. An Andrew ID
-- is visible only to its owner and, through the API's service credential, to
-- the admin workflows that already need it.
--
-- 1. Every profile gets a unique username (3 to 20 lowercase letters and
--    digits; the API lowercases what users type). New and existing accounts receive a neutral
--    `user<number>` name; a new user confirms or changes it on first sign-in.
-- 2. The display name is optional: NULL when unset, never blank or padded.
--    Legacy defaults that equal the Andrew ID or email prefix are cleared.
-- 3. Guests and signed-in users can read every public profile column, not
--    andrew_id. A query that names andrew_id, or uses `select *`, is refused.
-- 4. An Andrew ID cannot be changed after signup.
-- 5. The public leaderboard functions return the username instead of the
--    Andrew ID and break ties by username.

-- Suggested usernames come from a counter, independent of email and Andrew ID.
CREATE SEQUENCE private.username_number;

-- The next `user<number>` that no account holds. A concurrent manual choice
-- can still take it before the caller writes it, so callers retry on conflict.
CREATE FUNCTION private.next_username() RETURNS text
    LANGUAGE plpgsql VOLATILE
    SET search_path TO ''
    AS $$
DECLARE
    v_candidate text;
BEGIN
    LOOP
        v_candidate := 'user' || nextval('private.username_number');
        EXIT WHEN NOT EXISTS (SELECT 1 FROM public.profiles WHERE username = v_candidate);
    END LOOP;
    RETURN v_candidate;
END;
$$;

ALTER TABLE public.profiles
    ADD COLUMN username text,
    -- NULL until the user confirms a username after their first sign-in.
    ADD COLUMN username_confirmed_at timestamp with time zone;

-- Existing accounts get distinct neutral names, oldest first, and keep signing
-- in normally; they can change the name in Edit profile.
DO $$
DECLARE
    v_id uuid;
BEGIN
    FOR v_id IN SELECT id FROM public.profiles ORDER BY created_at, id LOOP
        UPDATE public.profiles
        SET username = private.next_username(), username_confirmed_at = now()
        WHERE id = v_id;
    END LOOP;
END;
$$;

ALTER TABLE public.profiles
    ALTER COLUMN username SET NOT NULL,
    ADD CONSTRAINT profiles_username_key UNIQUE (username),
    ADD CONSTRAINT profiles_username_format CHECK (username ~ '^[a-z0-9]{3,20}$');

-- Display names: optional and trimmed. The previous signup trigger defaulted
-- the name to the email prefix, which is usually the Andrew ID; those defaults
-- are cleared. Names a user chose themselves are kept.
ALTER TABLE public.profiles ALTER COLUMN display_name DROP NOT NULL;
UPDATE public.profiles AS p
SET display_name = CASE
    WHEN btrim(p.display_name) = '' THEN NULL
    WHEN lower(btrim(p.display_name)) = lower(btrim(p.andrew_id)) THEN NULL
    WHEN EXISTS (
        SELECT 1 FROM auth.users AS u
        WHERE u.id = p.id
          AND lower(btrim(p.display_name)) = lower(split_part(u.email, '@', 1))
    ) THEN NULL
    ELSE btrim(p.display_name)
END;
ALTER TABLE public.profiles
    ADD CONSTRAINT profiles_display_name_trimmed
    CHECK (display_name IS NULL OR (display_name <> '' AND display_name = btrim(display_name)));

-- Reads: every public column except andrew_id and the setup timestamp.
REVOKE SELECT ON TABLE public.profiles FROM anon, authenticated;
GRANT SELECT (id, username, display_name, tartan_coin_balance, created_at, role, avatar_url, equipped_badges)
    ON TABLE public.profiles TO anon, authenticated;

-- Writes: the API sets usernames; nothing changes an Andrew ID.
REVOKE UPDATE (andrew_id) ON TABLE public.profiles FROM service_role;
GRANT UPDATE (username, username_confirmed_at) ON TABLE public.profiles TO service_role;

CREATE FUNCTION private.keep_andrew_id() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
BEGIN
    IF NEW.andrew_id IS DISTINCT FROM OLD.andrew_id THEN
        RAISE EXCEPTION 'Andrew ID cannot be changed';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER keep_andrew_id BEFORE UPDATE OF andrew_id ON public.profiles
    FOR EACH ROW EXECUTE FUNCTION private.keep_andrew_id();

-- New users start without a display name and with a suggested username that
-- they confirm on first sign-in. A username taken by a concurrent manual
-- choice moves on to the next number.
CREATE OR REPLACE FUNCTION public.handle_new_user() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
    v_constraint text;
BEGIN
    LOOP
        BEGIN
            INSERT INTO public.profiles (id, andrew_id, display_name, username)
            VALUES (
                NEW.id,
                COALESCE(NEW.raw_user_meta_data->>'andrew_id', split_part(NEW.email, '@', 1)),
                NULL,
                private.next_username()
            );
            EXIT;
        EXCEPTION WHEN unique_violation THEN
            GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
            IF v_constraint <> 'profiles_username_key' THEN
                RAISE;
            END IF;
        END;
    END LOOP;
    INSERT INTO public.transactions (user_id, transaction_type, amount)
    VALUES (NEW.id, 'initial_grant', 1000);
    RETURN NEW;
END;
$$;

-- Admin notifications name the creator by their public identity.
CREATE OR REPLACE FUNCTION public.notify_admins_market_submitted(p_market_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  m markets%ROWTYPE;
  creator_name text;
  admin_record RECORD;
  notification_body text;
BEGIN
  SELECT * INTO m FROM markets WHERE id = p_market_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Market not found';
  END IF;
  IF m.creator_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Only the market creator can trigger admin notifications for this market';
  END IF;

  SELECT COALESCE(display_name, username, 'Unknown') INTO creator_name
  FROM profiles WHERE id = m.creator_id;

  notification_body := format(
    E'A new market has been submitted for review by %s.\n\nTitle: %s\nDescription: %s\nCategory: %s\nClose Date: %s\n\nPlease review the market in the Admin panel.',
    creator_name,
    m.title,
    m.description,
    array_to_string(m.categories, ', '),
    m.close_at::text
  );

  FOR admin_record IN
    SELECT id FROM profiles WHERE role IN ('admin', 'super_admin')
  LOOP
    INSERT INTO notifications (user_id, type, title, body, metadata)
    VALUES (
      admin_record.id,
      'market_submitted',
      'New Market Awaiting Review',
      notification_body,
      jsonb_build_object('market_id', m.id::text, 'creator_id', m.creator_id::text)
    );
  END LOOP;
END;
$$;

-- Changing a function's result columns requires dropping it first.
DROP FUNCTION public.get_networth_leaderboard(integer);
DROP FUNCTION public.get_gains_leaderboard(timestamp with time zone, integer);
DROP FUNCTION public.get_points_leaderboard(text, text, integer);
DROP FUNCTION public.get_top_climbers(text, text, integer);
DROP FUNCTION public.get_win_streak_leaderboard(integer);

CREATE FUNCTION public.get_networth_leaderboard(p_limit integer)
RETURNS TABLE (
    id uuid,
    username text,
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
        p.username,
        p.display_name,
        p.tartan_coin_balance,
        (p.tartan_coin_balance + COALESCE(s.stake, 0) - COALESCE(d.total, 0)) AS gain,
        p.equipped_badges,
        p.avatar_url
    FROM profiles p
    LEFT JOIN open_stakes s ON s.user_id = p.id
    LEFT JOIN deposits d ON d.user_id = p.id
    ORDER BY gain DESC, p.username
    LIMIT p_limit;
$$;

CREATE FUNCTION public.get_gains_leaderboard(p_since timestamp with time zone, p_limit integer)
RETURNS TABLE (
    id uuid,
    username text,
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
    SELECT p.id, p.username, p.display_name, p.tartan_coin_balance, ROUND(a.total, 2) AS gains
    FROM agg a
    JOIN profiles p ON p.id = a.uid
    ORDER BY a.total DESC, p.username
    LIMIT p_limit;
$$;

CREATE FUNCTION public.get_points_leaderboard(
    p_period text, p_category text DEFAULT NULL, p_limit integer DEFAULT 25
)
RETURNS TABLE (
    rank bigint,
    id uuid,
    username text,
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
    SELECT s.rank, p.id, p.username, p.display_name, s.points, p.equipped_badges, p.avatar_url
    FROM private.points_standings(
        private.ranking_period_start(p_period, now()), NULL, p_category
    ) AS s
    JOIN profiles AS p ON p.id = s.user_id
    ORDER BY s.rank, p.username
    LIMIT least(greatest(coalesce(p_limit, 25), 1), 100);
END;
$$;

CREATE FUNCTION public.get_top_climbers(
    p_period text, p_category text DEFAULT NULL, p_limit integer DEFAULT 25
)
RETURNS TABLE (
    id uuid,
    username text,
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
    SELECT p.id, p.username, p.display_name,
           before.rank, latest.rank, before.rank - latest.rank,
           p.equipped_badges, p.avatar_url
    FROM private.points_standings(
        NULL, private.ranking_period_start(p_period, now()), p_category
    ) AS before
    JOIN private.points_standings(NULL, NULL, p_category) AS latest
      ON latest.user_id = before.user_id
    JOIN profiles AS p ON p.id = latest.user_id
    WHERE before.rank > latest.rank
    ORDER BY before.rank - latest.rank DESC, latest.rank, p.username
    LIMIT least(greatest(coalesce(p_limit, 25), 1), 100);
END;
$$;

CREATE FUNCTION public.get_win_streak_leaderboard(p_limit integer DEFAULT 25)
RETURNS TABLE (
    rank bigint,
    id uuid,
    username text,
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
           p.id, p.username, p.display_name, s.current_streak, s.longest_streak,
           p.equipped_badges, p.avatar_url
    FROM private.win_streaks() AS s
    JOIN profiles AS p ON p.id = s.user_id
    -- Only streaks that are still running.
    WHERE s.current_streak > 0
    ORDER BY s.current_streak DESC, p.username
    LIMIT least(greatest(coalesce(p_limit, 25), 1), 100)
$$;

ALTER SEQUENCE private.username_number OWNER TO postgres;
ALTER FUNCTION private.next_username() OWNER TO postgres;
ALTER FUNCTION private.keep_andrew_id() OWNER TO postgres;
ALTER FUNCTION public.get_networth_leaderboard(integer) OWNER TO postgres;
ALTER FUNCTION public.get_gains_leaderboard(timestamp with time zone, integer) OWNER TO postgres;
ALTER FUNCTION public.get_points_leaderboard(text, text, integer) OWNER TO postgres;
ALTER FUNCTION public.get_top_climbers(text, text, integer) OWNER TO postgres;
ALTER FUNCTION public.get_win_streak_leaderboard(integer) OWNER TO postgres;

REVOKE ALL ON SEQUENCE private.username_number FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.next_username() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.keep_andrew_id() FROM PUBLIC, anon, authenticated, service_role;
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

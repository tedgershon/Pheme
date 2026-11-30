-- Daily login streaks: consecutive Eastern-time days on which a signed-in user
-- visited. They are private to the user and award no coins.

-- Kept outside public.profiles, which anyone can read.
CREATE TABLE private.login_streaks (
    user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
    current_streak integer NOT NULL,
    longest_streak integer NOT NULL,
    last_active_date date NOT NULL,
    CONSTRAINT login_streaks_length_check
        CHECK (current_streak >= 1 AND longest_streak >= current_streak)
);

-- Records a visit at p_at and returns the streaks as of that visit. One
-- statement, so concurrent visits queue on the user's row and count once.
-- A visit on the next day extends the streak, a later one restarts it at 1, and
-- one dated on or before the last recorded day changes nothing.
CREATE FUNCTION private.apply_login_check_in(p_user_id uuid, p_at timestamptz)
RETURNS jsonb
    LANGUAGE sql VOLATILE
    SET search_path TO public, pg_temp
    AS $$
    INSERT INTO private.login_streaks AS s
        (user_id, current_streak, longest_streak, last_active_date)
    VALUES (p_user_id, 1, 1, (p_at AT TIME ZONE 'America/New_York')::date)
    ON CONFLICT (user_id) DO UPDATE SET
        current_streak = CASE
            WHEN excluded.last_active_date <= s.last_active_date THEN s.current_streak
            WHEN excluded.last_active_date = s.last_active_date + 1 THEN s.current_streak + 1
            ELSE 1
        END,
        longest_streak = CASE
            WHEN excluded.last_active_date = s.last_active_date + 1
                THEN greatest(s.longest_streak, s.current_streak + 1)
            ELSE s.longest_streak
        END,
        last_active_date = greatest(s.last_active_date, excluded.last_active_date)
    RETURNING jsonb_build_object(
        'current_streak', s.current_streak,
        'longest_streak', s.longest_streak,
        'last_active_date', s.last_active_date)
$$;

-- The API calls this for the user whose session it has verified. The date is
-- the database's, so no caller can choose it.
CREATE FUNCTION public.record_login_check_in(p_user_id uuid)
RETURNS jsonb
    LANGUAGE sql VOLATILE SECURITY DEFINER
    SET search_path TO public, pg_temp
    AS $$
    SELECT private.apply_login_check_in(p_user_id, now())
$$;

ALTER TABLE private.login_streaks OWNER TO postgres;
ALTER FUNCTION private.apply_login_check_in(uuid, timestamptz) OWNER TO postgres;
ALTER FUNCTION public.record_login_check_in(uuid) OWNER TO postgres;

REVOKE ALL ON private.login_streaks FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.apply_login_check_in(uuid, timestamptz)
    FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.record_login_check_in(uuid)
    FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.record_login_check_in(uuid) TO service_role;

-- Top climbers against ledgers written by the real engine; everything rolls back.
BEGIN;
CREATE FUNCTION pg_temp.check_true(ok boolean, message text) RETURNS void
LANGUAGE plpgsql AS $$ BEGIN
    IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION '%', message; END IF;
END $$;
-- Other suites may leave settled markets behind; rank only this file's ledger.
DELETE FROM transactions;

-- User 1 creates every market, 4 is the admin and the others bet.
INSERT INTO auth.users (id, email)
SELECT ('b1000000-0000-0000-0000-' || lpad(i::text, 12, '0'))::uuid,
       'climber' || lpad(i::text, 2, '0') || '@andrew.cmu.edu' FROM generate_series(1, 10) AS i;
UPDATE profiles SET role = 'admin' WHERE id = 'b1000000-0000-0000-0000-000000000004';
CREATE FUNCTION pg_temp.player(i int) RETURNS uuid LANGUAGE sql AS
$$ SELECT ('b1000000-0000-0000-0000-' || lpad(i::text, 12, '0'))::uuid $$;

-- A settled market that moves "stake" points from the loser to the winner.
CREATE FUNCTION pg_temp.settle(label text, categories text[], winner int, loser int, stake numeric)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    v_market uuid;
BEGIN
    INSERT INTO markets (title, description, creator_id, close_at, resolution_criteria,
                         status, market_type, categories)
    VALUES (label, 'Fixture', pg_temp.player(1), now() + interval '1 day', 'Fixture',
            'open', 'binary', categories)
    RETURNING id INTO v_market;
    PERFORM place_bet(pg_temp.player(winner), v_market, 'YES', stake);
    PERFORM place_bet(pg_temp.player(loser), v_market, 'NO', stake);
    UPDATE markets SET status = 'admin_review' WHERE id = v_market;
    PERFORM admin_resolve_market(v_market, 'YES', pg_temp.player(4));
END $$;

-- "player:start>now=gained" entries in the order returned.
CREATE FUNCTION pg_temp.climbers(period text, category text DEFAULT NULL, size int DEFAULT 100)
RETURNS text LANGUAGE sql AS $$
    SELECT coalesce(string_agg(
        right(c.andrew_id, 2)::int || ':' || c.starting_rank || '>' || c.current_rank
            || '=' || c.places_gained, ' ' ORDER BY c.n), '')
    FROM get_top_climbers(period, category, size)
        WITH ORDINALITY AS c(id, andrew_id, display_name, starting_rank, current_rank,
                             places_gained, equipped_badges, avatar_url, n)
$$;

SELECT pg_temp.check_true(pg_temp.climbers('daily') = '', 'no history gives an empty list');

-- Before the period: 2 and 8 share first, 3 and 9 share fifth.
SELECT pg_temp.settle('before', ARRAY['Tech'], 2, 3, 100),
       pg_temp.settle('before', ARRAY['Academics'], 5, 6, 50),
       pg_temp.settle('before', ARRAY['Tech', 'Politics'], 8, 9, 100);
-- During the period: 3 and 9 overtake 2 and 8; 7 and 10 are new; 5 rises.
SELECT pg_temp.settle('during', ARRAY['Tech'], 3, 2, 200),
       pg_temp.settle('during', ARRAY['Academics'], 7, 10, 10),
       pg_temp.settle('during', ARRAY['Tech', 'Politics'], 9, 8, 200),
       pg_temp.settle('during', ARRAY['Academics'], 5, 7, 60);

CREATE FUNCTION pg_temp.date_markets(period text) RETURNS void LANGUAGE sql AS $$
    -- Exactly at the start is inside the period; a microsecond earlier is before it.
    UPDATE markets SET resolved_at = private.ranking_period_start(period, now())
        - CASE title WHEN 'before' THEN interval '1 microsecond' ELSE interval '0' END
    WHERE creator_id = pg_temp.player(1)
$$;

CREATE FUNCTION pg_temp.check_period(period text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    PERFORM pg_temp.date_markets(period);
    -- Overall: ties are ordered by campus ID; users who held rank or fell are
    -- left out, as are 7 and 10, who had no rank when the period began.
    PERFORM pg_temp.check_true(
        pg_temp.climbers(period) = '3:5>2=3 9:5>2=3 5:3>1=2',
        period || ' climbers: ' || pg_temp.climbers(period));
    -- A category ranks both points in time among its own markets only.
    PERFORM pg_temp.check_true(
        pg_temp.climbers(period, 'Tech') = '3:3>1=2 9:3>1=2',
        period || ' Tech climbers: ' || pg_temp.climbers(period, 'Tech'));
    PERFORM pg_temp.check_true(
        pg_temp.climbers(period, 'Politics') = '9:2>1=1',
        period || ' Politics climbers: ' || pg_temp.climbers(period, 'Politics'));
    PERFORM pg_temp.check_true(
        pg_temp.climbers(period, 'Academics') = ''
        AND pg_temp.climbers(period, 'Campus Life') = ''
        AND pg_temp.climbers(period, 'All') = '',
        period || ' categories without a climb are empty');
    PERFORM pg_temp.check_true(
        pg_temp.climbers(period, NULL, 1) = '3:5>2=3'
        AND pg_temp.climbers(period, NULL, 0) = '3:5>2=3',
        period || ' limit');

    -- With every market before the period, nobody has moved since it began.
    UPDATE markets SET resolved_at = private.ranking_period_start(period, now()) - interval '1 microsecond'
    WHERE creator_id = pg_temp.player(1);
    PERFORM pg_temp.check_true(pg_temp.climbers(period) = '', period || ' no movement');
    -- With every market inside it, everyone is new.
    UPDATE markets SET resolved_at = private.ranking_period_start(period, now())
    WHERE creator_id = pg_temp.player(1);
    PERFORM pg_temp.check_true(pg_temp.climbers(period) = '', period || ' only new entrants');
END $$;
SELECT pg_temp.check_period('daily');
SELECT pg_temp.check_period('weekly');
SELECT pg_temp.check_period('monthly');

-- Fractional losses within the same hundredth can still change places.
SELECT pg_temp.settle('before', ARRAY['Sports & Clubs'], 2, 3, 1.004),
       pg_temp.settle('before', ARRAY['Sports & Clubs'], 2, 9, 1.001);
SELECT pg_temp.settle('during', ARRAY['Sports & Clubs'], 2, 9, 0.0035);
SELECT pg_temp.date_markets('daily');
SELECT pg_temp.check_true(
    (SELECT points = -1.004 AND rank = 2 FROM get_points_leaderboard('all_time', 'Sports & Clubs')
     WHERE id = pg_temp.player(3)), 'points keep the exact ledger total and rank');
SELECT pg_temp.check_true(
    pg_temp.climbers('daily', 'Sports & Clubs') = '3:3>2=1',
    'a fractional change in net profit moves a player up one place');

CREATE FUNCTION pg_temp.check_rejected(period text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
    PERFORM get_top_climbers(period);
    RAISE EXCEPTION 'Expected period % to be rejected', period;
EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Invalid ranking period' THEN RAISE; END IF;
END $$;
SELECT pg_temp.check_rejected(p) FROM unnest(ARRAY['all_time', 'yearly', NULL]) AS p;

SELECT pg_temp.check_true(
    bool_and(has_function_privilege(actor, 'public.get_top_climbers(text,text,integer)', 'EXECUTE')),
    'climber privileges')
FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) AS roles(actor);
SET LOCAL ROLE anon;
SELECT count(*) FROM public.get_top_climbers('weekly');
RESET ROLE;
ROLLBACK;

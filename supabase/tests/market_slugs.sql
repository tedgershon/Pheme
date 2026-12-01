-- Market slugs (#138): generation, uniqueness, reserved segments, stability and
-- privileges. Everything rolls back.
BEGIN;
CREATE FUNCTION pg_temp.check_true(ok boolean, message text) RETURNS void
LANGUAGE plpgsql AS $$ BEGIN
    IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION '%', message; END IF;
END $$;
CREATE FUNCTION pg_temp.reject(statement text, expected text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE rejected boolean := false;
BEGIN
    BEGIN EXECUTE statement;
    EXCEPTION WHEN OTHERS THEN
        IF SQLERRM NOT LIKE '%' || expected || '%' THEN RAISE; END IF;
        rejected := true;
    END;
    PERFORM pg_temp.check_true(rejected, 'Expected rejection: ' || statement);
END $$;
CREATE FUNCTION pg_temp.expect_base(title text, expected text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE actual text := private.market_slug_base(title);
BEGIN
    PERFORM pg_temp.check_true(actual = expected,
        format('slug base of %L: %L, expected %L', title, actual, expected));
END $$;

INSERT INTO auth.users (id, email) VALUES
    ('d1000000-0000-0000-0000-000000000001', 'slugcreator@andrew.cmu.edu'),
    ('d1000000-0000-0000-0000-000000000002', 'slugadmin@andrew.cmu.edu');
UPDATE profiles SET role = 'admin' WHERE id = 'd1000000-0000-0000-0000-000000000002';

-- Inserts a market with the title and returns its slug.
CREATE FUNCTION pg_temp.new_market(title text, status text DEFAULT 'open') RETURNS text
LANGUAGE sql AS $$
    INSERT INTO markets (title, description, creator_id, close_at, resolution_criteria, status, market_type)
    VALUES (title, 'Slug fixture', 'd1000000-0000-0000-0000-000000000001', now() + interval '2 days',
            'Slug fixture', status, 'binary')
    RETURNING slug
$$;
CREATE FUNCTION pg_temp.expect_slug(title text, expected text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE actual text := pg_temp.new_market(title);
BEGIN
    PERFORM pg_temp.check_true(actual = expected,
        format('slug of %L: %L, expected %L', title, actual, expected));
END $$;

-- Words, punctuation, accents, apostrophes and ampersands.
SELECT pg_temp.expect_base('Will CMU win Homecoming?', 'will-cmu-win-homecoming');
SELECT pg_temp.expect_base('  CMU''s   Spring  Carnival!! ', 'cmus-spring-carnival');
SELECT pg_temp.expect_base('Will Scotty’s buggy win?', 'will-scottys-buggy-win');
SELECT pg_temp.expect_base('Q&A night: 2027', 'q-and-a-night-2027');
SELECT pg_temp.expect_base('Café Résumé ÑANDÚ', 'cafe-resume-nandu');
SELECT pg_temp.expect_base('Straße Œuvre Æsir', 'strasse-oeuvre-aesir');
SELECT pg_temp.expect_base('100% of 15-112 students pass?', '100-of-15-112-students-pass');
-- No letters or digits leave nothing.
SELECT pg_temp.expect_base('???', '');
SELECT pg_temp.expect_base('日本語', '');
SELECT pg_temp.expect_base('', '');
-- Long titles keep the whole words that fit in 60 characters.
SELECT pg_temp.expect_base(repeat('word ', 20), rtrim(repeat('word-', 12), '-'));
SELECT pg_temp.expect_base(repeat('a', 80), repeat('a', 60));
SELECT pg_temp.check_true(
    length(private.market_slug_base(repeat('Will the longest possible title fit? ', 4))) <= 60,
    'bases are at most 60 characters');

-- Identical titles are numbered in insertion order.
SELECT pg_temp.expect_slug('Will CMU win Homecoming?', 'will-cmu-win-homecoming');
SELECT pg_temp.expect_slug('Will CMU win homecoming', 'will-cmu-win-homecoming-2');
SELECT pg_temp.expect_slug('WILL CMU WIN HOMECOMING!', 'will-cmu-win-homecoming-3');
-- A title that matches a numbered slug's base gets its own number.
SELECT pg_temp.expect_slug('Will CMU win homecoming 2', 'will-cmu-win-homecoming-2-2');

-- Segments routed elsewhere under /markets are never market slugs.
SELECT pg_temp.expect_slug('Sports', 'sports-2');
SELECT pg_temp.expect_slug('Sports!', 'sports-3');
SELECT pg_temp.expect_slug('Greek Life', 'greek-life-2');
SELECT pg_temp.expect_slug('Create', 'create-2');
SELECT pg_temp.expect_slug('All', 'all-2');
SELECT pg_temp.check_true(
    (SELECT bool_and(private.market_slug_reserved(segment))
     FROM unnest(ARRAY['create', 'all', 'buggy', 'academics', 'greek-life', 'sports',
                       'carnival', 'clubs', 'events', 'dining']) AS segments(segment)),
    'the create form, All and every topic segment are reserved');
SELECT pg_temp.check_true(NOT private.market_slug_reserved('sports-2'), 'numbered slugs are free');
-- A UUID-shaped title would be read as a market ID.
SELECT pg_temp.expect_slug('3f2504e0-4f89-11d3-9a0c-0305e82c3301',
                           '3f2504e0-4f89-11d3-9a0c-0305e82c3301-2');

-- Titles without letters or digits still get a working, unique slug.
SELECT pg_temp.expect_slug('???', 'market');
SELECT pg_temp.expect_slug('!!!', 'market-2');
SELECT pg_temp.expect_slug('日本語', 'market-3');

-- A slug supplied by the writer is replaced.
INSERT INTO markets (title, description, creator_id, close_at, resolution_criteria, status, market_type, slug)
VALUES ('Chosen elsewhere', 'Slug fixture', 'd1000000-0000-0000-0000-000000000001',
        now() + interval '2 days', 'Slug fixture', 'open', 'binary', 'sports');
SELECT pg_temp.check_true(
    (SELECT slug = 'chosen-elsewhere' FROM markets WHERE title = 'Chosen elsewhere'),
    'the trigger assigns the slug');

-- Review edits change the title, not the slug.
SELECT pg_temp.new_market('Will Fence get painted?', 'pending_review');
SELECT review_market(id, 'd1000000-0000-0000-0000-000000000002', 'approve', NULL,
                     '{"title": "Will the Fence be painted twice?"}')
FROM markets WHERE title = 'Will Fence get painted?';
SELECT pg_temp.check_true(
    (SELECT slug = 'will-fence-get-painted' AND status = 'open'
     FROM markets WHERE title = 'Will the Fence be painted twice?'),
    'an edited title keeps its slug');
UPDATE markets SET title = 'Retitled again' WHERE slug = 'will-fence-get-painted';
SELECT pg_temp.check_true(
    EXISTS (SELECT FROM markets WHERE slug = 'will-fence-get-painted' AND title = 'Retitled again'),
    'a direct title update keeps the slug');
SELECT pg_temp.reject(
    $q$UPDATE markets SET slug = 'renamed' WHERE slug = 'will-fence-get-painted'$q$,
    'Market slug is fixed after creation');
SELECT pg_temp.reject(
    $q$UPDATE markets SET slug = NULL WHERE slug = 'will-fence-get-painted'$q$,
    'Market slug is fixed after creation');

-- The API inserts with the service role; readers see the slug under the
-- usual visibility rules.
SET LOCAL ROLE service_role;
SELECT pg_temp.check_true(pg_temp.new_market('Service role insert', 'pending_review') = 'service-role-insert',
    'service-role inserts get a slug');
SELECT pg_temp.reject($q$UPDATE markets SET slug = 'x' WHERE slug = 'service-role-insert'$q$,
    'permission denied');
RESET ROLE;
SET LOCAL ROLE anon;
SELECT pg_temp.check_true(EXISTS (SELECT FROM markets WHERE slug = 'will-cmu-win-homecoming'),
    'anon reads public slugs');
SELECT pg_temp.check_true(NOT EXISTS (SELECT FROM markets WHERE slug = 'service-role-insert'),
    'a private market stays hidden by slug');
RESET ROLE;

SELECT pg_temp.check_true(
    bool_and(NOT has_function_privilege(actor, fn, 'EXECUTE')),
    'slug functions are closed to API roles')
FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) AS roles(actor)
CROSS JOIN unnest(ARRAY['private.market_slug_base(text)', 'private.market_slug_reserved(text)',
                        'private.next_market_slug(text)', 'private.assign_market_slug()',
                        'private.guard_market_slug()']) AS functions(fn);
SELECT pg_temp.check_true(
    (SELECT count(*) = 0 FROM markets WHERE slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
    'every slug is lowercase words joined by single hyphens');
ROLLBACK;

-- Market slugs (#138, #162): generation, shortening, uniqueness, reserved
-- segments, stability and privileges. Everything rolls back.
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
-- Titles whose words fit in 45 characters keep every word.
SELECT pg_temp.expect_base('Will the Tartans win the UAA title again soon?',
                           'will-the-tartans-win-the-uaa-title-again-soon');
SELECT pg_temp.expect_base('Will Pike rejoin the Greek Quad for 2028–29?',
                           'will-pike-rejoin-the-greek-quad-for-2028-29');
SELECT pg_temp.expect_base('Will SDC win the men''s final at Raceday 2026?',
                           'will-sdc-win-the-mens-final-at-raceday-2026');
-- Longer ones lose the question framing and filler words.
SELECT pg_temp.expect_base('Will the Tartans win the UAA title in 2026, too?',
                           'tartans-win-uaa-title-2026-too');
SELECT pg_temp.expect_base('Will CMU volleyball win the national championship in Pittsburgh this week?',
                           'cmu-volleyball-win-national-title-pittsburgh');
SELECT pg_temp.expect_base('Will No. 6 CMU volleyball beat Batten in Wednesday''s national quarterfinal?',
                           'cmu-volleyball-beat-batten-wed-national-quarterfinal');
SELECT pg_temp.expect_base('Will CMU’s December hazing report name a new fraternity or sorority?',
                           'cmu-dec-hazing-report-name-new-greek');
SELECT pg_temp.expect_base('Will CMU women''s cross country finish top 10 at NCAA nationals?',
                           'cmu-womens-xc-finish-top-10-ncaa-nationals');
SELECT pg_temp.expect_base('Which club will finish first in the Sweepstakes design competition?',
                           'which-club-finish-first-sweepstakes-design-competition');

-- A year, a threshold, a comparison or a negation alone tells long titles apart.
SELECT pg_temp.expect_base('Will CMU volleyball finish No. 1 in the national championship?',
                           'cmu-volleyball-finish-1-national-title');
SELECT pg_temp.expect_base('Will CMU volleyball finish No. 2 in the national championship?',
                           'cmu-volleyball-finish-2-national-title');
SELECT pg_temp.expect_base('Will a fraternity or sorority booth win Overall at Carnival 2026?',
                           'greek-booth-win-overall-carnival-2026');
SELECT pg_temp.expect_base('Will a fraternity or sorority booth win Overall at Carnival 2027?',
                           'greek-booth-win-overall-carnival-2027');
SELECT pg_temp.expect_base('Will a robot make it through all 14 gates of the Mobot slalom outside Wean?',
                           'robot-make-through-all-14-gates-mobot-slalom-outside-wean');
SELECT pg_temp.expect_base('Will a robot make it through all 15 gates of the Mobot slalom outside Wean?',
                           'robot-make-through-all-15-gates-mobot-slalom-outside-wean');
SELECT pg_temp.expect_base('Will a self-driving Robobuggy roll the course in under 3:30 at Raceday 2027?',
                           'self-driving-robobuggy-roll-course-under-3m30s-raceday-2027');
SELECT pg_temp.expect_base('Will a self-driving Robobuggy roll the course in over 3:30 at Raceday 2027?',
                           'self-driving-robobuggy-roll-course-over-3m30s-raceday-2027');
SELECT pg_temp.expect_base('Will Greek Sing raise more than $30,000 for Cancer Bridges this spring?',
                           'greek-sing-raise-over-30k-cancer-bridges-spring');
SELECT pg_temp.expect_base('Will Greek Sing raise less than $30,000 for Cancer Bridges this spring?',
                           'greek-sing-raise-under-30k-cancer-bridges-spring');
SELECT pg_temp.expect_base('Will at least 40% of first-years attend the Activities Fair this semester?',
                           'at-least-40-pct-first-years-attend-activities-fair');
SELECT pg_temp.expect_base('Will at most 40% of first-years attend the Activities Fair this semester?',
                           'at-most-40-pct-first-years-attend-activities-fair');
SELECT pg_temp.expect_base('Will the Spring Carnival midway open on Thursday because of heavy rain?',
                           'spring-carnival-midway-open-thu-because-heavy-rain');
SELECT pg_temp.expect_base('Will the Spring Carnival midway NOT open on Thursday because of heavy rain?',
                           'spring-carnival-midway-not-open-thu-because-heavy-rain');

-- Times, money and units keep their values.
SELECT pg_temp.expect_base('Will the Fence be painted more than 3 times before 11:59 p.m. on Friday?',
                           'fence-painted-over-3-times-before-1159pm-fri');
SELECT pg_temp.expect_base('Will the shuttle wait exceed 1:05:30 during the Mellon Institute snowstorm?',
                           'shuttle-wait-exceed-1h05m30s-during-mellon-institute');
SELECT pg_temp.expect_base('Will a women''s buggy break 2:55 at Mini Raceday this year?',
                           'womens-buggy-break-2m55s-mini-raceday');
SELECT pg_temp.expect_base('Will Carnegie Mellon University raise $2,000,000 for the new gym by March 15?',
                           'cmu-raise-2m-new-gym-by-mar-15');
SELECT pg_temp.expect_base('Will Grow to Give hit its 250-pound produce goal by Dec. 4?',
                           'grow-give-hit-250-pound-produce-goal-by-dec-4');

-- Past 60 characters, the distinguishing words stay and the others are kept
-- from the start while they fit.
SELECT pg_temp.expect_base('Will AB''s Carnival 2027 concert headliner have a Billboard Hot 100 top-10 hit?',
                           'ab-carnival-2027-concert-headliner-hot-100-top-10-hit');
SELECT pg_temp.expect_base('Will Scotty the dog appear at the football game against Case Western Reserve University on Saturday?',
                           'scotty-dog-appear-football-game-against-case-western-reserve');
SELECT pg_temp.expect_base('Will a robot not make it through all 14 gates of the Mobot slalom outside Wean?',
                           'robot-not-make-through-all-14-gates-mobot-slalom-outside');
SELECT pg_temp.expect_base(repeat('word ', 20), rtrim(repeat('word-', 12), '-'));
SELECT pg_temp.expect_base(repeat('a', 80), repeat('a', 60));
SELECT pg_temp.expect_base('Will ' || repeat('a', 80) || ' happen?', repeat('a', 60));
SELECT pg_temp.check_true(
    length(private.market_slug_base(repeat('Will the longest possible title fit? ', 4))) <= 60,
    'bases are at most 60 characters');
SELECT pg_temp.check_true(
    bool_and(length(private.market_slug_base(title)) <= 60
             AND private.market_slug_base(title) ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
    'shortened bases are at most 60 characters and well formed')
FROM unnest(ARRAY[
    'Will the No. 1 seed beat #2 Emory by 10% or more in the 2027 UAA semifinal on Saturday at 7:30 PM?',
    'Will at least 1,000,000 people watch the 2027 Raceday livestream, the Sweepstakes final, or both?',
    'Will the the the the the the the the the the the the the the the the the the the?',
    'Will ''s ''s ''s No. 1 No. 2 #3 : : 1:00 1:00:00 % % & & — – Carnival 2027 not over under?'
]) AS titles(title);

-- Identical titles are numbered in insertion order.
SELECT pg_temp.expect_slug('Will CMU win Homecoming?', 'will-cmu-win-homecoming');
SELECT pg_temp.expect_slug('Will CMU win homecoming', 'will-cmu-win-homecoming-2');
SELECT pg_temp.expect_slug('WILL CMU WIN HOMECOMING!', 'will-cmu-win-homecoming-3');
-- A title that matches a numbered slug's base gets its own number.
SELECT pg_temp.expect_slug('Will CMU win homecoming 2', 'will-cmu-win-homecoming-2-2');
-- Long titles that differ only in words the shortening drops are numbered too.
SELECT pg_temp.expect_slug('Will a fraternity or sorority booth win Overall at Carnival 2026?',
                           'greek-booth-win-overall-carnival-2026');
SELECT pg_temp.expect_slug('Will the fraternity or sorority booth win Overall at Carnival 2026?',
                           'greek-booth-win-overall-carnival-2026-2');
SELECT pg_temp.expect_slug('Will a fraternity or sorority booth win Overall at Carnival 2027?',
                           'greek-booth-win-overall-carnival-2027');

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
CROSS JOIN unnest(ARRAY['private.market_slug_fold(text)', 'private.market_slug_words(text)',
                        'private.market_slug_cut(text)',
                        'private.market_slug_base(text)', 'private.market_slug_reserved(text)',
                        'private.next_market_slug(text)', 'private.assign_market_slug()',
                        'private.guard_market_slug()']) AS functions(fn);
SELECT pg_temp.check_true(
    (SELECT count(*) = 0 FROM markets WHERE slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
    'every slug is lowercase words joined by single hyphens');
ROLLBACK;

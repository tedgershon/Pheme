-- Concise market URLs (#162). Short titles keep the slug they had; longer ones
-- drop question framing and filler words instead of being cut after 60
-- characters, so the detail that tells similar markets apart (a year, an
-- opponent, a threshold, "under" or "over") stays in the URL.
--
-- Every existing market, whatever its status, is given a new slug: the slug
-- approved in #162 for the 20 reviewed titles, and the new rule for the rest,
-- oldest first. Market IDs, bets and notifications are unchanged; notifications
-- and portfolios look the slug up by market ID when they are read. Links that
-- use an old slug stop working.

-- A title in lowercase ASCII: common accented Latin letters lose their
-- accents and "&" reads as "and".
CREATE FUNCTION private.market_slug_fold(p_title text) RETURNS text
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO ''
    AS $$
DECLARE
    v_text text := coalesce(p_title, '');
BEGIN
    v_text := translate(v_text,
        'àáâãäåāăąÀÁÂÃÄÅĀĂĄçćčÇĆČďđĎĐèéêëēėęěÈÉÊËĒĖĘĚğĞìíîïīįıÌÍÎÏĪĮİłŁñńňÑŃŇòóôõöøōőÒÓÔÕÖØŌŐřŘśšşŚŠŞťţŤŢùúûüūůűųÙÚÛÜŪŮŰŲýÿÝŸźżžŹŻŽ',
        'aaaaaaaaaaaaaaaaaaccccccddddeeeeeeeeeeeeeeeeggiiiiiiiiiiiiiillnnnnnnoooooooooooooooorrssssssttttuuuuuuuuuuuuuuuuyyyyzzzzzz');
    v_text := replace(replace(replace(v_text, 'ß', 'ss'), 'æ', 'ae'), 'Æ', 'ae');
    v_text := replace(replace(v_text, 'œ', 'oe'), 'Œ', 'oe');
    RETURN lower(replace(v_text, '&', ' and '));
END;
$$;

-- Folded text as hyphen-separated words: apostrophes join a word ("CMU's" ->
-- "cmus") and any other run of characters that are not ASCII letters or
-- digits is one break. Empty when no letters or digits remain.
CREATE FUNCTION private.market_slug_words(p_text text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
    SELECT btrim(regexp_replace(regexp_replace(coalesce(p_text, ''), '[''’]', '', 'g'),
                                '[^a-z0-9]+', '-', 'g'), '-')
$$;

-- At most 60 characters of a slug, cut after a whole word when there is one;
-- a single longer word is cut at 60.
CREATE FUNCTION private.market_slug_cut(p_slug text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
    SELECT CASE WHEN length(p_slug) <= 60 THEN p_slug
                ELSE coalesce(substring(left(p_slug, 61) FROM '^(.+)-'), left(p_slug, 60)) END
$$;

-- The slug a title starts from, before any number for a repeat.
--
-- A title whose words fit in 45 characters keeps them all, as before #162:
-- "Will CMU win Homecoming?" -> will-cmu-win-homecoming. A longer title is
-- shortened by fixed rules, so the same title always gives the same slug:
--
-- 1. Possessives drop their "'s" except in "men's" and "women's". Drop seed
--    labels on the question's subject or opponent, but keep predicted ranks.
--    Thousands separators go, and round
--    thousands and millions of five or more digits become 30k and 2m. Times
--    become 330pm (with am or pm), 3m30s (minutes and seconds) or 1h05m00s,
--    and "%" becomes "pct".
-- 2. Common phrases get their short forms ("fraternity or sorority" -> greek,
--    "cross country" -> xc, "championship" -> title, "semifinal" -> semi,
--    "more than" -> over, months and weekdays -> three letters), and relative
--    periods such as "this week" are dropped.
-- 3. A leading auxiliary verb ("Will", "Does", "Is"...) and the article after
--    it are dropped, then articles, possessive determiners, linking verbs and
--    short prepositions anywhere. "at" stays in "at least" and "at most".
-- 4. If more than 60 characters remain, the words that tell similar markets
--    apart are kept: numbers and the words beside them (units, events,
--    "Raceday 2027"), negations, comparisons, "and", "or", and the word after
--    "beat", "vs", "against", "over", "under", "before", "after" or "by". The
--    other words are kept from the start of the title while they fit.
--
-- A result over 60 characters is cut after a whole word. The result is empty
-- only when the title has no ASCII letters or digits.
CREATE OR REPLACE FUNCTION private.market_slug_base(p_title text) RETURNS text
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO ''
    AS $$
DECLARE
    v_full text := private.market_slug_words(private.market_slug_fold(p_title));
    v_text text;
    v_previous text;
    v_pair text[];
    v_words text[];
    v_kept text[] := '{}';
    v_word text;
    v_slug text;
    v_budget integer;
    v_open boolean := true;
    v_protected boolean[] := '{}';
    v_index integer;
BEGIN
    IF length(v_full) <= 45 THEN
        RETURN v_full;
    END IF;

    -- 1. Possessives, ranks, numbers, times and percentages.
    v_text := private.market_slug_fold(p_title);
    v_text := regexp_replace(v_text, '\m(wo)?men[''’]s\M', '\1mens', 'g');
    v_text := regexp_replace(v_text, '[''’]s\M', '', 'g');
    -- "Will No. 6 CMU beat #3 Ithaca?" names teams. "Finish No. 2"
    -- describes the outcome; only the rank marker is incidental there.
    v_text := regexp_replace(v_text, '^(\s*(?:(?:will|can|does|did|would|could)\s+)?)(?:no\.\s*|#)\d+\s+(?=[a-z])', '\1');
    v_text := regexp_replace(v_text, '(\m(?:beat|beats|defeat|defeats|face|faces|against|versus|vs)\s+)(?:no\.\s*|#)\d+\s+(?=[a-z])', '\1', 'g');
    v_text := regexp_replace(v_text, '\mno\.\s*(?=\d)', '', 'g');
    LOOP
        v_previous := v_text;
        v_text := regexp_replace(v_text, '(\d),(\d{3})\M', '\1\2', 'g');
        EXIT WHEN v_text = v_previous;
    END LOOP;
    v_text := regexp_replace(v_text, '\m(\d+)000000\M', '\1m', 'g');
    v_text := regexp_replace(v_text, '\m(\d{2,})000\M', '\1k', 'g');
    v_text := regexp_replace(v_text, '\m(\d{1,2}):(\d{2})\s*([ap])\.?m\M\.?', '\1\2\3m', 'g');
    v_text := regexp_replace(v_text, '\m(\d{1,2}):(\d{2}):(\d{2})(\.\d+)?', '\1h\2m\3\4s', 'g');
    v_text := regexp_replace(v_text, '\m(\d{1,2}):(\d{2})(\.\d+)?', '\1m\2\3s', 'g');
    v_text := replace(v_text, '%', ' pct ');

    -- 2. Short forms, matched on whole words between hyphens.
    v_text := '-' || private.market_slug_words(v_text) || '-';
    v_text := regexp_replace(v_text, '-march-(\d)', '-mar-\1', 'g');
    FOREACH v_pair SLICE 1 IN ARRAY ARRAY[
        ['fraternity-or-sorority', 'greek'], ['sorority-or-fraternity', 'greek'],
        ['fraternities-and-sororities', 'greek'], ['fraternities-or-sororities', 'greek'],
        ['carnegie-mellon-university', 'cmu'], ['carnegie-mellon', 'cmu'],
        ['cross-country', 'xc'], ['championship', 'title'], ['champion', 'champ'],
        ['champions', 'champs'], ['semi-finals', 'semis'], ['semi-final', 'semi'],
        ['semifinals', 'semis'], ['semifinal', 'semi'],
        ['more-than', 'over'], ['greater-than', 'over'], ['less-than', 'under'],
        ['fewer-than', 'under'], ['versus', 'vs'], ['percent', 'pct'],
        ['january', 'jan'], ['february', 'feb'], ['april', 'apr'], ['august', 'aug'],
        ['september', 'sep'], ['october', 'oct'], ['november', 'nov'], ['december', 'dec'],
        ['monday', 'mon'], ['tuesday', 'tue'], ['wednesday', 'wed'], ['thursday', 'thu'],
        ['friday', 'fri'], ['saturday', 'sat'], ['sunday', 'sun'],
        ['this-week', ''], ['this-weekend', ''], ['this-month', ''], ['this-year', ''],
        ['this-season', ''], ['this-semester', '']]
    LOOP
        -- Repeat so that adjacent matches, which share a hyphen, are all found.
        WHILE position('-' || v_pair[1] || '-' IN v_text) > 0 LOOP
            v_text := replace(v_text, '-' || v_pair[1] || '-', '-' || v_pair[2] || '-');
        END LOOP;
    END LOOP;
    v_words := array_remove(string_to_array(v_text, '-'), '');

    -- 3. Question framing and filler.
    IF cardinality(v_words) > 1 AND v_words[1] = ANY (ARRAY[
            'will', 'would', 'does', 'do', 'did', 'is', 'are', 'was', 'were', 'can', 'could',
            'should', 'has', 'have', 'had', 'shall', 'might']) THEN
        v_words := v_words[2:];
        IF cardinality(v_words) > 1 AND v_words[1] = ANY (ARRAY['the', 'a', 'an']) THEN
            v_words := v_words[2:];
        END IF;
    END IF;
    FOR v_index IN 1 .. cardinality(v_words) LOOP
        v_word := v_words[v_index];
        IF v_word <> ALL (ARRAY[
                'the', 'a', 'an', 'its', 'their', 'his', 'her', 'our', 'your', 'this', 'that',
                'these', 'those', 'it', 'of', 'at', 'in', 'on', 'to', 'for', 'with', 'from',
                'into', 'be', 'been', 'is', 'are', 'was', 'were', 'has', 'have', 'had', 'do',
                'does', 'did', 'will', 'would'])
           OR (v_word = 'at' AND v_words[v_index + 1] IN ('least', 'most')) THEN
            v_kept := v_kept || v_word;
        END IF;
    END LOOP;
    IF cardinality(v_kept) > 0 THEN
        v_words := v_kept;
    END IF;
    v_slug := array_to_string(v_words, '-');
    IF length(v_slug) <= 60 THEN
        RETURN v_slug;
    END IF;

    -- 4. Keep the distinguishing words, then the others that fit, in order.
    FOR v_index IN 1 .. cardinality(v_words) LOOP
        v_protected := v_protected || (
            v_words[v_index] ~ '\d'
            OR coalesce(v_words[v_index - 1] ~ '\d', false)
            OR coalesce(v_words[v_index + 1] ~ '\d', false)
            OR v_words[v_index] = ANY (ARRAY[
                'not', 'no', 'never', 'without', 'none', 'nobody', 'fail', 'fails', 'lose',
                'loses', 'over', 'under', 'above', 'below', 'before', 'after', 'by', 'until',
                'than', 'vs', 'more', 'less', 'fewer', 'most', 'least', 'top', 'first', 'last',
                'beat', 'beats', 'against', 'and', 'or'])
            OR coalesce(v_words[v_index - 1] = ANY (ARRAY[
                'beat', 'beats', 'defeat', 'defeats', 'vs', 'against', 'over', 'under', 'above',
                'below', 'before', 'after', 'by', 'until', 'than']), false));
    END LOOP;
    -- Each kept word costs its length plus a hyphen; the last needs none.
    v_budget := 61;
    FOR v_index IN 1 .. cardinality(v_words) LOOP
        IF v_protected[v_index] THEN
            v_budget := v_budget - length(v_words[v_index]) - 1;
        END IF;
    END LOOP;
    v_kept := '{}';
    FOR v_index IN 1 .. cardinality(v_words) LOOP
        IF v_protected[v_index] THEN
            v_kept := v_kept || v_words[v_index];
        ELSIF v_open AND length(v_words[v_index]) + 1 <= v_budget THEN
            v_kept := v_kept || v_words[v_index];
            v_budget := v_budget - length(v_words[v_index]) - 1;
        ELSE
            v_open := false;
        END IF;
    END LOOP;
    IF cardinality(v_kept) = 0 THEN
        RETURN private.market_slug_cut(v_slug);
    END IF;
    RETURN private.market_slug_cut(array_to_string(v_kept, '-'));
END;
$$;

ALTER FUNCTION private.market_slug_fold(text) OWNER TO postgres;
ALTER FUNCTION private.market_slug_words(text) OWNER TO postgres;
ALTER FUNCTION private.market_slug_cut(text) OWNER TO postgres;
REVOKE ALL ON FUNCTION private.market_slug_fold(text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.market_slug_words(text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.market_slug_cut(text) FROM PUBLIC, anon, authenticated, service_role;

-- Reassign every market's slug. The guard that fixes slugs after creation is
-- off only inside this migration's transaction.
ALTER TABLE public.markets DISABLE TRIGGER guard_market_slug;

-- NULL occupies no URL and the unique constraint permits multiple NULLs.
-- Restore NOT NULL before releasing the transaction's table lock.
ALTER TABLE public.markets ALTER COLUMN slug DROP NOT NULL;
UPDATE public.markets SET slug = NULL;

-- The slugs approved in #162, matched on the title's words so that apostrophe
-- and dash variants match. When a title is repeated, its oldest market gets
-- the slug and the others follow the rule below.
WITH approved (title, slug) AS (VALUES
    ('Will AB''s Carnival 2027 concert headliner have a Billboard Hot 100 top-10 hit?', 'ab-carnival-2027-headliner-hot-100-top-10'),
    ('Will a self-driving Robobuggy roll the course in under 3:30 at Raceday 2027?', 'robobuggy-under-3m30s-raceday-2027'),
    ('Will a robot make it through all 14 gates of the Mobot slalom outside Wean?', 'mobot-slalom-clear-all-14-gates'),
    ('Will No. 6 CMU volleyball beat Batten in Wednesday''s national quarterfinal?', 'cmu-volleyball-beat-batten-national-quarterfinal'),
    ('Will CMU volleyball win the national championship in Pittsburgh this week?', 'cmu-volleyball-win-national-title-pittsburgh'),
    ('Will Apex, fastest at Mini Raceday, make the men''s final at Raceday 2027?', 'apex-make-mens-final-raceday-2027'),
    ('Will CMU men''s soccer beat SUNY Cortland in Friday''s national semifinal?', 'cmu-mens-soccer-beat-cortland-national-semi'),
    ('Will CMU''s December hazing report name a new fraternity or sorority?', 'cmu-dec-hazing-report-name-new-greek-chapter'),
    ('Will a fraternity or sorority booth win Overall at Carnival 2026?', 'greek-booth-win-overall-carnival-2026'),
    ('Will a fraternity or sorority booth win Overall at Carnival 2027?', 'greek-booth-win-overall-carnival-2027'),
    ('Will CMU men''s soccer beat Bowdoin to reach its first Final Four?', 'cmu-mens-soccer-beat-bowdoin-first-final-four'),
    ('Will the All Gender Buggy record of 2:25.62 fall at Raceday 2027?', 'all-gender-buggy-record-fall-raceday-2027'),
    ('Will CMU men''s cross country crack the top 15 at NCAA nationals?', 'cmu-mens-xc-top-15-ncaa-nationals'),
    ('Will SigEp repeat as fraternity Booth champion at Carnival 2027?', 'sigep-repeat-fraternity-booth-champ-2027'),
    ('Will the Greek Quad start housing non-Greek students in 2028–29?', 'greek-quad-house-non-greek-students-2028-29'),
    ('Will CMU women''s cross country finish top 10 at NCAA nationals?', 'cmu-womens-xc-top-10-ncaa-nationals'),
    ('Will No. 6 CMU volleyball beat No. 3 Ithaca on its home court?', 'cmu-volleyball-beat-ithaca'),
    ('Will Greek Sing raise $30,000 for Cancer Bridges this spring?', 'greek-sing-raise-30k-for-cancer-bridges-spring'),
    ('Will TartanHacks 2027 top last year''s 242 submitted projects?', 'tartanhacks-2027-over-242-projects'),
    ('Will Delta Gamma take first place at this fall''s Greek Sing?', 'delta-gamma-win-fall-greek-sing')
), matched AS (
    SELECT DISTINCT ON (approved.slug) market.id, approved.slug
    FROM approved
    JOIN public.markets AS market
        ON private.market_slug_words(private.market_slug_fold(market.title))
         = private.market_slug_words(private.market_slug_fold(approved.title))
    ORDER BY approved.slug, market.created_at, market.id
)
UPDATE public.markets AS market SET slug = matched.slug
FROM matched WHERE market.id = matched.id;

-- Every other market, oldest first, so the earliest market with a slug keeps
-- it unnumbered. A slug taken by an approved market gets the next number.
DO $$
DECLARE
    v_market record;
BEGIN
    FOR v_market IN SELECT id, title FROM public.markets
                    WHERE slug IS NULL ORDER BY created_at, id LOOP
        UPDATE public.markets SET slug = private.next_market_slug(v_market.title)
        WHERE id = v_market.id;
    END LOOP;
END;
$$;

ALTER TABLE public.markets ALTER COLUMN slug SET NOT NULL;
ALTER TABLE public.markets ENABLE TRIGGER guard_market_slug;

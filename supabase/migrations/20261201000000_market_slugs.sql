-- Readable market URLs (#138): /markets/<slug> instead of /markets/<uuid>.
--
-- Every market gets a unique slug from its title when it is inserted, and
-- existing markets are backfilled oldest first. The slug never changes, so a
-- title edited during review keeps the links already shared. Titles that
-- produce the same slug are numbered from -2, and titles with no letters or
-- digits use "market". Slugs never take a segment that /markets already uses
-- for something else: the create form, the All filter, a topic filter or a
-- market UUID (the legacy link form, which redirects to the slug).

ALTER TABLE public.markets
    ADD COLUMN slug text,
    -- Added before the backfill so its lookups use the index.
    ADD CONSTRAINT markets_slug_key UNIQUE (slug);

-- The lowercase, hyphen-separated words of a title, at most 60 characters and
-- cut at a word break when there is one. Common accented Latin letters lose
-- their accents, apostrophes join a word ("CMU's" -> "cmus") and "&" reads as
-- "and". Empty when the title has no ASCII letters or digits.
CREATE FUNCTION private.market_slug_base(p_title text) RETURNS text
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO ''
    AS $$
DECLARE
    v_slug text := coalesce(p_title, '');
BEGIN
    v_slug := translate(v_slug,
        'àáâãäåāăąÀÁÂÃÄÅĀĂĄçćčÇĆČďđĎĐèéêëēėęěÈÉÊËĒĖĘĚğĞìíîïīįıÌÍÎÏĪĮİłŁñńňÑŃŇòóôõöøōőÒÓÔÕÖØŌŐřŘśšşŚŠŞťţŤŢùúûüūůűųÙÚÛÜŪŮŰŲýÿÝŸźżžŹŻŽ',
        'aaaaaaaaaaaaaaaaaaccccccddddeeeeeeeeeeeeeeeeggiiiiiiiiiiiiiillnnnnnnoooooooooooooooorrssssssttttuuuuuuuuuuuuuuuuyyyyzzzzzz');
    v_slug := replace(replace(replace(v_slug, 'ß', 'ss'), 'æ', 'ae'), 'Æ', 'ae');
    v_slug := replace(replace(v_slug, 'œ', 'oe'), 'Œ', 'oe');
    v_slug := lower(replace(v_slug, '&', ' and '));
    v_slug := regexp_replace(v_slug, '[''’]', '', 'g');
    v_slug := btrim(regexp_replace(v_slug, '[^a-z0-9]+', '-', 'g'), '-');
    IF length(v_slug) > 60 THEN
        -- Keep the whole words that fit; a single long word is cut at 60.
        v_slug := coalesce(substring(left(v_slug, 61) FROM '^(.+)-'), left(v_slug, 60));
    END IF;
    RETURN v_slug;
END;
$$;

-- Segments that /markets/<segment> already routes elsewhere (see
-- frontend/src/lib/filter-paths.ts): the create form, the explicit All filter,
-- each topic filter, and a market UUID. Topics use the categories in
-- markets_categories_check, lowercased with spaces as hyphens. Add the slug of
-- any new category here in the same migration that adds the category.
CREATE FUNCTION private.market_slug_reserved(p_slug text) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
    SELECT p_slug = ANY (ARRAY[
            'create', 'all',
            'buggy', 'academics', 'greek-life', 'sports', 'carnival', 'clubs', 'events', 'dining'])
        OR p_slug ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
$$;

-- The first free slug for a title: its base, then base-2, base-3 and so on.
-- Callers that share a base wait for one another's transactions, so concurrent
-- inserts of one title see each other's slugs; the unique constraint is the
-- backstop.
CREATE FUNCTION private.next_market_slug(p_title text) RETURNS text
    LANGUAGE plpgsql VOLATILE
    SET search_path TO ''
    AS $$
DECLARE
    v_base text := coalesce(nullif(private.market_slug_base(p_title), ''), 'market');
    v_slug text := v_base;
    v_number integer := 1;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended('public.markets.slug:' || v_base, 0));
    WHILE private.market_slug_reserved(v_slug)
          OR EXISTS (SELECT 1 FROM public.markets WHERE slug = v_slug) LOOP
        v_number := v_number + 1;
        v_slug := v_base || '-' || v_number;
    END LOOP;
    RETURN v_slug;
END;
$$;

-- Oldest first, so the earliest market with a title keeps the unnumbered slug.
DO $$
DECLARE
    v_market record;
BEGIN
    FOR v_market IN SELECT id, title FROM public.markets ORDER BY created_at, id LOOP
        UPDATE public.markets SET slug = private.next_market_slug(v_market.title)
        WHERE id = v_market.id;
    END LOOP;
END;
$$;

ALTER TABLE public.markets
    ALTER COLUMN slug SET NOT NULL,
    ADD CONSTRAINT markets_slug_check CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$');

-- Every insert gets its slug from the title; a slug supplied by the writer is
-- replaced. Definer rights let the uniqueness check see every market whatever
-- the inserting role's row visibility.
CREATE FUNCTION private.assign_market_slug() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
    NEW.slug := private.next_market_slug(NEW.title);
    RETURN NEW;
END;
$$;

-- No API role can update the column; this also stops the database owner from
-- breaking links by accident.
CREATE FUNCTION private.guard_market_slug() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
BEGIN
    RAISE EXCEPTION 'Market slug is fixed after creation.';
END;
$$;

CREATE TRIGGER assign_market_slug BEFORE INSERT ON public.markets
    FOR EACH ROW EXECUTE FUNCTION private.assign_market_slug();
CREATE TRIGGER guard_market_slug BEFORE UPDATE OF slug ON public.markets
    FOR EACH ROW WHEN (OLD.slug IS DISTINCT FROM NEW.slug)
    EXECUTE FUNCTION private.guard_market_slug();

ALTER FUNCTION private.market_slug_base(text) OWNER TO postgres;
ALTER FUNCTION private.market_slug_reserved(text) OWNER TO postgres;
ALTER FUNCTION private.next_market_slug(text) OWNER TO postgres;
ALTER FUNCTION private.assign_market_slug() OWNER TO postgres;
ALTER FUNCTION private.guard_market_slug() OWNER TO postgres;

REVOKE ALL ON FUNCTION private.market_slug_base(text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.market_slug_reserved(text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.next_market_slug(text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.assign_market_slug() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.guard_market_slug() FROM PUBLIC, anon, authenticated, service_role;

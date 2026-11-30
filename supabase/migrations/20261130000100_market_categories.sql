-- A market has one or more categories from a fixed list. "All" replaces
-- "General": it is the default, means no specific topic and is never combined
-- with another category. The API holds the same list as MARKET_CATEGORIES in
-- backend/schemas/market.py.
--
-- Existing values are checked and moved into the new column:
--   * a value that differs from a listed category only in letter case or extra
--     whitespace takes the listed spelling;
--   * every other value, including "General", becomes "All".
-- Each changed value is reported as a warning with its number of markets.
--
-- To preview the affected rows before applying this file:
--   SELECT category, count(*) FROM public.markets
--   WHERE category NOT IN ('All', 'Academics', 'Campus Life',
--                          'Sports & Clubs', 'Tech', 'Politics')
--   GROUP BY category ORDER BY category;
--
-- "category" remains as a read-only column holding the first category, for
-- existing readers. Writers set "categories".

ALTER TABLE public.markets ADD COLUMN categories text[];

DO $$
DECLARE
    v_listed constant text[] := ARRAY[
        'All', 'Academics', 'Campus Life', 'Sports & Clubs', 'Tech', 'Politics'
    ];
    v_old record;
BEGIN
    FOR v_old IN
        SELECT m.category AS old_value,
               coalesce(l.name, 'All') AS new_value,
               count(*) AS markets
        FROM public.markets AS m
        LEFT JOIN unnest(v_listed) AS l(name)
          ON lower(l.name) = lower(btrim(regexp_replace(m.category, '\s+', ' ', 'g')))
        GROUP BY m.category, l.name
        ORDER BY m.category
    LOOP
        IF v_old.old_value <> v_old.new_value THEN
            RAISE WARNING 'Market category % becomes % on % market(s)',
                quote_literal(v_old.old_value), quote_literal(v_old.new_value), v_old.markets;
        END IF;
        UPDATE public.markets SET categories = ARRAY[v_old.new_value]
        WHERE category = v_old.old_value;
    END LOOP;
END;
$$;

ALTER TABLE public.markets DROP COLUMN category;

ALTER TABLE public.markets
    ALTER COLUMN categories SET DEFAULT ARRAY['All'],
    ALTER COLUMN categories SET NOT NULL,
    -- Never null: the check below requires at least one category.
    ADD COLUMN category text GENERATED ALWAYS AS (categories[1]) STORED,
    ADD CONSTRAINT markets_categories_check CHECK (
        cardinality(categories) >= 1
        AND array_ndims(categories) = 1
        AND array_lower(categories, 1) = 1
        AND categories <@ ARRAY[
            'All', 'Academics', 'Campus Life', 'Sports & Clubs', 'Tech', 'Politics'
        ]
        -- "All" stands alone.
        AND (cardinality(categories) = 1 OR array_position(categories, 'All') IS NULL)
        -- No category repeats.
        AND cardinality(array_positions(categories, 'Academics')) <= 1
        AND cardinality(array_positions(categories, 'Campus Life')) <= 1
        AND cardinality(array_positions(categories, 'Sports & Clubs')) <= 1
        AND cardinality(array_positions(categories, 'Tech')) <= 1
        AND cardinality(array_positions(categories, 'Politics')) <= 1
    );

-- Review edits now replace the category list.
CREATE OR REPLACE FUNCTION public.review_market(
    p_market_id uuid, p_admin_id uuid, p_action text,
    p_notes text DEFAULT NULL, p_edits jsonb DEFAULT '{}'::jsonb
) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO public, pg_temp
    AS $$
DECLARE
    v_market markets%ROWTYPE;
    v_now timestamptz;
    v_close_at timestamptz;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM profiles WHERE id = p_admin_id AND role IN ('admin', 'super_admin')) THEN
        RAISE EXCEPTION 'Only admins can review markets';
    END IF;
    IF p_action IS NULL OR p_action NOT IN ('approve', 'deny') THEN
        RAISE EXCEPTION 'Invalid market review action';
    END IF;
    IF p_action = 'deny' AND nullif(btrim(p_notes), '') IS NULL THEN
        RAISE EXCEPTION 'Notes are required when denying a market';
    END IF;
    IF jsonb_typeof(p_edits) IS DISTINCT FROM 'object'
       OR p_edits - ARRAY['title', 'description', 'resolution_criteria', 'close_at', 'categories', 'link'] <> '{}'::jsonb THEN
        RAISE EXCEPTION 'Invalid market review edits';
    END IF;

    SELECT * INTO v_market FROM markets WHERE id = p_market_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Market not found'; END IF;
    IF v_market.status <> 'pending_review' THEN RAISE EXCEPTION 'Market is not pending review'; END IF;

    v_now := clock_timestamp();
    v_close_at := coalesce((p_edits->>'close_at')::timestamptz, v_market.close_at);
    IF v_market.close_at <= v_now OR v_close_at <= v_now THEN
        RAISE EXCEPTION 'Market close date has passed';
    END IF;

    UPDATE markets SET
        title = coalesce(p_edits->>'title', title),
        description = coalesce(p_edits->>'description', description),
        resolution_criteria = coalesce(p_edits->>'resolution_criteria', resolution_criteria),
        close_at = v_close_at,
        categories = CASE WHEN p_edits ? 'categories'
            THEN ARRAY(SELECT jsonb_array_elements_text(p_edits->'categories'))
            ELSE categories END,
        link = coalesce(p_edits->>'link', link),
        status = CASE WHEN p_action = 'approve' THEN 'open' ELSE 'denied' END,
        reviewed_by = p_admin_id,
        review_date = v_now,
        review_notes = CASE WHEN p_action = 'deny' THEN btrim(p_notes) ELSE p_notes END
    WHERE id = p_market_id
    RETURNING * INTO v_market;

    RETURN to_jsonb(v_market);
END;
$$;

-- The admin notification names every category.
CREATE OR REPLACE FUNCTION "public"."notify_admins_market_submitted"("p_market_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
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

  SELECT COALESCE(display_name, andrew_id, 'Unknown') INTO creator_name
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

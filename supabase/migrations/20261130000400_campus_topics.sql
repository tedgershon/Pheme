ALTER TABLE public.markets DROP CONSTRAINT markets_categories_check;

-- Keep the topics shared by both lists. All represents an empty selection.
UPDATE public.markets
SET categories = CASE WHEN 'Academics' = ANY(categories)
    THEN ARRAY['Academics'] ELSE ARRAY['All'] END
WHERE NOT categories <@ ARRAY['All', 'Academics'];

ALTER TABLE public.markets ADD CONSTRAINT markets_categories_check CHECK (
    cardinality(categories) >= 1
    AND array_ndims(categories) = 1
    AND array_lower(categories, 1) = 1
    AND categories <@ ARRAY[
        'All', 'Buggy', 'Academics', 'Greek Life', 'Sports', 'Carnival', 'Clubs', 'Events', 'Dining'
    ]
    AND (cardinality(categories) = 1 OR array_position(categories, 'All') IS NULL)
    AND cardinality(array_positions(categories, 'Buggy')) <= 1
    AND cardinality(array_positions(categories, 'Academics')) <= 1
    AND cardinality(array_positions(categories, 'Greek Life')) <= 1
    AND cardinality(array_positions(categories, 'Sports')) <= 1
    AND cardinality(array_positions(categories, 'Carnival')) <= 1
    AND cardinality(array_positions(categories, 'Clubs')) <= 1
    AND cardinality(array_positions(categories, 'Events')) <= 1
    AND cardinality(array_positions(categories, 'Dining')) <= 1
);

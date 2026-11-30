-- CMU campus names for the reward tiers. Rows are renamed in place by track and
-- tier, so every badge keeps its ID, threshold, color and description, and
-- badges users have already earned or equipped show the new names. Track keys
-- and the award rules in check_and_award_badges are unchanged. Notifications
-- already sent keep the name they were sent with.
DO $$
DECLARE
    v_renamed integer;
BEGIN
    UPDATE public.badge_definitions AS b
    SET name = v.name
    FROM (VALUES
        ('steel_baron', 1, 'Mill Apprentice'),
        ('steel_baron', 2, 'Steelworker'),
        ('steel_baron', 3, 'Mill Foreman'),
        ('steel_baron', 4, 'Mill Owner'),
        ('steel_baron', 5, 'Andrew Carnegie'),
        ('oracle', 1, 'Lucky Guess'),
        ('oracle', 2, 'Sharp Eye'),
        ('oracle', 3, 'Fortune Teller'),
        ('oracle', 4, 'Clairvoyant'),
        ('oracle', 5, 'Kenneth C. Griffin'),
        ('architect', 1, 'Market Maker'),
        ('architect', 2, 'Fence Painter'),
        ('architect', 3, 'Booth Builder'),
        ('architect', 4, 'Trend Setter'),
        ('architect', 5, 'Market Maven'),
        ('degen', 1, 'Casual Better'),
        ('degen', 2, 'Regular'),
        ('degen', 3, 'Enthusiast'),
        ('degen', 4, 'Addicted'),
        ('degen', 5, 'Degen'),
        ('whale', 1, 'Small Fish'),
        ('whale', 2, 'Koi'),
        ('whale', 3, 'Dolphin'),
        ('whale', 4, 'Orca'),
        ('whale', 5, 'Donner Whale')
    ) AS v(track, tier, name)
    WHERE b.track = v.track AND b.tier = v.tier;

    GET DIAGNOSTICS v_renamed = ROW_COUNT;
    IF v_renamed <> 25 THEN
        RAISE EXCEPTION 'Expected to rename 25 badge definitions, found %', v_renamed;
    END IF;
END;
$$;

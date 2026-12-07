-- Run against the initialized dataset; verify derived values and idempotence.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.items WHERE is_craftable)
       OR NOT EXISTS (SELECT 1 FROM public.items WHERE is_crystal)
       OR NOT EXISTS (SELECT 1 FROM public.items WHERE NOT is_craftable AND NOT is_crystal) THEN
        RAISE EXCEPTION 'Expected all three item classifications in dataset';
    END IF;
    IF EXISTS (
        SELECT 1 FROM public.items i
        WHERE i.is_craftable IS DISTINCT FROM EXISTS (SELECT 1 FROM public.recipes r WHERE r.item_id = i.id)
           OR i.is_crystal IS DISTINCT FROM EXISTS (SELECT 1 FROM public.item_tree t WHERE t.child_item_id = i.id AND t.type = 'crystal')
    ) THEN
        RAISE EXCEPTION 'Classification does not match source data';
    END IF;
    IF (SELECT count(*) FROM public.crafts) <> (SELECT count(*) FROM public.recipes) THEN
        RAISE EXCEPTION 'Crafts view does not match recipes';
    END IF;
END $$;

-- Report compatibility risks without changing authoritative IDs or levels.
SELECT count(*) AS noncontract_item_ids FROM public.items WHERE id !~ '^[0-9a-z]{11}$';
SELECT count(*) AS noncontract_recipe_ids FROM public.recipes WHERE id !~ '^[0-9a-z]{11}$';
SELECT count(*) AS missing_recipe_levels FROM public.recipes WHERE level IS NULL;
SELECT count(*) AS out_of_range_pieces FROM public.recipes WHERE pieces NOT BETWEEN 1 AND 999;
SELECT count(*) AS out_of_range_quantities FROM public.item_tree WHERE quantity NOT BETWEEN 1 AND 999;

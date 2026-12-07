-- Recompute derived classification after all seed data has been loaded.
-- Run as one transaction: a failed validation must not publish partial results.
BEGIN;

UPDATE public.items AS i
SET is_craftable = EXISTS (SELECT 1 FROM public.recipes r WHERE r.item_id = i.id),
    is_crystal = EXISTS (
        SELECT 1 FROM public.item_tree t WHERE t.child_item_id = i.id AND t.type = 'crystal'
    )
WHERE (i.is_craftable, i.is_crystal) IS DISTINCT FROM (
    EXISTS (SELECT 1 FROM public.recipes r WHERE r.item_id = i.id),
    EXISTS (SELECT 1 FROM public.item_tree t WHERE t.child_item_id = i.id AND t.type = 'crystal')
);

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.items WHERE is_craftable AND is_crystal) THEN
        RAISE EXCEPTION 'Item cannot be both craftable and crystal';
    END IF;
    IF EXISTS (
        SELECT 1 FROM public.item_tree t JOIN public.items i ON i.id = t.child_item_id
        WHERE t.type NOT IN ('material', 'crystal')
           OR (t.type = 'crystal') IS DISTINCT FROM i.is_crystal
    ) THEN
        RAISE EXCEPTION 'Material usage conflicts with item classification';
    END IF;
    IF EXISTS (
        SELECT 1 FROM public.item_tree t JOIN public.recipes r ON r.id = t.recipe_id
        WHERE t.parent_item_id <> r.item_id
    ) THEN
        RAISE EXCEPTION 'Material parent does not match recipe output';
    END IF;
END $$;

REFRESH MATERIALIZED VIEW public.crafts;
COMMIT;

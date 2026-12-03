-- Apply once to an already initialized PostgreSQL volume.
-- Run in a transaction; abort if the dataset violates the agreed API contract.
BEGIN;
ALTER TABLE public.items ADD COLUMN IF NOT EXISTS is_craftable boolean NOT NULL DEFAULT false;
ALTER TABLE public.items ADD COLUMN IF NOT EXISTS is_crystal boolean NOT NULL DEFAULT false;
ALTER TABLE public.recipes DROP CONSTRAINT IF EXISTS recipes_unique;

UPDATE public.items AS item
SET is_craftable = EXISTS (SELECT 1 FROM public.recipes AS recipe WHERE recipe.item_id = item.id),
    is_crystal = EXISTS (
      SELECT 1 FROM public.item_tree AS usage
      WHERE usage.child_item_id = item.id AND usage.type = 'crystal'
    );

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.items WHERE is_craftable AND is_crystal) THEN
    RAISE EXCEPTION 'Items cannot be both craftable and crystal';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.item_tree AS usage
    JOIN public.items AS item ON item.id = usage.child_item_id
    WHERE (usage.type = 'crystal') <> item.is_crystal
       OR usage.type NOT IN ('material', 'crystal')
  ) THEN
    RAISE EXCEPTION 'Inconsistent material/crystal usage in item_tree';
  END IF;
END $$;

ALTER TABLE public.items
  ADD CONSTRAINT items_classification_exclusive CHECK (NOT (is_craftable AND is_crystal));
COMMIT;

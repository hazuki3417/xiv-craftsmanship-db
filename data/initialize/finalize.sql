-- Full dataset import must complete before item classification is authoritative.
-- 'isCraftable' is based on recipe existence; 'isCrystal' on crystal usage.
UPDATE public.items AS item
SET is_craftable = EXISTS (SELECT 1 FROM public.recipes AS recipe WHERE recipe.item_id = item.id),
    is_crystal = EXISTS (
      SELECT 1 FROM public.item_tree AS usage
      WHERE usage.child_item_id = item.id AND usage.type = 'crystal'
    );

-- Fail on contradictory data instead of emitting invalid API classifications.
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

REFRESH MATERIALIZED VIEW public.crafts;

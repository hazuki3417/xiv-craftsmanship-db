-- Test an initialized schema with both terminal ingredients and crafted materials.
INSERT INTO public.items (id, name, level) VALUES
  ('root-item', 'Root Item', NULL),
  ('part-item', 'Crafted Part', NULL),
  ('leaf-item', 'Raw Material', NULL),
  ('fire-crystal', 'Fire Crystal', NULL);

INSERT INTO public.recipes (id, item_id, level, pieces, job) VALUES
  ('recipe-root', 'root-item', 1, 2, 'Carpenter'),
  ('recipe-part-a', 'part-item', 1, 3, 'Carpenter'),
  ('recipe-part-b', 'part-item', 1, 1, 'Carpenter');

INSERT INTO public.item_tree (id, recipe_id, parent_item_id, child_item_id, quantity, type) VALUES
  ('a', 'recipe-root', 'root-item', 'part-item', 3, 'material'),
  ('b', 'recipe-root', 'root-item', 'fire-crystal', 4, 'crystal'),
  ('c', 'recipe-part-a', 'part-item', 'leaf-item', 2, 'material'),
  ('d', 'recipe-part-b', 'part-item', 'leaf-item', 1, 'material');

\ir ../data/initialize/finalize.sql

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.items
    WHERE id = 'root-item' AND is_craftable AND NOT is_crystal
  ) THEN RAISE EXCEPTION 'root craftability missing'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.items
    WHERE id = 'part-item' AND is_craftable AND NOT is_crystal
  ) THEN RAISE EXCEPTION 'intermediate craftability missing'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.items
    WHERE id = 'leaf-item' AND NOT is_craftable AND NOT is_crystal
  ) THEN RAISE EXCEPTION 'leaf classification incorrect'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.items
    WHERE id = 'fire-crystal' AND NOT is_craftable AND is_crystal
  ) THEN RAISE EXCEPTION 'crystal classification incorrect'; END IF;
  IF (SELECT count(*) FROM public.crafts WHERE item_id = 'part-item') <> 2 THEN
    RAISE EXCEPTION 'same item/job must preserve both recipe IDs';
  END IF;
END $$;

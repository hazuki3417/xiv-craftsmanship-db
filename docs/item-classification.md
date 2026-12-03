# Item classification for the frontend recipe contract

The frontend expects **required** booleans on every recursively nested material:
`isCraftable` and `isCrystal`. They are stored in `public.items` and are
computed only from authoritative full-dataset tables, **never from a request
or a material's number of candidate recipes**.

- `items.is_craftable`: existence of a `recipes.item_id`.
- `items.is_crystal`: existence of a `item_tree.child_item_id` whose
  usage `type = 'crystal'`.
- Every use of an item must agree with its global classification.
  Crystal items may not have a recipe. Contradictory source datasets **abort**
  finalization and migration instead of being silently reclassified.

On a clean DB, `data/init.sh` runs `data/initialize/finalize.sql` after all
seeders and refreshes the `crafts` materialized view. For an existing database
run `data/migrations/20261203_item_classification.sql` once and check errors
**before deploying the new API**. Avoid mixing new API and old DB versions.

Incremental scraping/import writes must be followed by the same authoritative
full-dataset classification refresh before serving traffic; partial imports
are not complete classification snapshots. Existing persisted DB volumes are
not automatically migrated by the PostgreSQL first-initialization hook.

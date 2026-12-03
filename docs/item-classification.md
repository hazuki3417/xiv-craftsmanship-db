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

The recipe batch importer now runs in a transaction and reconciles both flags
and refreshes the `crafts` materialized view before committing. Failed batches
roll back. If importing data by means other than this importer, run the full
reconciliation in `finalize.sql` before serving API requests. Existing persisted DB volumes are
not automatically migrated by the PostgreSQL first-initialization hook.

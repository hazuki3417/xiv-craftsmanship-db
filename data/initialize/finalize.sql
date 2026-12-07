-- Reconcile all derived attributes and search data atomically.
BEGIN;
SELECT public.finalize_catalog();
COMMIT;

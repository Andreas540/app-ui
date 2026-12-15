-- db/99_order_page_per_branch.sql
-- Branch model step 3: each branch can have its own public order page (own link,
-- settings and product list). Andreas chose "own link per branch" on 2026-12-15.
--
-- Both tables already carry branch_id on every row (db/92-94). What made them one
-- per account is their keys: order_page_config is keyed on tenant_id, and
-- order_page_products on (tenant_id, product_id). This adds the per-branch keys the
-- new code uses (ON CONFLICT (branch_id) / (branch_id, product_id)).
--
-- Additive: the old per-account keys stay. With one branch per account both hold,
-- so the code live today keeps working after this runs. The old keys are dropped
-- in the pass before a second branch exists (with per-branch order numbering).
--
-- Safe to re-run. One transaction: if anything fails, nothing changes.

BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'order_page_config_branch_key') THEN
    ALTER TABLE order_page_config ADD CONSTRAINT order_page_config_branch_key UNIQUE (branch_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'order_page_products_branch_product_key') THEN
    ALTER TABLE order_page_products ADD CONSTRAINT order_page_products_branch_product_key UNIQUE (branch_id, product_id);
  END IF;
END $$;

COMMIT;

-- Check after running: both keys exist, and every row still has a branch.
--   SELECT
--     (SELECT count(*) FROM pg_constraint WHERE conname IN
--         ('order_page_config_branch_key', 'order_page_products_branch_product_key')) AS new_keys,
--     (SELECT count(*) FROM order_page_config   WHERE branch_id IS NULL) AS config_without_branch,
--     (SELECT count(*) FROM order_page_products WHERE branch_id IS NULL) AS products_without_branch;
--   -- expect: new_keys 2, config_without_branch 0, products_without_branch 0

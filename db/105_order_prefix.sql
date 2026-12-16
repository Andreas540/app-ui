-- db/105_order_prefix.sql
-- Branch model, before a second branch: a branch's order-number prefix, and one
-- rule for showing an order number. Decided 2026-12-16 (Andreas),
-- .claude/docs/branch-model.md.
--
-- 1. branches.order_prefix: 1-3 capital letters or digits, unique within the
--    account, or empty. Set on the Branches tab.
-- 2. order_ref(branch, number, kind): the number as people see it.
--      customer order:  M12  (no prefix: 12, exactly as today)
--      supply order:    SM3  (no prefix: 3, exactly as today)
--    Every screen, PDF, SMS and email shows this; the numbers themselves do not
--    change (db/104 keeps them per branch).
--
-- Run BEFORE deploying the code that calls order_ref().
-- With no prefix set (every account today) nothing anyone sees changes.
-- Safe to re-run. One transaction.

BEGIN;

ALTER TABLE branches ADD COLUMN IF NOT EXISTS order_prefix text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'branches_order_prefix_format') THEN
    ALTER TABLE branches ADD CONSTRAINT branches_order_prefix_format
      CHECK (order_prefix IS NULL OR order_prefix ~ '^[A-Z0-9]{1,3}$');
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS branches_order_prefix_key
  ON branches (tenant_id, order_prefix) WHERE order_prefix IS NOT NULL;

-- STABLE: reads branches; same answer within one statement.
CREATE OR REPLACE FUNCTION order_ref(p_branch uuid, p_no bigint, p_kind text DEFAULT 'order')
RETURNS text LANGUAGE sql STABLE AS $$
  SELECT CASE
           WHEN p_no IS NULL THEN NULL
           WHEN b.order_prefix IS NULL THEN p_no::text
           WHEN p_kind = 'supply' THEN 'S' || b.order_prefix || p_no::text
           ELSE b.order_prefix || p_no::text
         END
    FROM (SELECT (SELECT order_prefix FROM branches WHERE id = p_branch) AS order_prefix) b
$$;

COMMIT;

-- Check after running:
--   SELECT order_ref(NULL, 12) AS plain, order_ref(NULL, 3, 'supply') AS plain_supply,
--          (SELECT count(*) FROM information_schema.columns
--            WHERE table_name = 'branches' AND column_name = 'order_prefix') AS prefix_column;
--   -- expect: plain 12, plain_supply 3, prefix_column 1

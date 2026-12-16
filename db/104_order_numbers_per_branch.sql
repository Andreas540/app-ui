-- db/104_order_numbers_per_branch.sql
-- Branch model, before a second branch: order numbers per branch, and the old
-- per-account keys dropped. Decided 2026-12-16 (Andreas), .claude/docs/branch-model.md.
--
-- 1. Order numbers come from a counter per branch, one for customer orders and one
--    for supply orders, assigned by the database. A new branch starts at 1;
--    existing branches continue from their highest number. Today customer orders
--    take "highest + 1" in the app (racy), and supply orders share the account
--    counter that New Booking also bumps (tenant_order_counters).
--    An insert that still names its number (code live before this pass) keeps it,
--    and the counter moves past it, so old and new code can run side by side.
-- 2. Numbers are unique per branch instead of per account. With one branch per
--    account that is the same rule.
-- 3. The old per-account keys go: the order page tables' primary keys become the
--    per-branch keys from db/99; service_availability's per-account key and
--    tenants.booking_slug go (db/101 moved the link onto branches). The code
--    live today uses only the per-branch ones.
--
-- Run BEFORE deploying the code that leaves order_no out of its inserts.
-- Safe to re-run. One transaction: if anything fails, nothing changes.

-- Check BEFORE running (read-only): no branch already has a number twice (would
-- block the per-branch keys).
--   SELECT 'orders' AS t, count(*) FROM (SELECT branch_id, order_no FROM orders
--     GROUP BY 1, 2 HAVING count(*) > 1) d
--   UNION ALL
--   SELECT 'orders_suppliers', count(*) FROM (SELECT branch_id, order_no FROM orders_suppliers
--     GROUP BY 1, 2 HAVING count(*) > 1) d;
--   -- expect: 0 and 0

BEGIN;

-- ── 1. Counters per branch ──────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS branch_order_counters (
  branch_id uuid   NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  kind      text   NOT NULL CHECK (kind IN ('order', 'supply')),
  last_no   bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (branch_id, kind)
);

-- Existing branches continue from their highest number
INSERT INTO branch_order_counters (branch_id, kind, last_no)
SELECT b.id, k.kind,
       CASE k.kind
         WHEN 'order'  THEN COALESCE((SELECT max(order_no) FROM orders o WHERE o.branch_id = b.id), 0)
         ELSE               COALESCE((SELECT max(order_no) FROM orders_suppliers s WHERE s.branch_id = b.id), 0)
       END
  FROM branches b CROSS JOIN (VALUES ('order'), ('supply')) AS k(kind)
ON CONFLICT (branch_id, kind) DO UPDATE SET last_no = GREATEST(branch_order_counters.last_no, EXCLUDED.last_no);

-- The next number for a branch. The upsert locks the counter row, so two orders
-- saved at once get different numbers.
CREATE OR REPLACE FUNCTION next_branch_order_no(p_branch uuid, p_kind text) RETURNS bigint
LANGUAGE plpgsql AS $$
DECLARE v_next bigint;
BEGIN
  INSERT INTO branch_order_counters (branch_id, kind, last_no) VALUES (p_branch, p_kind, 1)
  ON CONFLICT (branch_id, kind) DO UPDATE SET last_no = branch_order_counters.last_no + 1
  RETURNING last_no INTO v_next;
  RETURN v_next;
END $$;

-- BEFORE INSERT: no number given -> the branch's next; a number given (older code)
-- -> kept, and the counter moves past it. Fires after branch_default (triggers of
-- one kind run in name order), so NEW.branch_id is set.
CREATE OR REPLACE FUNCTION assign_branch_order_no() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE v_kind text := TG_ARGV[0];
BEGIN
  IF NEW.branch_id IS NULL THEN
    RAISE EXCEPTION 'order number: % has no branch', TG_TABLE_NAME;
  END IF;
  IF NEW.order_no IS NULL OR NEW.order_no <= 0 THEN
    NEW.order_no := next_branch_order_no(NEW.branch_id, v_kind);
  ELSE
    INSERT INTO branch_order_counters (branch_id, kind, last_no) VALUES (NEW.branch_id, v_kind, NEW.order_no)
    ON CONFLICT (branch_id, kind) DO UPDATE
      SET last_no = GREATEST(branch_order_counters.last_no, EXCLUDED.last_no);
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_orders_suppliers_set_orderno ON orders_suppliers;  -- the account counter
DROP TRIGGER IF EXISTS order_no_assign ON orders_suppliers;
CREATE TRIGGER order_no_assign BEFORE INSERT ON orders_suppliers
  FOR EACH ROW EXECUTE FUNCTION assign_branch_order_no('supply');

DROP TRIGGER IF EXISTS order_no_assign ON orders;
CREATE TRIGGER order_no_assign BEFORE INSERT ON orders
  FOR EACH ROW EXECUTE FUNCTION assign_branch_order_no('order');

-- ── 2. Unique per branch ────────────────────────────────────────────────────────
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'orders_branch_order_no_key') THEN
    ALTER TABLE orders ADD CONSTRAINT orders_branch_order_no_key UNIQUE (branch_id, order_no);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_class WHERE relname = 'orders_suppliers_branch_order_no_key') THEN
    CREATE UNIQUE INDEX orders_suppliers_branch_order_no_key ON orders_suppliers (branch_id, order_no);
  END IF;
END $$;
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_tenant_id_order_no_key;
DROP INDEX IF EXISTS orders_suppliers_tenant_orderno_key;

-- ── 3. The old per-account keys ─────────────────────────────────────────────────
-- Order page: the primary keys move to the per-branch columns (db/99), and the
-- per-branch unique keys db/99 added, now the same thing, go.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'order_page_config_pkey'
                AND pg_get_constraintdef(oid) LIKE '%(tenant_id)%') THEN
    ALTER TABLE order_page_config DROP CONSTRAINT order_page_config_pkey;
    ALTER TABLE order_page_config ADD CONSTRAINT order_page_config_pkey PRIMARY KEY (branch_id);
  END IF;
  ALTER TABLE order_page_config DROP CONSTRAINT IF EXISTS order_page_config_branch_key;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'order_page_products_pkey'
                AND pg_get_constraintdef(oid) LIKE '%(tenant_id, product_id)%') THEN
    ALTER TABLE order_page_products DROP CONSTRAINT order_page_products_pkey;
    ALTER TABLE order_page_products ADD CONSTRAINT order_page_products_pkey PRIMARY KEY (branch_id, product_id);
  END IF;
  ALTER TABLE order_page_products DROP CONSTRAINT IF EXISTS order_page_products_branch_product_key;
END $$;

ALTER TABLE service_availability
  DROP CONSTRAINT IF EXISTS service_availability_tenant_id_service_id_day_of_week_key;

ALTER TABLE tenants DROP COLUMN IF EXISTS booking_slug;   -- its unique index goes with it

COMMIT;

-- Check after running:
--   SELECT
--     (SELECT count(*) FROM branch_order_counters) AS counters,          -- 2 per branch
--     (SELECT count(*) FROM branches) * 2 AS expected_counters,
--     (SELECT count(*) FROM pg_trigger WHERE tgname = 'order_no_assign') AS triggers,  -- 2
--     (SELECT count(*) FROM pg_constraint WHERE conname IN
--        ('orders_tenant_id_order_no_key', 'service_availability_tenant_id_service_id_day_of_week_key'))
--       + (SELECT count(*) FROM pg_class WHERE relname = 'orders_suppliers_tenant_orderno_key')
--       + (SELECT count(*) FROM information_schema.columns
--           WHERE table_name = 'tenants' AND column_name = 'booking_slug') AS old_keys_left;  -- 0
--   -- expect: counters = expected_counters, triggers 2, old_keys_left 0

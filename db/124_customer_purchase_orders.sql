-- db/124: purchase orders from customers (Andreas, 2026-12-27).
--
-- A customer sends a PO; it is registered in the app and later orders (their lines)
-- go against it, the way supply order lines go against a PO to a supplier. Same
-- table: purchase_orders.po_type 'inbound' + customer_id (supplier POs stay
-- 'outbound'). Customer order lines get purchase_order_id, as supply order lines have.
--
-- PO numbers are the customer's own, so two customers may use the same one, and it
-- may equal one of the account's own supplier PO numbers: unique per customer for
-- customer POs, per account for supplier POs as before.
--
-- Additive: two new columns, one check, the unique index split in two. No column is
-- dropped or renamed (Power BI unaffected). Run AFTER the code that no longer
-- recreates the old index is live (purchase-orders.mjs), else the next PO request
-- puts the old account-wide index back.
--
-- Step 1, read only: the old index, and no PO already marked inbound.
--   SELECT indexname FROM pg_indexes WHERE tablename = 'purchase_orders';
--   -- expect purchase_orders_pkey and purchase_orders_tenant_po_number
--   SELECT po_type, count(*) FROM purchase_orders GROUP BY 1;
--   -- expect only 'outbound'
--
-- Check afterwards:
--   SELECT (SELECT count(*) FROM information_schema.columns
--            WHERE (table_name, column_name) IN (('purchase_orders', 'customer_id'), ('order_items', 'purchase_order_id'))) AS columns,
--          (SELECT count(*) FROM pg_indexes WHERE tablename = 'purchase_orders'
--            AND indexname IN ('purchase_orders_outbound_number', 'purchase_orders_inbound_number')) AS new_indexes,
--          (SELECT count(*) FROM pg_indexes WHERE indexname = 'purchase_orders_tenant_po_number') AS old_index,
--          (SELECT count(*) FROM pg_constraint WHERE conname = 'purchase_orders_inbound_customer_chk') AS check_added,
--          (SELECT count(*) FROM pg_trigger WHERE tgname = 'customer_pos_follow_branch' AND NOT tgisinternal) AS trigger_added;
--   -- expect: 2, 2, 0, 1, 1
--
-- A customer's POs follow the customer's branch (Branch moves, merges, any change of
-- the customer's branch): the trigger at the end. Before it, POs had no customer.

ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS customer_id uuid REFERENCES customers(id);
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS purchase_order_id uuid REFERENCES purchase_orders(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS order_items_purchase_order_id ON order_items (purchase_order_id) WHERE purchase_order_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS purchase_orders_customer_id ON purchase_orders (customer_id) WHERE customer_id IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_orders_inbound_customer_chk') THEN
    ALTER TABLE purchase_orders ADD CONSTRAINT purchase_orders_inbound_customer_chk
      CHECK (po_type IN ('outbound', 'inbound') AND (po_type <> 'inbound' OR customer_id IS NOT NULL));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS purchase_orders_outbound_number
  ON purchase_orders (tenant_id, po_number) WHERE po_type = 'outbound';
CREATE UNIQUE INDEX IF NOT EXISTS purchase_orders_inbound_number
  ON purchase_orders (tenant_id, customer_id, po_number) WHERE po_type = 'inbound';
DROP INDEX IF EXISTS purchase_orders_tenant_po_number;

-- A customer's POs, and their lines, follow the customer's branch.
CREATE OR REPLACE FUNCTION customer_pos_follow_branch() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.branch_id IS DISTINCT FROM OLD.branch_id THEN
    UPDATE purchase_orders SET branch_id = NEW.branch_id
     WHERE customer_id = NEW.id AND po_type = 'inbound' AND branch_id IS DISTINCT FROM NEW.branch_id;
    UPDATE purchase_order_items SET branch_id = NEW.branch_id
     WHERE po_id IN (SELECT id FROM purchase_orders WHERE customer_id = NEW.id AND po_type = 'inbound')
       AND branch_id IS DISTINCT FROM NEW.branch_id;
  END IF;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS customer_pos_follow_branch ON customers;
CREATE TRIGGER customer_pos_follow_branch AFTER UPDATE OF branch_id ON customers
  FOR EACH ROW EXECUTE FUNCTION customer_pos_follow_branch();

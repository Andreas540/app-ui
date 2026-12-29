-- db/127: a customer PO can be for a project (Andreas, 2026-12-29).
--
-- Optional. A PO with a project only takes order lines of orders for that project;
-- a PO without one takes any of the customer's orders, as before. The app checks
-- that the project is the PO's own customer's. Only customer POs (inbound) have one.
--
-- Additive: one new column and a check. No column is dropped or renamed (Power BI
-- unaffected). Needs db/126. Run before the code.
--
-- Check afterwards:
--   SELECT (SELECT count(*) FROM information_schema.columns
--            WHERE table_name = 'purchase_orders' AND column_name = 'project_id') AS column_added,
--          (SELECT count(*) FROM pg_constraint WHERE conname = 'purchase_orders_project_inbound_chk') AS check_added;
--   -- expect: 1, 1

ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS project_id uuid REFERENCES projects(id);
CREATE INDEX IF NOT EXISTS purchase_orders_project_id ON purchase_orders (project_id) WHERE project_id IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_orders_project_inbound_chk') THEN
    ALTER TABLE purchase_orders ADD CONSTRAINT purchase_orders_project_inbound_chk
      CHECK (project_id IS NULL OR po_type = 'inbound');
  END IF;
END $$;

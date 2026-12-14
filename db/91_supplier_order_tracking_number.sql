-- 91_supplier_order_tracking_number.sql
-- Supply orders: a free-text tracking number (carrier / shipment reference), set on
-- New and Edit supply order and shown on Supply tracking.
--
-- Additive and safe to re-run. Nullable, no default: existing orders have none.
-- Run BEFORE the code goes live: the new code reads and writes this column.

ALTER TABLE orders_suppliers ADD COLUMN IF NOT EXISTS tracking_number TEXT;

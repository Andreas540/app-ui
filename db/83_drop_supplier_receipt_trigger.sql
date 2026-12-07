-- 83_drop_supplier_receipt_trigger.sql
-- Supplier order receipts were booked into stock twice: by order-supplier.mjs and by
-- this trigger, which on orders_suppliers.received flipping to TRUE inserted the full
-- line qty as 'S' rows (and on FALSE deleted every 'S' row of the order). Since the
-- code change shipped with this file, order-supplier.mjs books every receipt itself
-- and measures what the trigger booked during a save, so the code is correct with or
-- without the trigger; dropping it only stops the trigger's rows and their
-- compensating rows. Existing receipts are not touched.
--
-- Safe to re-run. Apply AFTER the code is live: old code relies on the trigger for
-- order-level "received" (PUT), so dropping it first would stop those receipts.

DROP TRIGGER IF EXISTS trigger_supplier_order_received ON orders_suppliers;
DROP FUNCTION IF EXISTS handle_supplier_order_received();

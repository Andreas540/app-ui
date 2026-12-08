-- 85_order_stock_removed.sql
-- Optional per tenant (Tenant Admin → Inventory, ui_config.inventoryEarlyRemoval):
-- a product line on a not-delivered order can be marked "removed from inventory".
-- The whole line qty then leaves stock at once and stops counting as committed;
-- delivering it later changes nothing in stock. Stock rows are written by
-- netlify/functions/utils/order-stock.mjs (syncOrderStock) as one 'D' row per order
-- and product, so deleting the order still returns the stock (ON DELETE CASCADE).
--
-- Additive and safe to re-run. Run BEFORE the code goes live: the new code reads
-- and writes this column.

ALTER TABLE order_items ADD COLUMN IF NOT EXISTS stock_removed BOOLEAN NOT NULL DEFAULT FALSE;

-- 88_order_due_date.sql
-- A delivery due date on customer orders: the date promised to the customer, set on
-- New order / Edit order next to Order value. Only a reminder: it is not the
-- delivery date (delivered_at) and nothing is computed from it. NULL = none set.
--
-- Additive and safe to re-run. Run BEFORE the code goes live: the new code reads
-- this column when opening an order.

ALTER TABLE orders ADD COLUMN IF NOT EXISTS due_date DATE;

-- db/128: billing work log tasks (Andreas, 2026-12-29).
--
-- On the customer's Time report, billable tasks become an order of a service
-- product (hours x rate) that Create invoice then invoices. Two columns:
--   order_items.line_text  a line's own text, printed on the invoice under the
--                          product: a billed task's date and description (only
--                          when "Show tasks on the invoice" is ticked)
--   work_logs.order_id     the order a task was billed on. A billed task no longer
--                          changes on the employee page; deleting the order makes it
--                          billable again (SET NULL).
--
-- Additive: two new columns. No column is dropped or renamed (Power BI unaffected).
-- Run before the code.
--
-- Check afterwards:
--   SELECT count(*) FROM information_schema.columns
--    WHERE (table_name, column_name) IN (('order_items', 'line_text'), ('work_logs', 'order_id'));
--   -- expect: 2

ALTER TABLE order_items ADD COLUMN IF NOT EXISTS line_text text;
ALTER TABLE work_logs   ADD COLUMN IF NOT EXISTS order_id uuid REFERENCES orders(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS work_logs_order_id ON work_logs (order_id) WHERE order_id IS NOT NULL;

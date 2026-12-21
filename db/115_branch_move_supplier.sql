-- db/115_branch_move_supplier.sql
-- Branch model: the move tool, part 3 (suppliers' records). The supplier itself is
-- shared and never moves; what moves is its records in one branch, to another.
-- Same shape as db/112 and db/114: preview or apply in one statement.
--
-- When: 'all' (every record of this supplier in the from-branch) or 'date'
-- (records dated on/after p_from). There is no 'from now': a supplier has nothing
-- of its own to move. What, as groups that never split:
--   supply orders (by order date), with their lines, stage history and the
--     supplier payments made for them; renumbered into the receiving branch's
--     supply series, old numbers kept in order_number_history (kind 'supply') and
--     restored on moving back, as for customer orders (db/112);
--   supplier payments without a supply order (by payment date);
--   purchase orders (by issue date), with their lines; PO numbers are entered by
--     hand and unique per account, so they keep theirs;
--   stock received on the moved supply orders (warehouse rows, units): only with
--     p_stock; otherwise it stays, "received into that branch's warehouse".
-- The branch checks of db/107 must not get worse, or nothing is kept.
--
-- Requires db/112. Safe to re-run.

CREATE OR REPLACE FUNCTION branch_move_supplier(
  p_tenant uuid, p_supplier uuid, p_from_branch uuid, p_to uuid,
  p_mode text, p_from date, p_stock boolean, p_apply boolean
) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  so_ids  uuid[];   -- supply orders that move
  pay_ids uuid[];   -- supplier payments without an order that move
  po_ids  uuid[];   -- purchase orders that move
  before_checks bigint;
  res jsonb;
BEGIN
  IF p_mode NOT IN ('all', 'date') THEN RAISE EXCEPTION 'mode must be all or date'; END IF;
  IF p_mode = 'date' AND p_from IS NULL THEN RAISE EXCEPTION 'a date is required'; END IF;
  IF p_from_branch = p_to THEN RAISE EXCEPTION 'choose two different branches'; END IF;
  IF NOT EXISTS (SELECT 1 FROM suppliers WHERE id = p_supplier AND tenant_id = p_tenant) THEN
    RAISE EXCEPTION 'supplier not found';
  END IF;
  IF (SELECT count(*) FROM branches WHERE id IN (p_from_branch, p_to) AND tenant_id = p_tenant) <> 2 THEN
    RAISE EXCEPTION 'branch not found';
  END IF;

  SELECT COALESCE(array_agg(id), '{}') INTO so_ids FROM orders_suppliers
   WHERE tenant_id = p_tenant AND supplier_id = p_supplier AND branch_id = p_from_branch
     AND (p_mode = 'all' OR order_date >= p_from);
  SELECT COALESCE(array_agg(id), '{}') INTO pay_ids FROM supplier_payments
   WHERE tenant_id = p_tenant AND supplier_id = p_supplier AND branch_id = p_from_branch
     AND order_id IS NULL
     AND (p_mode = 'all' OR payment_date >= p_from);
  SELECT COALESCE(array_agg(id), '{}') INTO po_ids FROM purchase_orders
   WHERE tenant_id = p_tenant AND supplier_id = p_supplier AND branch_id = p_from_branch
     AND (p_mode = 'all' OR issue_date >= p_from);

  res := jsonb_build_object(
    'supply_orders', cardinality(so_ids),
    'supply_orders_amount', (SELECT COALESCE(sum(qty * COALESCE(product_cost, 0) + qty * COALESCE(shipping_cost, 0)), 0)
                               FROM order_items_suppliers WHERE order_id = ANY (so_ids)),
    'order_payments', (SELECT count(*) FROM supplier_payments WHERE order_id = ANY (so_ids)),
    'payments', cardinality(pay_ids),
    'payments_amount', (SELECT COALESCE(sum(amount), 0) FROM supplier_payments WHERE id = ANY (pay_ids)),
    'purchase_orders', cardinality(po_ids),
    'stock_rows', (SELECT count(*) FROM warehouse_deliveries WHERE order_supplier_id = ANY (so_ids))
                + (SELECT count(*) FROM inventory_units WHERE supplier_order_id = ANY (so_ids)),
    'stock_moves', p_stock
  );
  IF NOT p_apply THEN RETURN res; END IF;

  before_checks := branch_check_total();

  INSERT INTO order_number_history (order_id, kind, branch_id, order_no)
  SELECT id, 'supply', branch_id, order_no FROM orders_suppliers WHERE id = ANY (so_ids) AND order_no IS NOT NULL
  ON CONFLICT (order_id, branch_id) DO UPDATE SET order_no = EXCLUDED.order_no;
  UPDATE orders_suppliers os SET branch_id = p_to,
         order_no = COALESCE((SELECT h.order_no FROM order_number_history h
                               WHERE h.order_id = os.id AND h.branch_id = p_to),
                             next_branch_order_no(p_to, 'supply'))
   WHERE os.id = ANY (so_ids);

  UPDATE order_items_suppliers       SET branch_id = p_to WHERE order_id = ANY (so_ids);
  UPDATE order_supplier_stage_events SET branch_id = p_to WHERE supplier_order_id = ANY (so_ids);
  UPDATE supplier_payments           SET branch_id = p_to WHERE order_id = ANY (so_ids);
  UPDATE supplier_payments           SET branch_id = p_to WHERE id = ANY (pay_ids);
  UPDATE purchase_orders             SET branch_id = p_to WHERE id = ANY (po_ids);
  UPDATE purchase_order_items        SET branch_id = p_to WHERE po_id = ANY (po_ids);

  IF p_stock THEN
    UPDATE warehouse_deliveries SET branch_id = p_to WHERE order_supplier_id = ANY (so_ids);
    UPDATE inventory_units      SET branch_id = p_to WHERE supplier_order_id = ANY (so_ids);
  END IF;

  IF branch_check_total() > before_checks THEN
    RAISE EXCEPTION 'move check failed: records that belong together would end up in different branches; nothing was moved';
  END IF;
  RETURN res;
END $$;

-- Check after running (read only):
--   SELECT count(*) AS functions FROM pg_proc WHERE proname = 'branch_move_supplier';
--   -- expect: 1

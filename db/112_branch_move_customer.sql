-- db/112_branch_move_customer.sql
-- Branch model: the move tool, part 1 (customers). Decided 2026-12-16 (Andreas),
-- .claude/docs/branch-model.md, "moving between branches, with when and what".
--
-- 1. order_number_history: every number an order has had, per branch. A moved
--    order is renumbered into the receiving branch's series; its old number stays
--    here (shown "was M115", found by search). Moving back to a branch it was in
--    restores that number (M115 -> J204 -> M115): counters never go back, so no
--    other order can have taken it. kind 'order' (orders) or 'supply'
--    (orders_suppliers, for the supplier move later).
-- 2. branch_moves: the log of moves, and moves scheduled for a future date (applied
--    by netlify/functions/scheduled-branch-moves.mjs on that date).
-- 3. branch_move_customer(): preview (p_apply false, changes nothing) or apply, in
--    one statement, so one transaction. When: 'all' (the whole history), 'none'
--    (from now: the customer and their profile move, no existing records) or
--    'date' (records dated on/after p_from). What, as groups that never split:
--      orders, with their lines, partner shares, payments, returns, delivery
--        events, payment links, partner payments, and a booking made for them;
--      bookings without an order (by start date), with obligations, transactions,
--        participants and their payments;
--      payments on account, returns without an order, invoices (by their date);
--      the profile (notes, messages, links, saved cards, offers, hours, sort and
--        hide rows): always, with the customer;
--      stock of the moved orders (warehouse rows, units, coverage): only with
--        p_stock; otherwise it stays, "fulfilled from that branch's warehouse".
--    Before returning, the branch checks of audit_checks() (db/107) run; if the
--    move made any of them worse, it raises and nothing is kept.
--
-- Run BEFORE the code that calls it. Safe to re-run.

CREATE TABLE IF NOT EXISTS order_number_history (
  order_id   uuid        NOT NULL,
  kind       text        NOT NULL CHECK (kind IN ('order', 'supply')),
  branch_id  uuid        NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  order_no   bigint      NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (order_id, branch_id)
);
CREATE INDEX IF NOT EXISTS idx_order_number_history_no ON order_number_history (branch_id, kind, order_no);

CREATE TABLE IF NOT EXISTS branch_moves (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  entity          text        NOT NULL CHECK (entity IN ('customer', 'employee', 'supplier')),
  entity_id       uuid        NOT NULL,
  from_branch     uuid,
  to_branch       uuid        NOT NULL,
  mode            text        NOT NULL CHECK (mode IN ('all', 'none', 'date')),
  from_date       date,
  include_stock   boolean     NOT NULL DEFAULT false,
  status          text        NOT NULL CHECK (status IN ('done', 'scheduled', 'canceled', 'failed')),
  counts          jsonb,
  error           text,
  created_by      uuid,
  created_by_name text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  applied_at      timestamptz
);
CREATE INDEX IF NOT EXISTS idx_branch_moves_entity ON branch_moves (tenant_id, entity, entity_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_branch_moves_due ON branch_moves (from_date) WHERE status = 'scheduled';

-- The total of the branch checks (db/107), for "did this move make anything worse".
CREATE OR REPLACE FUNCTION branch_check_total() RETURNS bigint
LANGUAGE sql AS $$
  SELECT COALESCE(sum(bad_rows) FILTER (WHERE bad_rows > 0), 0)
       + COALESCE(count(*) FILTER (WHERE bad_rows < 0), 0) * 1000000
    FROM audit_checks() WHERE area = 'branch'
$$;

CREATE OR REPLACE FUNCTION branch_move_customer(
  p_tenant uuid, p_customer uuid, p_to uuid, p_mode text, p_from date, p_stock boolean, p_apply boolean
) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  v_from_branch uuid;
  o_ids  uuid[];   -- orders that move
  b_ids  uuid[];   -- bookings that move
  oi_ids uuid[];   -- their order lines
  r_ids  uuid[];   -- returns that move
  pp_ids uuid[];   -- partner payments that move
  pa_ids uuid[];   -- payments on account that move
  i_ids  uuid[];   -- invoices that move
  before_checks bigint;
  res jsonb;
BEGIN
  IF p_mode NOT IN ('all', 'none', 'date') THEN RAISE EXCEPTION 'mode must be all, none or date'; END IF;
  IF p_mode = 'date' AND p_from IS NULL THEN RAISE EXCEPTION 'a date is required'; END IF;
  SELECT branch_id INTO v_from_branch FROM customers WHERE id = p_customer AND tenant_id = p_tenant;
  IF NOT FOUND THEN RAISE EXCEPTION 'customer not found'; END IF;
  IF NOT EXISTS (SELECT 1 FROM branches WHERE id = p_to AND tenant_id = p_tenant) THEN
    RAISE EXCEPTION 'branch not found';
  END IF;

  -- What moves. Records already in the receiving branch are left alone.
  SELECT COALESCE(array_agg(id), '{}') INTO o_ids FROM orders
   WHERE tenant_id = p_tenant AND customer_id = p_customer AND branch_id <> p_to
     AND (p_mode = 'all' OR (p_mode = 'date' AND order_date >= p_from));
  SELECT COALESCE(array_agg(id), '{}') INTO oi_ids FROM order_items WHERE order_id = ANY (o_ids);
  -- A booking goes with its order; one without an order by its start date.
  SELECT COALESCE(array_agg(id), '{}') INTO b_ids FROM bookings
   WHERE tenant_id = p_tenant AND customer_id = p_customer AND branch_id <> p_to
     AND (order_id = ANY (o_ids)
          OR (order_id IS NULL AND (p_mode = 'all' OR (p_mode = 'date' AND start_at::date >= p_from))));
  SELECT COALESCE(array_agg(id), '{}') INTO r_ids FROM returns
   WHERE tenant_id = p_tenant AND branch_id <> p_to
     AND (order_id = ANY (o_ids)
          OR (order_id IS NULL AND customer_id = p_customer
              AND (p_mode = 'all' OR (p_mode = 'date' AND return_date >= p_from))));
  SELECT COALESCE(array_agg(id), '{}') INTO pp_ids FROM partner_payments
   WHERE tenant_id = p_tenant AND order_id = ANY (o_ids);
  SELECT COALESCE(array_agg(id), '{}') INTO pa_ids FROM payments
   WHERE tenant_id = p_tenant AND customer_id = p_customer AND branch_id <> p_to
     AND order_id IS NULL AND booking_id IS NULL
     AND (p_mode = 'all' OR (p_mode = 'date' AND payment_date >= p_from));
  SELECT COALESCE(array_agg(id), '{}') INTO i_ids FROM invoices
   WHERE tenant_id = p_tenant AND customer_id = p_customer AND branch_id <> p_to
     AND (p_mode = 'all' OR (p_mode = 'date' AND invoice_date >= p_from));

  res := jsonb_build_object(
    'from_branch', v_from_branch,
    'customer_moves', v_from_branch IS DISTINCT FROM p_to,
    'orders', cardinality(o_ids),
    'orders_revenue', (SELECT COALESCE(sum(qty * unit_price), 0) FROM order_items WHERE order_id = ANY (o_ids)),
    'orders_staying', (SELECT count(*) FROM orders WHERE tenant_id = p_tenant AND customer_id = p_customer
                        AND branch_id <> p_to AND NOT (id = ANY (o_ids))),
    'orders_staying_revenue', (SELECT COALESCE(sum(oi.qty * oi.unit_price), 0) FROM orders o JOIN order_items oi ON oi.order_id = o.id
                                WHERE o.tenant_id = p_tenant AND o.customer_id = p_customer
                                  AND o.branch_id <> p_to AND NOT (o.id = ANY (o_ids))),
    'order_payments', (SELECT count(*) FROM payments WHERE order_id = ANY (o_ids)),
    'bookings', cardinality(b_ids),
    'returns', cardinality(r_ids),
    'payments_on_account', cardinality(pa_ids),
    'payments_on_account_amount', (SELECT COALESCE(sum(amount), 0) FROM payments WHERE id = ANY (pa_ids)),
    'invoices', cardinality(i_ids),
    'stock_rows', (SELECT count(*) FROM warehouse_deliveries WHERE order_id = ANY (o_ids))
                + (SELECT count(*) FROM inventory_units WHERE order_item_id = ANY (oi_ids))
                + (SELECT count(*) FROM unit_coverage WHERE order_item_id = ANY (oi_ids)),
    'stock_moves', p_stock
  );
  IF NOT p_apply THEN RETURN res; END IF;

  before_checks := branch_check_total();

  -- Orders: keep the number they had here, take back a number they had in the
  -- receiving branch, else the receiving branch's next number.
  INSERT INTO order_number_history (order_id, kind, branch_id, order_no)
  SELECT id, 'order', branch_id, order_no FROM orders WHERE id = ANY (o_ids) AND order_no IS NOT NULL
  ON CONFLICT (order_id, branch_id) DO UPDATE SET order_no = EXCLUDED.order_no;
  UPDATE orders o SET branch_id = p_to,
         order_no = COALESCE((SELECT h.order_no FROM order_number_history h
                               WHERE h.order_id = o.id AND h.branch_id = p_to),
                             next_branch_order_no(p_to, 'order'))
   WHERE o.id = ANY (o_ids);

  UPDATE order_items           SET branch_id = p_to WHERE order_id = ANY (o_ids);
  UPDATE order_partners        SET branch_id = p_to WHERE order_id = ANY (o_ids);
  UPDATE payments              SET branch_id = p_to WHERE order_id = ANY (o_ids);
  UPDATE order_delivery_events SET branch_id = p_to WHERE order_id = ANY (o_ids);
  UPDATE order_payment_links   SET branch_id = p_to WHERE order_id = ANY (o_ids);
  UPDATE partner_payments      SET branch_id = p_to WHERE id = ANY (pp_ids);
  UPDATE partner_to_partner_debt_payments SET branch_id = p_to WHERE partner_payment_id = ANY (pp_ids);
  UPDATE returns               SET branch_id = p_to WHERE id = ANY (r_ids);
  UPDATE return_items          SET branch_id = p_to WHERE return_id = ANY (r_ids);
  UPDATE return_partner_adjustments SET branch_id = p_to WHERE return_id = ANY (r_ids);

  UPDATE bookings              SET branch_id = p_to WHERE id = ANY (b_ids);
  UPDATE payment_obligations   SET branch_id = p_to WHERE booking_id = ANY (b_ids);
  UPDATE payment_transactions  SET branch_id = p_to WHERE booking_id = ANY (b_ids);
  UPDATE booking_participants  SET branch_id = p_to WHERE booking_id = ANY (b_ids);
  UPDATE payments              SET branch_id = p_to WHERE booking_id = ANY (b_ids) AND order_id IS NULL;

  UPDATE payments              SET branch_id = p_to WHERE id = ANY (pa_ids);
  UPDATE invoices              SET branch_id = p_to WHERE id = ANY (i_ids);

  -- The profile always goes with the customer.
  UPDATE customers                     SET branch_id = p_to WHERE id = p_customer;
  UPDATE customer_notes                SET branch_id = p_to WHERE customer_id = p_customer;
  UPDATE customer_messages             SET branch_id = p_to WHERE customer_id = p_customer;
  UPDATE customer_message_notifications SET branch_id = p_to
   WHERE message_id IN (SELECT id FROM customer_messages WHERE customer_id = p_customer);
  UPDATE customer_links                SET branch_id = p_to WHERE customer_id = p_customer;
  UPDATE customer_payment_tokens       SET branch_id = p_to WHERE customer_id = p_customer;
  UPDATE customer_product_offers       SET branch_id = p_to WHERE customer_id = p_customer;
  UPDATE customer_service_offers       SET branch_id = p_to WHERE customer_id = p_customer;
  UPDATE customer_service_availability SET branch_id = p_to WHERE customer_id = p_customer;
  UPDATE booking_customer_links        SET branch_id = p_to WHERE customer_id = p_customer;
  UPDATE tenant_customer_sort          SET branch_id = p_to WHERE customer_id = p_customer;
  UPDATE tenant_hidden_customers       SET branch_id = p_to WHERE customer_id = p_customer;

  IF p_stock THEN
    UPDATE warehouse_deliveries SET branch_id = p_to WHERE order_id = ANY (o_ids);
    UPDATE inventory_units      SET branch_id = p_to WHERE order_item_id = ANY (oi_ids);
    UPDATE unit_coverage        SET branch_id = p_to WHERE order_item_id = ANY (oi_ids);
  END IF;

  IF branch_check_total() > before_checks THEN
    RAISE EXCEPTION 'move check failed: records that belong together would end up in different branches; nothing was moved';
  END IF;
  RETURN res;
END $$;

-- Check after running (read only):
--   SELECT to_regclass('order_number_history') IS NOT NULL AS history_table,
--          to_regclass('branch_moves') IS NOT NULL AS moves_table,
--          (SELECT count(*) FROM pg_proc WHERE proname IN ('branch_move_customer', 'branch_check_total')) AS functions,
--          branch_check_total() AS branch_problems_now;
--   -- expect: true, true, 2, 0

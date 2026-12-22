-- db/116_order_cost_move_safeguard.sql
-- Branch model: extends the db/113 guard to order costs, and makes the customer and
-- supplier moves prove they changed no recorded amount (Andreas, 2026-12-21).
--
-- Found by checking every UPDATE trigger (2026-12-21): four functions can rewrite
-- recorded order costs when a row merely changes branch or account:
--   blv_set_order_item_amounts   (order_items)  fills an empty cost/shipping from history
--   _compat_mirror_cost          (order_items)  copies product_cost into cost
--   after_product_cost_history_change  / after_shipping_cost_history_change
--                                rewrite order line costs in the history row's date range
-- On 2026-12-21 staging and production had no empty costs and no mismatch, so no move
-- could have changed anything; this makes it a guarantee, and is required before an
-- account merge (which changes the account on cost history rows).
--
-- 1. The four functions get the same one-line guard as db/113: while app.branch_move is
--    on (only a move or merge sets it, transaction-local), they leave rows as they are.
--    The bodies are the LIVE definitions read from staging 2026-12-21, unchanged except
--    for the guard.
-- 2. customer_order_fingerprint / supplier_order_fingerprint: a hash of every recorded
--    amount, cost, quantity and date of the customer's orders (or the supplier's supply
--    orders); branch_move_customer and branch_move_supplier switch the guard on and
--    undo themselves if it differs afterwards.
--
-- Check BEFORE running, on the database you run it on: the four bodies must be the
-- ones this file was built from (md5 of prosrc). Stop if any differs.
--   SELECT proname, md5(prosrc), length(prosrc) FROM pg_proc
--    WHERE proname IN ('blv_set_order_item_amounts', '_compat_mirror_cost',
--                      'after_product_cost_history_change', 'after_shipping_cost_history_change')
--    ORDER BY proname;
--   -- expect:
--   --   _compat_mirror_cost: eb5a118e463f1209c9c11ddce4a2b1f0, 91
--   --   after_product_cost_history_change: c729f3e765081ab2978a2bbce451dfe7, 953
--   --   after_shipping_cost_history_change: 1ec5acd3f888a1029e7ffa766bbd019d, 967
--   --   blv_set_order_item_amounts: b658ce87df7e93f31bf4c18c8c98ca3f, 3598
--
-- Requires db/112, db/113, db/115. Safe to re-run.

CREATE OR REPLACE FUNCTION blv_set_order_item_amounts() RETURNS trigger
LANGUAGE plpgsql AS $fn$
DECLARE
  d             date;
  v_tenant_id   uuid;
  v_customer_id uuid;
  v_prod        numeric;
  v_ship        numeric;
  v_tz          text;
BEGIN
  -- db/116: a branch move or account merge in progress changes only where the
  -- record belongs, never its recorded costs.
  IF current_setting('app.branch_move', true) = 'on' THEN
    RETURN NEW;
  END IF;

  SELECT o.order_date, o.tenant_id, o.customer_id
  INTO d, v_tenant_id, v_customer_id
  FROM public.orders o
  WHERE o.id = NEW.order_id;

  SELECT COALESCE(default_timezone, 'UTC') INTO v_tz
  FROM public.tenants WHERE id = v_tenant_id;

  IF TG_OP = 'INSERT' THEN
    -- PRODUCT COST: order override → history → product fallback → 0
    SELECT COALESCE(
             o.product_cost,
             (SELECT ph.cost
              FROM public.product_cost_history ph
              WHERE ph.tenant_id = v_tenant_id
                AND ph.product_id = NEW.product_id
                AND (ph.effective_from AT TIME ZONE v_tz)::date <= d
              ORDER BY ph.effective_from DESC
              LIMIT 1)
           )
    INTO v_prod
    FROM public.orders o
    WHERE o.id = NEW.order_id;

    IF v_prod IS NULL THEN
      SELECT p.cost INTO v_prod
      FROM public.products p
      WHERE p.id = NEW.product_id
        AND p.tenant_id = v_tenant_id;
    END IF;

    v_prod := COALESCE(v_prod, 0);

    -- SHIPPING COST: order override → history → customer fallback → 0
    SELECT COALESCE(
             o.shipping_cost,
             (SELECT sh.shipping_cost
              FROM public.shipping_cost_history sh
              WHERE sh.tenant_id = v_tenant_id
                AND sh.customer_id = v_customer_id
                AND (sh.effective_from AT TIME ZONE v_tz)::date <= d
              ORDER BY sh.effective_from DESC
              LIMIT 1)
           )
    INTO v_ship
    FROM public.orders o
    WHERE o.id = NEW.order_id;

    IF v_ship IS NULL THEN
      SELECT c.shipping_cost INTO v_ship
      FROM public.customers c
      WHERE c.id = v_customer_id
        AND c.tenant_id = v_tenant_id;
    END IF;

    v_ship := COALESCE(v_ship, 0);

    NEW.product_cost  := v_prod;
    NEW.shipping_cost := v_ship;
    RETURN NEW;

  ELSE
    -- UPDATE: fill only if NULL
    IF NEW.product_cost IS NULL THEN
      SELECT COALESCE(
               o.product_cost,
               (SELECT ph.cost
                FROM public.product_cost_history ph
                WHERE ph.tenant_id = v_tenant_id
                  AND ph.product_id = NEW.product_id
                  AND (ph.effective_from AT TIME ZONE v_tz)::date <= d
                ORDER BY ph.effective_from DESC
                LIMIT 1)
             )
      INTO v_prod
      FROM public.orders o
      WHERE o.id = NEW.order_id;

      IF v_prod IS NULL THEN
        SELECT p.cost INTO v_prod
        FROM public.products p
        WHERE p.id = NEW.product_id
          AND p.tenant_id = v_tenant_id;
      END IF;

      NEW.product_cost := COALESCE(v_prod, 0);
    END IF;

    IF NEW.shipping_cost IS NULL THEN
      SELECT COALESCE(
               o.shipping_cost,
               (SELECT sh.shipping_cost
                FROM public.shipping_cost_history sh
                WHERE sh.tenant_id = v_tenant_id
                  AND sh.customer_id = v_customer_id
                  AND (sh.effective_from AT TIME ZONE v_tz)::date <= d
                ORDER BY sh.effective_from DESC
                LIMIT 1)
             )
      INTO v_ship
      FROM public.orders o
      WHERE o.id = NEW.order_id;

      IF v_ship IS NULL THEN
        SELECT c.shipping_cost INTO v_ship
        FROM public.customers c
        WHERE c.id = v_customer_id
          AND c.tenant_id = v_tenant_id;
      END IF;

      NEW.shipping_cost := COALESCE(v_ship, 0);
    END IF;

    RETURN NEW;
  END IF;
END;
$fn$;

CREATE OR REPLACE FUNCTION _compat_mirror_cost() RETURNS trigger
LANGUAGE plpgsql AS $fn$
BEGIN
  -- db/116: a branch move or account merge in progress changes only where the
  -- record belongs, never its recorded costs.
  IF current_setting('app.branch_move', true) = 'on' THEN
    RETURN NEW;
  END IF;

  NEW.cost := NEW.product_cost;  -- ignore whatever the app sends
  RETURN NEW;
END $fn$;

CREATE OR REPLACE FUNCTION after_product_cost_history_change() RETURNS trigger
LANGUAGE plpgsql AS $fn$
DECLARE
  v_tenant uuid;
  v_prod   uuid;
  v_from   date;
  v_to     date;
  v_tz     text;
BEGIN
  -- db/116: a branch move or account merge in progress changes only where the
  -- record belongs, never its recorded costs.
  IF current_setting('app.branch_move', true) = 'on' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_OP NOT IN ('INSERT','UPDATE') THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  v_tenant := NEW.tenant_id;
  v_prod   := NEW.product_id;

  SELECT COALESCE(default_timezone, 'UTC') INTO v_tz
  FROM public.tenants WHERE id = v_tenant;

  v_from := (NEW.effective_from AT TIME ZONE v_tz)::date;

  SELECT (h.effective_from AT TIME ZONE v_tz)::date
    INTO v_to
  FROM public.product_cost_history h
  WHERE h.tenant_id = v_tenant
    AND h.product_id = v_prod
    AND h.effective_from > NEW.effective_from
  ORDER BY h.effective_from
  LIMIT 1;

  UPDATE public.order_items oi
  SET product_cost = NEW.cost
  FROM public.orders o
  WHERE o.id = oi.order_id
    AND o.tenant_id = v_tenant
    AND oi.product_id = v_prod
    AND o.order_date >= v_from
    AND (v_to IS NULL OR o.order_date < v_to)
    AND o.product_cost IS NULL;

  RETURN NEW;
END;
$fn$;

CREATE OR REPLACE FUNCTION after_shipping_cost_history_change() RETURNS trigger
LANGUAGE plpgsql AS $fn$
DECLARE
  v_tenant uuid;
  v_cust   uuid;
  v_from   date;
  v_to     date;
  v_tz     text;
BEGIN
  -- db/116: a branch move or account merge in progress changes only where the
  -- record belongs, never its recorded costs.
  IF current_setting('app.branch_move', true) = 'on' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_OP NOT IN ('INSERT','UPDATE') THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  v_tenant := NEW.tenant_id;
  v_cust   := NEW.customer_id;

  SELECT COALESCE(default_timezone, 'UTC') INTO v_tz
  FROM public.tenants WHERE id = v_tenant;

  v_from := (NEW.effective_from AT TIME ZONE v_tz)::date;

  SELECT (h.effective_from AT TIME ZONE v_tz)::date
    INTO v_to
  FROM public.shipping_cost_history h
  WHERE h.tenant_id = v_tenant
    AND h.customer_id = v_cust
    AND h.effective_from > NEW.effective_from
  ORDER BY h.effective_from
  LIMIT 1;

  UPDATE public.order_items oi
  SET shipping_cost = NEW.shipping_cost
  FROM public.orders o
  WHERE o.id = oi.order_id
    AND o.tenant_id = v_tenant
    AND o.customer_id = v_cust
    AND o.order_date >= v_from
    AND (v_to IS NULL OR o.order_date < v_to)
    AND o.shipping_cost IS NULL;

  RETURN NEW;
END;
$fn$;

-- Every recorded amount of a customer's orders: lines (qty, price, costs, delivered)
-- and the orders' own overrides, dates and delivery figures.
CREATE OR REPLACE FUNCTION customer_order_fingerprint(p_customer uuid) RETURNS text
LANGUAGE sql STABLE AS $fp$
  SELECT md5(
    COALESCE((SELECT string_agg(concat_ws('|', o.id, o.order_date, o.product_cost, o.shipping_cost,
                                          o.delivered, o.delivered_quantity, o.delivered_at), ';' ORDER BY o.id)
                FROM orders o WHERE o.customer_id = p_customer), '')
    || '#' ||
    COALESCE((SELECT string_agg(concat_ws('|', oi.id, oi.qty, oi.unit_price, oi.product_cost, oi.shipping_cost,
                                          oi.cost, oi.delivered_qty), ';' ORDER BY oi.id)
                FROM order_items oi JOIN orders o ON o.id = oi.order_id
               WHERE o.customer_id = p_customer), '')
  )
$fp$;

-- The same for a supplier's supply orders: lines (qty, costs, stage quantities) and
-- the orders' dates and stage flags.
CREATE OR REPLACE FUNCTION supplier_order_fingerprint(p_tenant uuid, p_supplier uuid) RETURNS text
LANGUAGE sql STABLE AS $fp$
  SELECT md5(
    COALESCE((SELECT string_agg(concat_ws('|', os.id, os.order_date, os.delivered, os.delivery_date, os.received,
                                          os.received_date, os.in_customs, os.in_customs_date, os.est_delivery_date),
                                ';' ORDER BY os.id)
                FROM orders_suppliers os WHERE os.tenant_id = p_tenant AND os.supplier_id = p_supplier), '')
    || '#' ||
    COALESCE((SELECT string_agg(concat_ws('|', ois.id, ois.qty, ois.product_cost, ois.shipping_cost,
                                          ois.qty_shipped, ois.qty_in_customs, ois.qty_received), ';' ORDER BY ois.id)
                FROM order_items_suppliers ois JOIN orders_suppliers os ON os.id = ois.order_id
               WHERE os.tenant_id = p_tenant AND os.supplier_id = p_supplier), '')
  )
$fp$;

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
  before_fp text;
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
  before_fp := customer_order_fingerprint(p_customer);
  PERFORM branch_move_payroll_begin();   -- db/113/116 guard: nothing is recalculated from here on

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

  PERFORM set_config('app.branch_move', 'off', true);
  IF customer_order_fingerprint(p_customer) IS DISTINCT FROM before_fp THEN
    RAISE EXCEPTION 'move check failed: recorded order amounts or costs would change; nothing was moved';
  END IF;
  IF branch_check_total() > before_checks THEN
    RAISE EXCEPTION 'move check failed: records that belong together would end up in different branches; nothing was moved';
  END IF;
  RETURN res;
END $$;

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
  before_fp text;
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
  before_fp := supplier_order_fingerprint(p_tenant, p_supplier);
  PERFORM branch_move_payroll_begin();   -- db/113/116 guard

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

  PERFORM set_config('app.branch_move', 'off', true);
  IF supplier_order_fingerprint(p_tenant, p_supplier) IS DISTINCT FROM before_fp THEN
    RAISE EXCEPTION 'move check failed: recorded supply order amounts or dates would change; nothing was moved';
  END IF;
  IF branch_check_total() > before_checks THEN
    RAISE EXCEPTION 'move check failed: records that belong together would end up in different branches; nothing was moved';
  END IF;
  RETURN res;
END $$;

-- Check after running (read only):
--   SELECT (SELECT count(*) FROM pg_proc WHERE proname IN ('blv_set_order_item_amounts', '_compat_mirror_cost',
--             'after_product_cost_history_change', 'after_shipping_cost_history_change')
--             AND prosrc LIKE '%app.branch_move%') AS guarded,
--          (SELECT count(*) FROM pg_proc WHERE proname IN ('branch_move_customer', 'branch_move_supplier')
--             AND prosrc LIKE '%order_fingerprint%') AS moves_checked;
--   -- expect: 4, 2

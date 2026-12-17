-- db/107_audit_checks.sql
-- Step 4 of the branch model: one database function that runs every consistency
-- check, for the nightly audit (scheduled-audit.mjs) and for running by hand:
--
--   SELECT * FROM audit_checks() WHERE bad_rows <> 0;   -- no rows = all clean
--
-- area 'tenant': the 54 cross-account checks of db/audit_cross_tenant.sql (a row
--   pointing at another account's data, or a child whose account differs from its
--   parent's).
-- area 'branch': records that move as a group must share a branch: an order with
--   its lines, partner splits, payments, returns, delivery events and payment
--   links; a booking with its order, participants and payment records; a time
--   entry with its breaks; a supply order with its lines, stage events and
--   supplier payments; a customer with their notes, messages, links, saved cards,
--   offers and hours (decided 2026-12-16, .claude/docs/branch-model.md).
--   Deliberately NOT checked: stock (warehouse_deliveries, inventory_units,
--   unit_coverage) may sit in another branch than its order ("fulfilled from that
--   warehouse"); orders vs their customer and time entries vs their employee may
--   differ after a dated move. A branch from another account, or a missing branch,
--   cannot be stored at all (account+branch references, db/92; NOT NULL, db/94).
--
-- Each check runs on its own: one that fails (a renamed column, say) reports
-- bad_rows -1 and the error in `error`, and the rest still run. Read only.
--
-- Additive: one function, no table or column changes. Safe to re-run.

CREATE OR REPLACE FUNCTION audit_checks()
RETURNS TABLE (area text, check_name text, bad_rows bigint, error text)
LANGUAGE plpgsql STABLE AS $fn$
DECLARE
  checks text[][] := ARRAY[
    ARRAY['tenant', 'order_items.product_id -> products', 'SELECT count(*) FROM order_items oi JOIN orders o ON o.id = oi.order_id JOIN products p ON p.id = oi.product_id WHERE p.tenant_id <> o.tenant_id'],
    ARRAY['tenant', 'order_items.service_id -> services', 'SELECT count(*) FROM order_items oi JOIN orders o ON o.id = oi.order_id JOIN services s ON s.id = oi.service_id WHERE s.tenant_id <> o.tenant_id'],
    ARRAY['tenant', 'order_items.covers_product_id -> products', 'SELECT count(*) FROM order_items oi JOIN orders o ON o.id = oi.order_id JOIN products p ON p.id = oi.covers_product_id WHERE p.tenant_id <> o.tenant_id'],
    ARRAY['tenant', 'order_items.unit_id -> inventory_units', 'SELECT count(*) FROM order_items oi JOIN orders o ON o.id = oi.order_id JOIN inventory_units u ON u.id = oi.unit_id WHERE u.tenant_id <> o.tenant_id'],
    ARRAY['tenant', 'order_partners.partner_id -> partners', 'SELECT count(*) FROM order_partners op JOIN orders o ON o.id = op.order_id JOIN partners pa ON pa.id = op.partner_id WHERE pa.tenant_id <> o.tenant_id'],
    ARRAY['tenant', 'customers.partner_id -> partners', 'SELECT count(*) FROM customers c JOIN partners pa ON pa.id = c.partner_id WHERE pa.tenant_id <> c.tenant_id'],
    ARRAY['tenant', 'bookings.service_id -> services', 'SELECT count(*) FROM bookings b JOIN services s ON s.id = b.service_id WHERE s.tenant_id <> b.tenant_id'],
    ARRAY['tenant', 'services.product_id -> products', 'SELECT count(*) FROM services s JOIN products p ON p.id = s.product_id WHERE p.tenant_id <> s.tenant_id'],
    ARRAY['tenant', 'customer_product_offers.product_id -> products', 'SELECT count(*) FROM customer_product_offers cpo JOIN products p ON p.id = cpo.product_id WHERE p.tenant_id <> cpo.tenant_id'],
    ARRAY['tenant', 'customer_service_offers.service_id -> services', 'SELECT count(*) FROM customer_service_offers cso JOIN services s ON s.id = cso.service_id WHERE s.tenant_id <> cso.tenant_id'],
    ARRAY['tenant', 'customer_service_availability.service_id -> services', 'SELECT count(*) FROM customer_service_availability csa JOIN services s ON s.id = csa.service_id WHERE s.tenant_id <> csa.tenant_id'],
    ARRAY['tenant', 'inventory_units.product_id -> products', 'SELECT count(*) FROM inventory_units u JOIN products p ON p.id = u.product_id WHERE p.tenant_id <> u.tenant_id'],
    ARRAY['tenant', 'inventory_units.order_item_id -> orders', 'SELECT count(*) FROM inventory_units u JOIN order_items oi ON oi.id = u.order_item_id JOIN orders o ON o.id = oi.order_id WHERE o.tenant_id <> u.tenant_id'],
    ARRAY['tenant', 'unit_coverage.coverage_product_id -> products', 'SELECT count(*) FROM unit_coverage uc JOIN products p ON p.id = uc.coverage_product_id WHERE p.tenant_id <> uc.tenant_id'],
    ARRAY['tenant', 'unit_coverage.unit_id -> inventory_units', 'SELECT count(*) FROM unit_coverage uc JOIN inventory_units u ON u.id = uc.unit_id WHERE u.tenant_id <> uc.tenant_id'],
    ARRAY['tenant', 'unit_coverage.order_item_id -> orders', 'SELECT count(*) FROM unit_coverage uc JOIN order_items oi ON oi.id = uc.order_item_id JOIN orders o ON o.id = oi.order_id WHERE o.tenant_id <> uc.tenant_id'],
    ARRAY['tenant', 'product_boms.product_id -> products', 'SELECT count(*) FROM product_boms pb JOIN products p ON p.id = pb.product_id WHERE p.tenant_id <> pb.tenant_id'],
    ARRAY['tenant', 'bom_items.input_product_id -> products', 'SELECT count(*) FROM bom_items bi JOIN product_boms pb ON pb.id = bi.bom_id JOIN products p ON p.id = bi.input_product_id WHERE p.tenant_id <> pb.tenant_id'],
    ARRAY['tenant', 'order_items_suppliers.product_id -> products', 'SELECT count(*) FROM order_items_suppliers ois JOIN products p ON p.id = ois.product_id WHERE p.tenant_id <> ois.tenant_id'],
    ARRAY['tenant', 'partner_payments.partner_id -> partners', 'SELECT count(*) FROM partner_payments pp JOIN partners pa ON pa.id = pp.partner_id WHERE pa.tenant_id <> pp.tenant_id'],
    ARRAY['tenant', 'partner_payments.order_id -> orders', 'SELECT count(*) FROM partner_payments pp JOIN orders o ON o.id = pp.order_id WHERE o.tenant_id <> pp.tenant_id'],
    ARRAY['tenant', 'return_partner_adjustments.partner_id -> partners', 'SELECT count(*) FROM return_partner_adjustments rpa JOIN returns r ON r.id = rpa.return_id JOIN partners pa ON pa.id = rpa.partner_id WHERE pa.tenant_id <> r.tenant_id'],
    ARRAY['tenant', 'return_items.product_id -> products', 'SELECT count(*) FROM return_items ri JOIN returns r ON r.id = ri.return_id JOIN products p ON p.id = ri.product_id WHERE p.tenant_id <> r.tenant_id'],
    ARRAY['tenant', 'return_items.order_item_id -> orders', 'SELECT count(*) FROM return_items ri JOIN returns r ON r.id = ri.return_id JOIN order_items oi ON oi.id = ri.order_item_id JOIN orders o ON o.id = oi.order_id WHERE o.tenant_id <> r.tenant_id'],
    ARRAY['tenant', 'tenant_hidden_products.product_id -> products', 'SELECT count(*) FROM tenant_hidden_products thp JOIN products p ON p.id = thp.product_id WHERE p.tenant_id <> thp.tenant_id'],
    ARRAY['tenant', 'order_page_products.product_id -> products', 'SELECT count(*) FROM order_page_products opp JOIN products p ON p.id = opp.product_id WHERE p.tenant_id <> opp.tenant_id'],
    ARRAY['tenant', 'tenant_hidden_partners.partner_id -> partners', 'SELECT count(*) FROM tenant_hidden_partners thp JOIN partners pa ON pa.id = thp.partner_id WHERE pa.tenant_id <> thp.tenant_id'],
    ARRAY['tenant', 'tenant_partner_sort.partner_id -> partners', 'SELECT count(*) FROM tenant_partner_sort tps JOIN partners pa ON pa.id = tps.partner_id WHERE pa.tenant_id <> tps.tenant_id'],
    ARRAY['tenant', 'orders.customer_id -> customers', 'SELECT count(*) FROM orders o JOIN customers c ON c.id = o.customer_id WHERE c.tenant_id <> o.tenant_id'],
    ARRAY['tenant', 'payments.customer_id -> customers', 'SELECT count(*) FROM payments p JOIN customers c ON c.id = p.customer_id WHERE c.tenant_id <> p.tenant_id'],
    ARRAY['tenant', 'payments.order_id -> orders', 'SELECT count(*) FROM payments p JOIN orders o ON o.id = p.order_id WHERE o.tenant_id <> p.tenant_id'],
    ARRAY['tenant', 'payments.booking_id -> bookings', 'SELECT count(*) FROM payments p JOIN bookings b ON b.id = p.booking_id WHERE b.tenant_id <> p.tenant_id'],
    ARRAY['tenant', 'invoices.customer_id -> customers', 'SELECT count(*) FROM invoices i JOIN customers c ON c.id = i.customer_id WHERE c.tenant_id <> i.tenant_id'],
    ARRAY['tenant', 'returns.customer_id -> customers', 'SELECT count(*) FROM returns r JOIN customers c ON c.id = r.customer_id WHERE c.tenant_id <> r.tenant_id'],
    ARRAY['tenant', 'returns.order_id -> orders', 'SELECT count(*) FROM returns r JOIN orders o ON o.id = r.order_id WHERE o.tenant_id <> r.tenant_id'],
    ARRAY['tenant', 'bookings.customer_id -> customers', 'SELECT count(*) FROM bookings b JOIN customers c ON c.id = b.customer_id WHERE c.tenant_id <> b.tenant_id'],
    ARRAY['tenant', 'order_delivery_events.order_id -> orders', 'SELECT count(*) FROM order_delivery_events ode JOIN orders o ON o.id = ode.order_id WHERE o.tenant_id <> ode.tenant_id'],
    ARRAY['tenant', 'order_payment_links.order_id -> orders', 'SELECT count(*) FROM order_payment_links opl JOIN orders o ON o.id = opl.order_id WHERE o.tenant_id <> opl.tenant_id'],
    ARRAY['tenant', 'customer_notes.customer_id -> customers', 'SELECT count(*) FROM customer_notes cn JOIN customers c ON c.id = cn.customer_id WHERE c.tenant_id <> cn.tenant_id'],
    ARRAY['tenant', 'customer_links.customer_id -> customers', 'SELECT count(*) FROM customer_links cl JOIN customers c ON c.id = cl.customer_id WHERE c.tenant_id <> cl.tenant_id'],
    ARRAY['tenant', 'customer_messages.customer_id -> customers', 'SELECT count(*) FROM customer_messages cm JOIN customers c ON c.id = cm.customer_id WHERE c.tenant_id <> cm.tenant_id'],
    ARRAY['tenant', 'customer_payment_tokens.customer_id -> customers', 'SELECT count(*) FROM customer_payment_tokens cpt JOIN customers c ON c.id = cpt.customer_id WHERE c.tenant_id <> cpt.tenant_id'],
    ARRAY['tenant', 'shipping_cost_history.customer_id -> customers', 'SELECT count(*) FROM shipping_cost_history sch JOIN customers c ON c.id = sch.customer_id WHERE c.tenant_id <> sch.tenant_id'],
    ARRAY['tenant', 'booking_participants.customer_id -> customers', 'SELECT count(*) FROM booking_participants bp JOIN customers c ON c.id = bp.customer_id WHERE c.tenant_id <> bp.tenant_id'],
    ARRAY['tenant', 'booking_participants.booking_id -> bookings', 'SELECT count(*) FROM booking_participants bp JOIN bookings b ON b.id = bp.booking_id WHERE b.tenant_id <> bp.tenant_id'],
    ARRAY['tenant', 'booking_customer_links.customer_id -> customers', 'SELECT count(*) FROM booking_customer_links bcl JOIN customers c ON c.id = bcl.customer_id WHERE c.tenant_id <> bcl.tenant_id'],
    ARRAY['tenant', 'message_jobs.customer_id -> customers', 'SELECT count(*) FROM message_jobs mj JOIN customers c ON c.id = mj.customer_id WHERE c.tenant_id <> mj.tenant_id'],
    ARRAY['tenant', 'message_jobs.booking_id -> bookings', 'SELECT count(*) FROM message_jobs mj JOIN bookings b ON b.id = mj.booking_id WHERE b.tenant_id <> mj.tenant_id'],
    ARRAY['tenant', 'customer_product_offers.customer_id -> customers', 'SELECT count(*) FROM customer_product_offers cpo JOIN customers c ON c.id = cpo.customer_id WHERE c.tenant_id <> cpo.tenant_id'],
    ARRAY['tenant', 'customer_service_offers.customer_id -> customers', 'SELECT count(*) FROM customer_service_offers cso JOIN customers c ON c.id = cso.customer_id WHERE c.tenant_id <> cso.tenant_id'],
    ARRAY['tenant', 'customer_service_availability.customer_id -> customers', 'SELECT count(*) FROM customer_service_availability csa JOIN customers c ON c.id = csa.customer_id WHERE c.tenant_id <> csa.tenant_id'],
    ARRAY['tenant', 'tenant_customer_sort.customer_id -> customers', 'SELECT count(*) FROM tenant_customer_sort tcs JOIN customers c ON c.id = tcs.customer_id WHERE c.tenant_id <> tcs.tenant_id'],
    ARRAY['tenant', 'tenant_hidden_customers.customer_id -> customers', 'SELECT count(*) FROM tenant_hidden_customers thc JOIN customers c ON c.id = thc.customer_id WHERE c.tenant_id <> thc.tenant_id'],
    ARRAY['tenant', 'order_items_suppliers.order_id -> orders_suppliers', 'SELECT count(*) FROM order_items_suppliers ois JOIN orders_suppliers os ON os.id = ois.order_id WHERE os.tenant_id <> ois.tenant_id'],
    ARRAY['branch', 'order_items.order_id -> orders', 'SELECT count(*) FROM order_items c JOIN orders p ON p.id = c.order_id WHERE c.branch_id IS DISTINCT FROM p.branch_id'],
    ARRAY['branch', 'order_partners.order_id -> orders', 'SELECT count(*) FROM order_partners c JOIN orders p ON p.id = c.order_id WHERE c.branch_id IS DISTINCT FROM p.branch_id'],
    ARRAY['branch', 'return_items.return_id -> returns', 'SELECT count(*) FROM return_items c JOIN returns p ON p.id = c.return_id WHERE c.branch_id IS DISTINCT FROM p.branch_id'],
    ARRAY['branch', 'return_partner_adjustments.return_id -> returns', 'SELECT count(*) FROM return_partner_adjustments c JOIN returns p ON p.id = c.return_id WHERE c.branch_id IS DISTINCT FROM p.branch_id'],
    ARRAY['branch', 'purchase_order_items.po_id -> purchase_orders', 'SELECT count(*) FROM purchase_order_items c JOIN purchase_orders p ON p.id = c.po_id WHERE c.branch_id IS DISTINCT FROM p.branch_id'],
    ARRAY['branch', 'customer_message_notifications.message_id -> customer_messages', 'SELECT count(*) FROM customer_message_notifications c JOIN customer_messages p ON p.id = c.message_id WHERE c.branch_id IS DISTINCT FROM p.branch_id'],
    ARRAY['branch', 'payments.order_id -> orders', 'SELECT count(*) FROM payments c JOIN orders p ON p.id = c.order_id WHERE c.branch_id IS DISTINCT FROM p.branch_id'],
    ARRAY['branch', 'returns.order_id -> orders', 'SELECT count(*) FROM returns c JOIN orders p ON p.id = c.order_id WHERE c.branch_id IS DISTINCT FROM p.branch_id'],
    ARRAY['branch', 'order_delivery_events.order_id -> orders', 'SELECT count(*) FROM order_delivery_events c JOIN orders p ON p.id = c.order_id WHERE c.branch_id IS DISTINCT FROM p.branch_id'],
    ARRAY['branch', 'order_payment_links.order_id -> orders', 'SELECT count(*) FROM order_payment_links c JOIN orders p ON p.id = c.order_id WHERE c.branch_id IS DISTINCT FROM p.branch_id'],
    ARRAY['branch', 'partner_payments.order_id -> orders', 'SELECT count(*) FROM partner_payments c JOIN orders p ON p.id = c.order_id WHERE c.branch_id IS DISTINCT FROM p.branch_id'],
    ARRAY['branch', 'bookings.order_id -> orders', 'SELECT count(*) FROM bookings c JOIN orders p ON p.id = c.order_id WHERE c.branch_id IS DISTINCT FROM p.branch_id'],
    ARRAY['branch', 'payment_obligations.booking_id -> bookings', 'SELECT count(*) FROM payment_obligations c JOIN bookings p ON p.id = c.booking_id WHERE c.branch_id IS DISTINCT FROM p.branch_id'],
    ARRAY['branch', 'payment_transactions.booking_id -> bookings', 'SELECT count(*) FROM payment_transactions c JOIN bookings p ON p.id = c.booking_id WHERE c.branch_id IS DISTINCT FROM p.branch_id'],
    ARRAY['branch', 'booking_participants.booking_id -> bookings', 'SELECT count(*) FROM booking_participants c JOIN bookings p ON p.id = c.booking_id WHERE c.branch_id IS DISTINCT FROM p.branch_id'],
    ARRAY['branch', 'time_entry_breaks.time_entry_id -> time_entries', 'SELECT count(*) FROM time_entry_breaks c JOIN time_entries p ON p.id = c.time_entry_id WHERE c.branch_id IS DISTINCT FROM p.branch_id'],
    ARRAY['branch', 'cash_transaction_log.transaction_id -> cash_transactions', 'SELECT count(*) FROM cash_transaction_log c JOIN cash_transactions p ON p.id = c.transaction_id WHERE c.branch_id IS DISTINCT FROM p.branch_id'],
    ARRAY['branch', 'order_items_suppliers.order_id -> orders_suppliers', 'SELECT count(*) FROM order_items_suppliers c JOIN orders_suppliers p ON p.id = c.order_id WHERE c.branch_id IS DISTINCT FROM p.branch_id'],
    ARRAY['branch', 'order_supplier_stage_events.supplier_order_id -> orders_suppliers', 'SELECT count(*) FROM order_supplier_stage_events c JOIN orders_suppliers p ON p.id = c.supplier_order_id WHERE c.branch_id IS DISTINCT FROM p.branch_id'],
    ARRAY['branch', 'supplier_payments.order_id -> orders_suppliers', 'SELECT count(*) FROM supplier_payments c JOIN orders_suppliers p ON p.id = c.order_id WHERE c.branch_id IS DISTINCT FROM p.branch_id'],
    ARRAY['branch', 'partner_to_partner_debt_payments.partner_payment_id -> partner_payments', 'SELECT count(*) FROM partner_to_partner_debt_payments c JOIN partner_payments p ON p.id = c.partner_payment_id WHERE c.branch_id IS DISTINCT FROM p.branch_id'],
    ARRAY['branch', 'customer_notes.customer_id -> customers', 'SELECT count(*) FROM customer_notes c JOIN customers p ON p.id = c.customer_id WHERE c.branch_id IS DISTINCT FROM p.branch_id'],
    ARRAY['branch', 'customer_messages.customer_id -> customers', 'SELECT count(*) FROM customer_messages c JOIN customers p ON p.id = c.customer_id WHERE c.branch_id IS DISTINCT FROM p.branch_id'],
    ARRAY['branch', 'customer_links.customer_id -> customers', 'SELECT count(*) FROM customer_links c JOIN customers p ON p.id = c.customer_id WHERE c.branch_id IS DISTINCT FROM p.branch_id'],
    ARRAY['branch', 'customer_payment_tokens.customer_id -> customers', 'SELECT count(*) FROM customer_payment_tokens c JOIN customers p ON p.id = c.customer_id WHERE c.branch_id IS DISTINCT FROM p.branch_id'],
    ARRAY['branch', 'customer_product_offers.customer_id -> customers', 'SELECT count(*) FROM customer_product_offers c JOIN customers p ON p.id = c.customer_id WHERE c.branch_id IS DISTINCT FROM p.branch_id'],
    ARRAY['branch', 'customer_service_offers.customer_id -> customers', 'SELECT count(*) FROM customer_service_offers c JOIN customers p ON p.id = c.customer_id WHERE c.branch_id IS DISTINCT FROM p.branch_id'],
    ARRAY['branch', 'customer_service_availability.customer_id -> customers', 'SELECT count(*) FROM customer_service_availability c JOIN customers p ON p.id = c.customer_id WHERE c.branch_id IS DISTINCT FROM p.branch_id'],
    ARRAY['branch', 'booking_customer_links.customer_id -> customers', 'SELECT count(*) FROM booking_customer_links c JOIN customers p ON p.id = c.customer_id WHERE c.branch_id IS DISTINCT FROM p.branch_id']
  ];
  n bigint;
BEGIN
  FOR i IN 1 .. array_length(checks, 1) LOOP
    area := checks[i][1]; check_name := checks[i][2]; error := NULL;
    BEGIN
      EXECUTE checks[i][3] INTO n;
      bad_rows := n;
    EXCEPTION WHEN others THEN
      bad_rows := -1; error := SQLERRM;
    END;
    RETURN NEXT;
  END LOOP;
END $fn$;

-- Check after running: every check ran, and how many found problems.
--   SELECT count(*) AS checks,
--          count(*) FILTER (WHERE bad_rows > 0) AS with_problems,
--          count(*) FILTER (WHERE bad_rows < 0) AS broken
--     FROM audit_checks();
--   -- expect: checks 83, with_problems 0, broken 0
--   -- (anything else: SELECT * FROM audit_checks() WHERE bad_rows <> 0;)

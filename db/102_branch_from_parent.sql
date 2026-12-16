-- db/102_branch_from_parent.sql
-- Branch model, before a second branch: records that belong to something take
-- that thing's branch. See .claude/docs/branch-model.md.
--
-- Today every table with tenant_id gets "the account's only branch" when an insert
-- names none (branch_default_from_account, db/93), and with two branches that
-- refuses the insert. Most of those records have a parent that already carries a
-- branch: a payment its order, a time entry its employee, a supply order line its
-- supply order. This gives those tables a trigger that takes the branch from the
-- first parent it finds, in the order listed, and only then falls back to the old
-- rule (the account's only branch, else refuse).
--
-- Records with no parent (orders, customers, employees, costs, ...) keep the old
-- rule; the app names their branch (the next commits).
--
-- With one branch per account nothing changes: the parent's branch is the only
-- branch. Safe to re-run. One transaction: if anything fails, nothing changes.

BEGIN;

-- TG_ARGV: pairs of (parent table, column in NEW holding the parent's id), tried
-- in order. A missing column reads as NULL and is skipped.
CREATE OR REPLACE FUNCTION branch_default_inherit() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  i   int := 0;
  pid text;
  b   uuid;
  n   int;
  ids uuid[];
BEGIN
  IF NEW.branch_id IS NOT NULL THEN
    RETURN NEW;
  END IF;
  WHILE i + 1 < TG_NARGS LOOP
    pid := to_jsonb(NEW) ->> TG_ARGV[i + 1];
    IF pid IS NOT NULL THEN
      EXECUTE format('SELECT branch_id FROM %s WHERE id = $1', TG_ARGV[i]) INTO b USING pid::uuid;
      IF b IS NOT NULL THEN
        NEW.branch_id := b;
        RETURN NEW;
      END IF;
    END IF;
    i := i + 2;
  END LOOP;
  -- No parent with a branch: the account's only branch, as before (db/93).
  IF NEW.tenant_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT count(*), array_agg(id) INTO n, ids FROM branches WHERE tenant_id = NEW.tenant_id;
  IF n = 1 THEN
    NEW.branch_id := ids[1];
  ELSIF n > 1 THEN
    RAISE EXCEPTION 'branch_id is required on %: the account has % branches and no parent names one', TG_TABLE_NAME, n;
  END IF;
  RETURN NEW;
END $$;

DO $$
DECLARE
  -- table, then (parent table, column) pairs in the order they are tried
  map text[][] := ARRAY[
    ['public.payments',                      'public.orders,order_id,public.bookings,booking_id,public.customers,customer_id'],
    ['public.returns',                       'public.orders,order_id,public.customers,customer_id'],
    ['public.order_delivery_events',         'public.orders,order_id'],
    ['public.order_payment_links',           'public.orders,order_id'],
    ['public.invoices',                      'public.customers,customer_id'],
    ['public.payment_obligations',           'public.bookings,booking_id'],
    ['public.payment_transactions',          'public.bookings,booking_id,public.payment_obligations,obligation_id'],
    ['public.customer_notes',                'public.customers,customer_id'],
    ['public.customer_messages',             'public.customers,customer_id'],
    ['public.customer_links',                'public.customers,customer_id'],
    ['public.customer_payment_tokens',       'public.customers,customer_id'],
    ['public.customer_product_offers',       'public.customers,customer_id'],
    ['public.customer_service_offers',       'public.customers,customer_id'],
    ['public.customer_service_availability', 'public.customers,customer_id'],
    ['public.booking_customer_links',        'public.customers,customer_id'],
    ['public.booking_participants',          'public.bookings,booking_id'],
    ['public.time_entries',                  'public.employees,employee_id'],
    ['public.time_entry_breaks',             'public.time_entries,time_entry_id'],
    ['public.salary_cost_history',           'public.employees,employee_id'],
    ['public.employee_sessions',             'public.employees,employee_id'],
    ['public.cash_transaction_log',          'public.cash_transactions,transaction_id'],
    ['public.order_items_suppliers',         'public.orders_suppliers,order_id'],
    ['public.order_supplier_stage_events',   'public.orders_suppliers,supplier_order_id'],
    ['public.warehouse_deliveries',          'public.orders,order_id,public.orders_suppliers,order_supplier_id,public.labor_production,source_production_id'],
    ['public.unit_coverage',                 'public.order_items,order_item_id'],
    ['public.inventory_units',               'public.orders_suppliers,supplier_order_id,public.order_items,order_item_id'],
    ['public.tenant_customer_sort',          'public.customers,customer_id'],
    ['public.tenant_hidden_customers',       'public.customers,customer_id']
  ];
  args text;
BEGIN
  FOR i IN 1 .. array_length(map, 1) LOOP
    CONTINUE WHEN to_regclass(map[i][1]) IS NULL;
    SELECT string_agg(quote_literal(a), ', ' ORDER BY n) INTO args
      FROM unnest(string_to_array(map[i][2], ',')) WITH ORDINALITY AS u(a, n);
    EXECUTE format('DROP TRIGGER IF EXISTS branch_default ON %s', map[i][1]);
    EXECUTE format('CREATE TRIGGER branch_default BEFORE INSERT ON %s
                      FOR EACH ROW EXECUTE FUNCTION branch_default_inherit(%s)', map[i][1], args);
  END LOOP;
END $$;

COMMIT;

-- Check after running: 28 tables now inherit from a parent.
--   SELECT count(*) AS inheriting
--     FROM pg_trigger tg JOIN pg_proc p ON p.oid = tg.tgfoid
--    WHERE tg.tgname = 'branch_default' AND p.proname = 'branch_default_inherit';
--   -- expect: inheriting 28 (fewer only if a listed table does not exist)

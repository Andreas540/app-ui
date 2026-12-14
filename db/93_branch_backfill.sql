-- 93_branch_backfill.sql
-- Branch model, step 2a: one branch per account, every existing row assigned to it,
-- and the rules that keep new rows getting a branch while the app sends none.
-- See .claude/docs/branch-model.md. Step 2b (db/94) makes branch_id NOT NULL after
-- the check at the bottom of this file shows nothing is missing.
--
-- Invisible: with one branch per account, every query returns what it did before.
-- Safe to re-run: branches are created only where an account has none; only rows
-- whose branch_id is still NULL are filled.
--
-- Run in a quiet moment on production: the backfill (part 4) briefly locks the
-- branch tables while it runs. It is a single transaction: if anything fails,
-- nothing changes.
--
-- Parts:
--   1. One branch per account (named after the account), and one for every account
--      created from now on.
--   2. The step 1 branch references become DEFERRABLE INITIALLY IMMEDIATE. In normal
--      use they still check every statement; only the account merge (step 5) asks a
--      transaction to check at commit instead.
--   3. New rows without a branch get one: the account's branch when it has exactly
--      one (refused when it has several: never a silent guess), or the parent's
--      branch for the six tables that have no tenant_id.
--   4. Backfill existing rows, with each table's own triggers switched off for the
--      duration, so no recalculation trigger (time entry totals, order item amounts,
--      salary history) runs on rows whose only change is the new branch_id.

-- ── 1. Branches ───────────────────────────────────────────────────────────────
INSERT INTO branches (tenant_id, name)
SELECT t.id, COALESCE(NULLIF(t.name, ''), 'Main')
  FROM tenants t
 WHERE NOT EXISTS (SELECT 1 FROM branches b WHERE b.tenant_id = t.id);

CREATE OR REPLACE FUNCTION branch_for_new_tenant() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO branches (tenant_id, name) VALUES (NEW.id, COALESCE(NULLIF(NEW.name, ''), 'Main'));
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS branch_for_new_tenant ON tenants;
CREATE TRIGGER branch_for_new_tenant
  AFTER INSERT ON tenants
  FOR EACH ROW EXECUTE FUNCTION branch_for_new_tenant();

-- ── 2. Deferrable branch references ──────────────────────────────────────────
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT c.conrelid::regclass AS tbl, c.conname
      FROM pg_constraint c
     WHERE c.contype = 'f'
       AND c.confrelid = 'branches'::regclass
       AND c.conname LIKE '%\_branch\_fk'
       AND NOT c.condeferrable
  LOOP
    EXECUTE format('ALTER TABLE %s ALTER CONSTRAINT %I DEFERRABLE INITIALLY IMMEDIATE',
                   r.tbl, r.conname);
  END LOOP;
END $$;

-- ── 3. Branch for new rows ────────────────────────────────────────────────────
-- Tables with tenant_id: the account's only branch.
CREATE OR REPLACE FUNCTION branch_default_from_account() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  n   int;
  ids uuid[];
BEGIN
  IF NEW.branch_id IS NOT NULL OR NEW.tenant_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT count(*), array_agg(id) INTO n, ids FROM branches WHERE tenant_id = NEW.tenant_id;
  IF n = 1 THEN
    NEW.branch_id := ids[1];
  ELSIF n > 1 THEN
    RAISE EXCEPTION 'branch_id is required on %: the account has % branches', TG_TABLE_NAME, n;
  END IF;
  RETURN NEW;
END $$;

-- Tables without tenant_id: the parent's branch. TG_ARGV[0] = parent table,
-- TG_ARGV[1] = the column holding the parent's id.
CREATE OR REPLACE FUNCTION branch_default_from_parent() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE parent_id uuid;
BEGIN
  IF NEW.branch_id IS NOT NULL THEN
    RETURN NEW;
  END IF;
  parent_id := (to_jsonb(NEW) ->> TG_ARGV[1])::uuid;
  IF parent_id IS NOT NULL THEN
    EXECUTE format('SELECT branch_id FROM %s WHERE id = $1', TG_ARGV[0])
      INTO NEW.branch_id USING parent_id;
  END IF;
  RETURN NEW;
END $$;

DO $$
DECLARE
  with_tenant text[] := ARRAY[
    'public.orders', 'public.payments', 'public.payment_transactions',
    'public.order_payment_links', 'public.invoices', 'public.payment_obligations',
    'public.order_delivery_events', 'public.returns',
    'public.customers', 'public.bookings', 'public.contact_messages',
    'public.customer_notes', 'public.customer_messages', 'public.customer_links',
    'public.customer_payment_tokens', 'public.customer_product_offers',
    'public.customer_service_offers', 'public.customer_service_availability',
    'public.booking_customer_links', 'public.booking_participants',
    'public.employees', 'public.time_entries', 'public.time_entry_breaks',
    'public.salary_cost_history', 'public.employee_sessions',
    'public.labor_production', 'public.unit_coverage', 'public.inventory_units',
    'public.warehouse_deliveries', 'public.production_shortages',
    'public.cash_transactions', 'public.cash_transaction_log', 'public.costs',
    'public.costs_recurring', 'public.supplier_payments', 'public.partner_payments',
    'public.partner_to_partner_debt_payments',
    'public.purchase_orders', 'public.orders_suppliers', 'public.order_items_suppliers',
    'public.order_supplier_stage_events',
    'public.order_counters', 'public.tenant_order_counters',
    'public.tenant_customer_sort', 'public.tenant_partner_sort',
    'public.tenant_hidden_customers', 'public.tenant_hidden_partners',
    'public.order_page_config', 'public.order_page_products',
    'public.service_availability',
    'pos.pos_locations'
  ];
  -- child table, parent table, parent id column
  children text[][] := ARRAY[
    ARRAY['public.order_items',                    'public.orders',            'order_id'],
    ARRAY['public.order_partners',                 'public.orders',            'order_id'],
    ARRAY['public.return_items',                   'public.returns',           'return_id'],
    ARRAY['public.return_partner_adjustments',     'public.returns',           'return_id'],
    ARRAY['public.purchase_order_items',           'public.purchase_orders',   'po_id'],
    ARRAY['public.customer_message_notifications', 'public.customer_messages', 'message_id']
  ];
  t text;
  i int;
BEGIN
  FOREACH t IN ARRAY with_tenant LOOP
    CONTINUE WHEN to_regclass(t) IS NULL;
    EXECUTE format('DROP TRIGGER IF EXISTS branch_default ON %s', t);
    EXECUTE format('CREATE TRIGGER branch_default BEFORE INSERT ON %s
                      FOR EACH ROW EXECUTE FUNCTION branch_default_from_account()', t);
  END LOOP;

  FOR i IN 1 .. array_length(children, 1) LOOP
    CONTINUE WHEN to_regclass(children[i][1]) IS NULL;
    EXECUTE format('DROP TRIGGER IF EXISTS branch_default ON %s', children[i][1]);
    EXECUTE format('CREATE TRIGGER branch_default BEFORE INSERT ON %s
                      FOR EACH ROW EXECUTE FUNCTION branch_default_from_parent(%L, %L)',
                   children[i][1], children[i][2], children[i][3]);
  END LOOP;
END $$;

-- ── 4. Backfill existing rows ─────────────────────────────────────────────────
DO $$
DECLARE
  with_tenant text[] := ARRAY[
    'public.orders', 'public.payments', 'public.payment_transactions',
    'public.order_payment_links', 'public.invoices', 'public.payment_obligations',
    'public.order_delivery_events', 'public.returns',
    'public.customers', 'public.bookings', 'public.contact_messages',
    'public.customer_notes', 'public.customer_messages', 'public.customer_links',
    'public.customer_payment_tokens', 'public.customer_product_offers',
    'public.customer_service_offers', 'public.customer_service_availability',
    'public.booking_customer_links', 'public.booking_participants',
    'public.employees', 'public.time_entries', 'public.time_entry_breaks',
    'public.salary_cost_history', 'public.employee_sessions',
    'public.labor_production', 'public.unit_coverage', 'public.inventory_units',
    'public.warehouse_deliveries', 'public.production_shortages',
    'public.cash_transactions', 'public.cash_transaction_log', 'public.costs',
    'public.costs_recurring', 'public.supplier_payments', 'public.partner_payments',
    'public.partner_to_partner_debt_payments',
    'public.purchase_orders', 'public.orders_suppliers', 'public.order_items_suppliers',
    'public.order_supplier_stage_events',
    'public.order_counters', 'public.tenant_order_counters',
    'public.tenant_customer_sort', 'public.tenant_partner_sort',
    'public.tenant_hidden_customers', 'public.tenant_hidden_partners',
    'public.order_page_config', 'public.order_page_products',
    'public.service_availability',
    'pos.pos_locations'
  ];
  children text[][] := ARRAY[
    ARRAY['public.order_items',                    'public.orders',            'order_id'],
    ARRAY['public.order_partners',                 'public.orders',            'order_id'],
    ARRAY['public.return_items',                   'public.returns',           'return_id'],
    ARRAY['public.return_partner_adjustments',     'public.returns',           'return_id'],
    ARRAY['public.purchase_order_items',           'public.purchase_orders',   'po_id'],
    ARRAY['public.customer_message_notifications', 'public.customer_messages', 'message_id']
  ];
  t text;
  i int;
BEGIN
  -- The backfill relies on exactly one branch per account
  IF EXISTS (SELECT 1 FROM branches GROUP BY tenant_id HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'An account has several branches; this backfill assumes one';
  END IF;

  FOREACH t IN ARRAY with_tenant LOOP
    CONTINUE WHEN to_regclass(t) IS NULL;
    -- USER = the table's own triggers; reference checks (system triggers) stay on
    EXECUTE format('ALTER TABLE %s DISABLE TRIGGER USER', t);
    EXECUTE format('UPDATE %s x SET branch_id = b.id FROM branches b
                     WHERE b.tenant_id = x.tenant_id AND x.branch_id IS NULL', t);
    EXECUTE format('ALTER TABLE %s ENABLE TRIGGER USER', t);
  END LOOP;

  -- Children after their parents, from the parent's branch
  FOR i IN 1 .. array_length(children, 1) LOOP
    CONTINUE WHEN to_regclass(children[i][1]) IS NULL;
    EXECUTE format('ALTER TABLE %s DISABLE TRIGGER USER', children[i][1]);
    EXECUTE format('UPDATE %s c SET branch_id = p.branch_id FROM %s p
                     WHERE p.id = c.%I AND c.branch_id IS NULL',
                   children[i][1], children[i][2], children[i][3]);
    EXECUTE format('ALTER TABLE %s ENABLE TRIGGER USER', children[i][1]);
  END LOOP;
END $$;

-- ── Check before db/94 ────────────────────────────────────────────────────────
-- Rows still without a branch, per table. Every count should be 0, except
-- contact_messages rows that have no account (tenant_id NULL): those have no branch
-- either, and db/94 leaves that one table's branch_id nullable.
--
-- SELECT c.table_schema, c.table_name,
--        (xpath('/row/n/text()', query_to_xml(format(
--           'SELECT count(*) AS n FROM %I.%I WHERE branch_id IS NULL',
--           c.table_schema, c.table_name), false, true, '')))[1]::text::int AS missing
--   FROM information_schema.columns c
--  WHERE c.column_name = 'branch_id'
--  ORDER BY missing DESC, 1, 2;

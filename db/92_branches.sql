-- 92_branches.sql
-- Branch model, step 1 (schema): the branches table, and a NULLABLE branch_id on
-- every table that belongs to a branch. See .claude/docs/branch-model.md.
--
-- Additive and invisible: no branch rows are created, every new column is NULL,
-- and no code reads them yet. The app behaves exactly as before. Step 2 creates one
-- branch per account, backfills every row to it, then sets NOT NULL.
--
-- Safe to re-run: IF NOT EXISTS everywhere, constraints added only when missing,
-- tables that do not exist are skipped.
--
-- The account boundary is enforced by the database where it can be: tables with a
-- tenant_id get a two-column reference (tenant_id, branch_id) -> branches(tenant_id,
-- id), so a row can never point at another account's branch. The six tables without
-- a tenant_id get a plain reference; their branch is copied from the parent by a
-- trigger in step 4.

CREATE TABLE IF NOT EXISTS branches (
  id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid        NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  name       text        NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT branches_tenant_id_id_uniq   UNIQUE (tenant_id, id),
  CONSTRAINT branches_tenant_id_name_uniq UNIQUE (tenant_id, name)
);

DO $$
DECLARE
  -- Tables with tenant_id: composite reference to branches(tenant_id, id)
  with_tenant text[] := ARRAY[
    -- Sales
    'public.orders', 'public.payments', 'public.payment_transactions',
    'public.order_payment_links', 'public.invoices', 'public.payment_obligations',
    'public.order_delivery_events', 'public.returns',
    -- Customers
    'public.customers', 'public.bookings', 'public.contact_messages',
    'public.customer_notes', 'public.customer_messages', 'public.customer_links',
    'public.customer_payment_tokens', 'public.customer_product_offers',
    'public.customer_service_offers', 'public.customer_service_availability',
    'public.booking_customer_links', 'public.booking_participants',
    -- People and payroll
    'public.employees', 'public.time_entries', 'public.time_entry_breaks',
    'public.salary_cost_history', 'public.employee_sessions',
    -- Production and inventory
    'public.labor_production', 'public.unit_coverage', 'public.inventory_units',
    'public.warehouse_deliveries', 'public.production_shortages',
    -- Money
    'public.cash_transactions', 'public.cash_transaction_log', 'public.costs',
    'public.costs_recurring', 'public.supplier_payments', 'public.partner_payments',
    'public.partner_to_partner_debt_payments',
    -- Purchasing
    'public.purchase_orders', 'public.orders_suppliers', 'public.order_items_suppliers',
    'public.order_supplier_stage_events',
    -- Numbering
    'public.order_counters', 'public.tenant_order_counters',
    -- Per-branch lists and public pages (decided 2026-12-14)
    'public.tenant_customer_sort', 'public.tenant_partner_sort',
    'public.tenant_hidden_customers', 'public.tenant_hidden_partners',
    'public.order_page_config', 'public.order_page_products',
    'public.service_availability',
    -- POS: each POS location maps to a branch
    'pos.pos_locations'
  ];
  -- Tables without tenant_id: plain reference; branch copied from the parent (step 4)
  without_tenant text[] := ARRAY[
    'public.order_items', 'public.order_partners', 'public.return_items',
    'public.return_partner_adjustments', 'public.purchase_order_items',
    'public.customer_message_notifications'
  ];
  t     text;
  cname text;
BEGIN
  FOREACH t IN ARRAY with_tenant || without_tenant LOOP
    IF to_regclass(t) IS NULL THEN
      RAISE NOTICE 'skipped % (table does not exist)', t;
      CONTINUE;
    END IF;

    EXECUTE format('ALTER TABLE %s ADD COLUMN IF NOT EXISTS branch_id uuid', t);

    cname := split_part(t, '.', 2) || '_branch_fk';
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint WHERE conname = cname AND conrelid = t::regclass
    ) THEN
      IF t = ANY (with_tenant) THEN
        EXECUTE format(
          'ALTER TABLE %s ADD CONSTRAINT %I FOREIGN KEY (tenant_id, branch_id)
             REFERENCES branches (tenant_id, id) ON DELETE RESTRICT', t, cname);
      ELSE
        EXECUTE format(
          'ALTER TABLE %s ADD CONSTRAINT %I FOREIGN KEY (branch_id)
             REFERENCES branches (id) ON DELETE RESTRICT', t, cname);
      END IF;
    END IF;
  END LOOP;
END $$;

-- Check after running: every listed table should show a branch_id column.
--   SELECT table_schema, table_name FROM information_schema.columns
--    WHERE column_name = 'branch_id' ORDER BY 1, 2;

-- 96_timezone_per_account.sql
-- Nothing is hardcoded to New York any more: payroll, supply-order date stamping
-- and POS use each account's own timezone, through one function that already
-- knows about branches. Branch model step 3 (Settings → Timezone) and the
-- "hardcoded EST" cleanup.
--
-- Verified against production 2026-12-14 (read-only): still hardcoded were
-- calculate_time_entry_totals, recalculate_time_entries_on_salary_change,
-- set_supplier_order_dates (all attached), handle_customer_order_delivered (not
-- attached, not called), pos.vw_inventory, pos.vw_sales_with_cost and the
-- pos.pos_item_cost.valid_from default. Every account has a timezone set.
--
-- Who changes: only accounts not on New York time. On production that is AMP Demo
-- (Phoenix), A+ Mobility Test (Chicago), Internet Intelligence (Stockholm), and
-- for POS Fx Vending (UTC).
-- Every New York account computes exactly what it computed before.
--
-- Safe to re-run. One transaction: if anything fails, nothing changes.

BEGIN;

-- ── 1. A branch may have its own timezone (NULL = the account's) ─────────────
ALTER TABLE branches ADD COLUMN IF NOT EXISTS default_timezone text;

-- ── 2. The one rule: branch, else account, else UTC ──────────────────────────
-- UTC as the last resort, as everywhere else (FALLBACK_TZ in utils/tz.mjs, db/53).
-- No account is without a timezone today.
CREATE OR REPLACE FUNCTION tz_for(p_tenant uuid, p_branch uuid DEFAULT NULL) RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT COALESCE(
    (SELECT COALESCE(b.default_timezone, t.default_timezone)
       FROM tenants t
       LEFT JOIN branches b ON b.id = p_branch AND b.tenant_id = t.id
      WHERE t.id = p_tenant),
    'UTC')
$$;

-- ── 3. Existing salary start dates: New York midnight → the account's midnight ─
-- The app has written a chosen start date as midnight New York. From now on both
-- the app and the triggers use the account's own midnight, so existing dates are
-- moved to match: same calendar day, the account's clock. Only exact New York
-- midnights are moved (the "from now" rows are real moments and stay as they are),
-- and only for accounts not on New York time. Triggers are off for the update, so
-- no time entry is recalculated: the dates mean the same days as before.
ALTER TABLE salary_cost_history DISABLE TRIGGER USER;
UPDATE salary_cost_history s
   SET effective_from = ((s.effective_from AT TIME ZONE 'America/New_York')::date)::timestamp
                        AT TIME ZONE tz_for(s.tenant_id, s.branch_id)
 WHERE tz_for(s.tenant_id, s.branch_id) <> 'America/New_York'
   AND (s.effective_from AT TIME ZONE 'America/New_York')::time = '00:00';
ALTER TABLE salary_cost_history ENABLE TRIGGER USER;

-- ── 4. Supply order stage dates ──────────────────────────────────────────────
CREATE OR REPLACE FUNCTION set_supplier_order_dates() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  today date := (NOW() AT TIME ZONE tz_for(NEW.tenant_id, NEW.branch_id))::date;
BEGIN
  -- Handle delivered checkbox
  IF NEW.delivered = TRUE AND (OLD.delivered = FALSE OR OLD.delivered IS NULL) THEN
    NEW.delivery_date := today;
  ELSIF NEW.delivered = FALSE AND (OLD.delivered = TRUE OR OLD.delivered IS NULL) THEN
    NEW.delivery_date := NULL;
  END IF;

  -- Handle received checkbox
  IF NEW.received = TRUE AND (OLD.received = FALSE OR OLD.received IS NULL) THEN
    NEW.received_date := today;
  ELSIF NEW.received = FALSE AND (OLD.received = TRUE OR OLD.received IS NULL) THEN
    NEW.received_date := NULL;
  END IF;

  -- Handle in_customs checkbox
  IF NEW.in_customs = TRUE AND (OLD.in_customs = FALSE OR OLD.in_customs IS NULL) THEN
    NEW.in_customs_date := today;
  ELSIF NEW.in_customs = FALSE AND (OLD.in_customs = TRUE OR OLD.in_customs IS NULL) THEN
    NEW.in_customs_date := NULL;
  END IF;

  RETURN NEW;
END;
$$;

-- ── 5. Payroll: which hourly rate applies to a shift ─────────────────────────
-- work_date is a calendar date already, so it is compared as is. (The old
-- `work_date::timestamp AT TIME ZONE 'America/New_York'` then ::date only returned
-- the same date because the database runs in UTC and New York is behind it.)
CREATE OR REPLACE FUNCTION calculate_time_entry_totals() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  emp_hour_salary NUMERIC(10, 2);
  calculated_hours NUMERIC(10, 4);
  tz TEXT;
  effective_breaks INTEGER;
BEGIN
  SELECT COALESCE(SUM(
    CASE
      -- Entered by a manager (db/78). No times, so nothing to subtract — the
      -- number is the break.
      WHEN b.duration_minutes IS NOT NULL THEN b.duration_minutes::numeric
      WHEN b.break_end >= b.break_start
        THEN EXTRACT(EPOCH FROM (b.break_end - b.break_start)) / 60.0
      ELSE EXTRACT(EPOCH FROM (b.break_end - b.break_start + INTERVAL '24 hours')) / 60.0
    END
  ), 0)::INTEGER
  INTO effective_breaks
  FROM public.time_entry_breaks b
  WHERE b.tenant_id = NEW.tenant_id
    AND b.time_entry_id = NEW.id
    AND (
      -- An entered break has no start time, so the pre-shift rule below cannot be
      -- applied to it and it always counts. A manager entering a break against a
      -- shift is already asserting it belongs to that shift.
      b.duration_minutes IS NOT NULL
      OR (
        -- A closed break that started at or after the shift start (db/75). An open
        -- break (break_end IS NULL) still deducts nothing until it is closed, and a
        -- break left outside a corrected shift stops counting without being erased.
        b.break_end IS NOT NULL
        AND (
          NEW.start_time IS NULL
          OR b.break_start >= NEW.start_time
          -- db/79: a shift that runs past midnight (end before start on the
          -- clock). A break taken after midnight reads as "before" the start, so it
          -- also counts when it started before the clock-out.
          OR (
            NEW.end_time IS NOT NULL
            AND NEW.end_time < NEW.start_time
            AND b.break_start < NEW.end_time
          )
        )
      )
    );

  NEW.break_minutes := effective_breaks;

  IF NEW.start_time IS NOT NULL AND NEW.end_time IS NOT NULL THEN
    IF NEW.end_time >= NEW.start_time THEN
      calculated_hours := EXTRACT(EPOCH FROM (NEW.end_time - NEW.start_time)) / 3600.0;
    ELSE
      calculated_hours := EXTRACT(EPOCH FROM (NEW.end_time - NEW.start_time + INTERVAL '24 hours')) / 3600.0;
    END IF;

    calculated_hours := GREATEST(calculated_hours - (effective_breaks / 60.0), 0);

    NEW.total_hours := calculated_hours;

    -- The shift's branch's timezone (db/96), which is the account's for now.
    tz := tz_for(NEW.tenant_id, NEW.branch_id);

    SELECT sch.salary INTO emp_hour_salary
    FROM salary_cost_history sch
    WHERE sch.tenant_id = NEW.tenant_id
      AND sch.employee_id = NEW.employee_id
      AND (sch.effective_from AT TIME ZONE tz)::date <= NEW.work_date
    ORDER BY sch.effective_from DESC
    LIMIT 1;

    IF emp_hour_salary IS NULL THEN
      SELECT hour_salary INTO emp_hour_salary
      FROM employees
      WHERE id = NEW.employee_id AND tenant_id = NEW.tenant_id;
    END IF;

    IF emp_hour_salary IS NOT NULL THEN
      NEW.salary := calculated_hours * emp_hour_salary;
    ELSE
      NEW.salary := NULL;
    END IF;
  ELSE
    NEW.total_hours := NULL;
    NEW.salary := NULL;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION recalculate_time_entries_on_salary_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  -- Recalculate all affected time entries for this employee
  UPDATE time_entries te
  SET salary = te.total_hours * (
    SELECT COALESCE(
      (
        SELECT sch.salary
        FROM salary_cost_history sch
        WHERE sch.tenant_id = te.tenant_id
          AND sch.employee_id = te.employee_id
          AND (sch.effective_from AT TIME ZONE tz_for(te.tenant_id, te.branch_id))::date <= te.work_date
        ORDER BY sch.effective_from DESC
        LIMIT 1
      ),
      (
        SELECT e.hour_salary
        FROM employees e
        WHERE e.id = te.employee_id AND e.tenant_id = te.tenant_id
      )
    )
  )
  WHERE te.tenant_id = COALESCE(NEW.tenant_id, OLD.tenant_id)
    AND te.employee_id = COALESCE(NEW.employee_id, OLD.employee_id)
    AND te.total_hours IS NOT NULL
    AND te.start_time IS NOT NULL
    AND te.end_time IS NOT NULL;

  RETURN COALESCE(NEW, OLD);
END;
$$;

-- ── 6. Unused: no trigger calls it and no code mentions it ───────────────────
DROP FUNCTION IF EXISTS handle_customer_order_delivered();

-- ── 7. POS (Square) ───────────────────────────────────────────────────────────
-- Same columns as before; only the timezone changes: the POS location's branch,
-- else the account.
CREATE OR REPLACE VIEW pos.vw_inventory AS
 WITH sales_last_30_days AS (
         SELECT oi.tenant_id,
            oi.provider,
            oi.catalog_object_id,
            sum(oi.quantity) AS total_qty_sold,
            (sum(oi.quantity) / 30.0) AS avg_qty_per_day
           FROM (pos.pos_order_items oi
             JOIN pos.pos_payments p ON (((p.tenant_id = oi.tenant_id) AND (p.provider = oi.provider) AND (p.provider_account_id = oi.provider_account_id) AND (p.payment_id = oi.payment_id))))
          WHERE ((p.created_at >= (CURRENT_TIMESTAMP - '30 days'::interval)) AND (p.status = 'COMPLETED'::text))
          GROUP BY oi.tenant_id, oi.provider, oi.catalog_object_id
        )
 SELECT inv.tenant_id,
    inv.provider,
    inv.provider_account_id,
    inv.catalog_object_id,
    inv.location_id,
    c.item_name,
    c.variation_name,
    c.sku,
    cat.category_name,
    inv.state,
    inv.quantity,
    (inv.calculated_at AT TIME ZONE tz_for(inv.tenant_id, loc.branch_id)) AS updated_timestamp_local,
    ic.unit_cost,
    (inv.quantity * ic.unit_cost) AS inventory_value,
    COALESCE(sales.avg_qty_per_day, (0)::numeric) AS qty_sold_per_day_last_30_days,
    COALESCE(sales.total_qty_sold, (0)::numeric) AS qty_sold_last_30_days,
        CASE
            WHEN (COALESCE(sales.avg_qty_per_day, (0)::numeric) > (0)::numeric) THEN (inv.quantity / sales.avg_qty_per_day)
            ELSE NULL::numeric
        END AS days_of_inventory_remaining,
    inv.calculated_at AS calculated_at_utc,
    inv.created_at,
    inv.updated_at,
    loc.location_name
   FROM (((((pos.pos_inventory inv
     LEFT JOIN pos.pos_locations loc ON (((loc.tenant_id = inv.tenant_id) AND (loc.provider = inv.provider) AND (loc.provider_account_id = inv.provider_account_id) AND (loc.location_id = inv.location_id))))
     LEFT JOIN pos.pos_catalog c ON (((c.tenant_id = inv.tenant_id) AND (c.provider = inv.provider) AND (c.provider_account_id = inv.provider_account_id) AND (c.catalog_object_id = inv.catalog_object_id))))
     LEFT JOIN pos.pos_categories cat ON (((cat.tenant_id = inv.tenant_id) AND (cat.provider = c.provider) AND (cat.category_id = c.category_id))))
     LEFT JOIN pos.pos_item_cost ic ON (((ic.tenant_id = inv.tenant_id) AND (ic.provider = inv.provider) AND (ic.provider_account_id = inv.provider_account_id) AND (ic.catalog_object_id = inv.catalog_object_id) AND (ic.valid_from <= CURRENT_DATE) AND ((ic.valid_to IS NULL) OR (ic.valid_to >= CURRENT_DATE)))))
     LEFT JOIN sales_last_30_days sales ON (((sales.tenant_id = inv.tenant_id) AND (sales.provider = inv.provider) AND (sales.catalog_object_id = inv.catalog_object_id))))
  WHERE (inv.state = 'IN_STOCK'::text);

CREATE OR REPLACE VIEW pos.vw_sales_with_cost AS
 SELECT oi.tenant_id,
    oi.provider,
    oi.provider_account_id,
    p.payment_id,
    p.order_id,
    p.location_id,
    p.status AS payment_status,
    (p.created_at AT TIME ZONE z.tz) AS sale_timestamp_local,
    ((p.created_at AT TIME ZONE z.tz))::date AS sale_date_local,
    oi.line_item_uid,
    COALESCE(c.item_name, oi.item_name) AS item_name,
    COALESCE(c.sku, oi.sku) AS sku,
    oi.catalog_object_id,
    oi.quantity,
    ((oi.base_price_amount)::numeric / 100.0) AS unit_price_ex_tax,
    (((oi.base_price_amount)::numeric * oi.quantity) / 100.0) AS line_revenue_ex_tax,
    ic.unit_cost,
    (oi.quantity * ic.unit_cost) AS line_cost,
    ((((oi.base_price_amount)::numeric * oi.quantity) / 100.0) - (oi.quantity * ic.unit_cost)) AS line_margin,
        CASE
            WHEN ((((oi.base_price_amount)::numeric * oi.quantity) = (0)::numeric) OR (ic.unit_cost IS NULL)) THEN NULL::numeric
            ELSE (((((oi.base_price_amount)::numeric * oi.quantity) / 100.0) - (oi.quantity * ic.unit_cost)) / (((oi.base_price_amount)::numeric * oi.quantity) / 100.0))
        END AS margin_pct,
    c.variation_name
   FROM pos.pos_order_items oi
     JOIN pos.pos_payments p ON (((p.tenant_id = oi.tenant_id) AND (p.provider = oi.provider) AND (p.provider_account_id = oi.provider_account_id) AND (p.payment_id = oi.payment_id)))
     -- The sale's timezone: its POS location's branch, else the account
     CROSS JOIN LATERAL (SELECT tz_for(p.tenant_id, (
         SELECT l.branch_id FROM pos.pos_locations l
          WHERE l.tenant_id = p.tenant_id AND l.provider = p.provider
            AND l.provider_account_id = p.provider_account_id AND l.location_id = p.location_id
          LIMIT 1)) AS tz) z
     LEFT JOIN pos.pos_catalog c ON (((c.tenant_id = oi.tenant_id) AND (c.provider = oi.provider) AND (c.provider_account_id = oi.provider_account_id) AND (c.catalog_object_id = oi.catalog_object_id)))
     LEFT JOIN pos.pos_item_cost ic ON (((ic.tenant_id = oi.tenant_id) AND (ic.provider = oi.provider) AND (ic.provider_account_id = oi.provider_account_id) AND (ic.catalog_object_id = oi.catalog_object_id) AND (ic.valid_from <= ((p.created_at AT TIME ZONE z.tz))::date) AND ((ic.valid_to IS NULL) OR (ic.valid_to >= ((p.created_at AT TIME ZONE z.tz))::date))));

-- valid_from defaulted to today in New York. A column default cannot see the row's
-- account, so a trigger fills it instead (before NOT NULL is checked).
ALTER TABLE pos.pos_item_cost ALTER COLUMN valid_from DROP DEFAULT;

CREATE OR REPLACE FUNCTION pos.pos_item_cost_valid_from() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.valid_from IS NULL THEN
    NEW.valid_from := (NOW() AT TIME ZONE tz_for(NEW.tenant_id))::date;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS valid_from_today ON pos.pos_item_cost;
CREATE TRIGGER valid_from_today BEFORE INSERT ON pos.pos_item_cost
  FOR EACH ROW EXECUTE FUNCTION pos.pos_item_cost_valid_from();

COMMIT;

-- Check after running: nothing in the database mentions New York any more (no
-- rows), and every account resolves its own timezone.
--   SELECT 'function', proname FROM pg_proc WHERE prosrc LIKE '%America/New_York%'
--   UNION ALL SELECT 'view', viewname FROM pg_views WHERE definition LIKE '%America/New_York%'
--   UNION ALL SELECT 'default', table_name || '.' || column_name FROM information_schema.columns
--              WHERE column_default LIKE '%America/New_York%';
--   SELECT t.name, tz_for(t.id) FROM tenants t ORDER BY 2, 1;

-- 96_timezone_per_account.sql
-- Replace the hardcoded 'America/New_York' in payroll and supply-order date
-- stamping with each account's own timezone, through one function that already
-- knows about branches. Branch model step 3 (Settings → Timezone) and the
-- "hardcoded EST" cleanup.
--
-- Verified against production 2026-12-14 (read-only): still hardcoded were
-- calculate_time_entry_totals, recalculate_time_entries_on_salary_change,
-- set_supplier_order_dates (all attached), handle_customer_order_delivered (not
-- attached, not called), and the POS views/default (left for a separate file).
-- Every account has a timezone set.
--
-- Who changes: only accounts not on New York time. On production that is AMP Demo
-- (Phoenix), A+ Mobility Test (Chicago) and Internet Intelligence (Stockholm).
-- Every New York account computes exactly what it computed before.
--
-- Safe to re-run. One transaction: if anything fails, nothing changes.

BEGIN;

-- ── 1. A branch may have its own timezone (NULL = the account's) ─────────────
ALTER TABLE branches ADD COLUMN IF NOT EXISTS default_timezone text;

-- ── 2. The one rule: branch, else account, else New York ─────────────────────
-- New York as the last resort matches the app (FALLBACK_TZ in utils/tz.mjs).
CREATE OR REPLACE FUNCTION tz_for(p_tenant uuid, p_branch uuid DEFAULT NULL) RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT COALESCE(
    (SELECT COALESCE(b.default_timezone, t.default_timezone)
       FROM tenants t
       LEFT JOIN branches b ON b.id = p_branch AND b.tenant_id = t.id
      WHERE t.id = p_tenant),
    'America/New_York')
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

COMMIT;

-- Check after running: nothing in payroll or supply orders mentions New York any
-- more (only the POS objects remain), and every account resolves a timezone.
--   SELECT proname FROM pg_proc WHERE prosrc LIKE '%America/New_York%';
--   SELECT t.name, tz_for(t.id) FROM tenants t ORDER BY 2, 1;

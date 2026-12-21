-- db/113_payroll_move_safeguard.sql
-- Branch model: the safeguard that keeps recorded hours and pay untouched when an
-- employee is moved to another branch, or when an account is merged in as a
-- branch (BLV JERSEY). Explained to and approved by Andreas, 2026-12-17.
--
-- The problem: two payroll functions recalculate on ANY change to a row, a change
-- of branch or account included, and would recompute old shifts under today's
-- break rules and the new branch's timezone:
--   calculate_time_entry_totals            (time_entries, BEFORE INSERT OR UPDATE)
--   recalculate_time_entries_on_salary_change (salary_cost_history, AFTER INSERT/UPDATE/DELETE)
--
-- 1. The guard. A move or merge switches on the transaction-local setting
--    app.branch_move = 'on' (branch_move_payroll_begin); it ends with the
--    transaction, however that ends. While it is on, both functions leave rows
--    exactly as they are. Every normal save (clocking in and out, breaks, edits,
--    salary changes, approval) never sets it, so behaves exactly as before.
--    The two bodies below are the LIVE definitions read from staging on
--    2026-12-17 (pg_proc.prosrc), unchanged except for the guard at the top.
--
-- 2. The proof. payroll_fingerprint() is a hash of every shift (date, start, end,
--    break minutes, hours, salary, approved) and every salary history row (date,
--    rate) of the given employees. A move takes it before and after, in the same
--    transaction, and raises if it differs: nothing is kept.
--
-- Check BEFORE running (read only): both functions are plain, so replacing them
-- changes nothing but the guard.
--   SELECT proname, prosecdef, provolatile, proconfig FROM pg_proc
--    WHERE proname IN ('calculate_time_entry_totals', 'recalculate_time_entries_on_salary_change');
--   -- expect two rows: false, v, NULL
--
-- Safe to re-run.

CREATE OR REPLACE FUNCTION calculate_time_entry_totals() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  emp_hour_salary NUMERIC(10, 2);
  calculated_hours NUMERIC(10, 4);
  tz TEXT;
  effective_breaks INTEGER;
BEGIN
  -- db/113: a branch move or account merge in progress changes only where the
  -- shift belongs, never its recorded hours or pay.
  IF current_setting('app.branch_move', true) = 'on' THEN
    RETURN NEW;
  END IF;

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
  -- db/113: a branch move or account merge in progress recalculates nothing.
  IF current_setting('app.branch_move', true) = 'on' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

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

-- Switch the guard on for the rest of this transaction only.
CREATE OR REPLACE FUNCTION branch_move_payroll_begin() RETURNS void
LANGUAGE sql AS $$ SELECT set_config('app.branch_move', 'on', true) $$;

-- Every recorded payroll value of these employees, as one hash. Ids are part of
-- it, so a row added, removed or changed all show.
CREATE OR REPLACE FUNCTION payroll_fingerprint(p_employees uuid[]) RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT md5(
    COALESCE((SELECT string_agg(concat_ws('|', te.id, te.employee_id, te.work_date, te.start_time, te.end_time,
                                          te.break_minutes, te.total_hours, te.salary, te.approved), ';' ORDER BY te.id)
                FROM time_entries te WHERE te.employee_id = ANY (p_employees)), '')
    || '#' ||
    COALESCE((SELECT string_agg(concat_ws('|', s.id, s.employee_id, s.effective_from, s.salary), ';' ORDER BY s.id)
                FROM salary_cost_history s WHERE s.employee_id = ANY (p_employees)), '')
  )
$$;

-- Check after running (read only):
--   SELECT (SELECT count(*) FROM pg_proc WHERE proname IN ('branch_move_payroll_begin', 'payroll_fingerprint')) AS helpers,
--          (SELECT count(*) FROM pg_proc WHERE proname IN ('calculate_time_entry_totals', 'recalculate_time_entries_on_salary_change')
--              AND prosrc LIKE '%app.branch_move%') AS guarded;
--   -- expect: 2, 2

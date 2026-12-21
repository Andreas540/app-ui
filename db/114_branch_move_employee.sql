-- db/114_branch_move_employee.sql
-- Branch model: the move tool, part 2 (employees). Same shape as the customer move
-- (db/112): preview or apply in one statement, so one transaction.
--
-- When: 'all' (the whole history), 'none' (from now: the employee moves, existing
-- shifts and salary history stay) or 'date' (shifts worked on/after p_from and
-- salary changes effective on/after it). What:
--   shifts, each with its breaks (never split: audit check time_entry_breaks);
--   salary history rows;
--   the employee and their open sessions, always, so their link keeps working.
--
-- Recorded hours and pay never change (db/113): the move switches the payroll
-- guard on, so nothing is recalculated, and compares payroll_fingerprint() of the
-- employee before and after; any difference raises and nothing is kept. The
-- branch checks of db/107 must not get worse either.
--
-- Requires db/112 (branch_moves, branch_check_total) and db/113. Safe to re-run.

CREATE OR REPLACE FUNCTION branch_move_employee(
  p_tenant uuid, p_employee uuid, p_to uuid, p_mode text, p_from date, p_apply boolean
) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  v_from_branch uuid;
  t_ids uuid[];   -- shifts that move
  s_ids uuid[];   -- salary history rows that move
  before_fp text;
  before_checks bigint;
  res jsonb;
BEGIN
  IF p_mode NOT IN ('all', 'none', 'date') THEN RAISE EXCEPTION 'mode must be all, none or date'; END IF;
  IF p_mode = 'date' AND p_from IS NULL THEN RAISE EXCEPTION 'a date is required'; END IF;
  SELECT branch_id INTO v_from_branch FROM employees WHERE id = p_employee AND tenant_id = p_tenant;
  IF NOT FOUND THEN RAISE EXCEPTION 'employee not found'; END IF;
  IF NOT EXISTS (SELECT 1 FROM branches WHERE id = p_to AND tenant_id = p_tenant) THEN
    RAISE EXCEPTION 'branch not found';
  END IF;

  SELECT COALESCE(array_agg(id), '{}') INTO t_ids FROM time_entries
   WHERE tenant_id = p_tenant AND employee_id = p_employee AND branch_id <> p_to
     AND (p_mode = 'all' OR (p_mode = 'date' AND work_date >= p_from));
  -- A salary change's date, in the timezone of the branch it is recorded in.
  SELECT COALESCE(array_agg(id), '{}') INTO s_ids FROM salary_cost_history
   WHERE tenant_id = p_tenant AND employee_id = p_employee AND branch_id <> p_to
     AND (p_mode = 'all'
          OR (p_mode = 'date' AND (effective_from AT TIME ZONE tz_for(tenant_id, branch_id))::date >= p_from));

  res := jsonb_build_object(
    'from_branch', v_from_branch,
    'employee_moves', v_from_branch IS DISTINCT FROM p_to,
    'time_entries', cardinality(t_ids),
    'hours', (SELECT COALESCE(sum(total_hours), 0) FROM time_entries WHERE id = ANY (t_ids)),
    'salary', (SELECT COALESCE(sum(salary), 0) FROM time_entries WHERE id = ANY (t_ids)),
    'breaks', (SELECT count(*) FROM time_entry_breaks WHERE time_entry_id = ANY (t_ids)),
    'salary_rows', cardinality(s_ids)
  );
  IF NOT p_apply THEN RETURN res; END IF;

  before_fp := payroll_fingerprint(ARRAY[p_employee]);
  before_checks := branch_check_total();
  PERFORM branch_move_payroll_begin();   -- nothing is recalculated from here on

  UPDATE time_entries        SET branch_id = p_to WHERE id = ANY (t_ids);
  UPDATE time_entry_breaks   SET branch_id = p_to WHERE time_entry_id = ANY (t_ids);
  UPDATE salary_cost_history SET branch_id = p_to WHERE id = ANY (s_ids);
  UPDATE employees           SET branch_id = p_to WHERE id = p_employee;
  UPDATE employee_sessions   SET branch_id = p_to WHERE employee_id = p_employee;

  PERFORM set_config('app.branch_move', 'off', true);

  IF payroll_fingerprint(ARRAY[p_employee]) IS DISTINCT FROM before_fp THEN
    RAISE EXCEPTION 'move check failed: recorded hours or pay would change; nothing was moved';
  END IF;
  IF branch_check_total() > before_checks THEN
    RAISE EXCEPTION 'move check failed: records that belong together would end up in different branches; nothing was moved';
  END IF;
  RETURN res;
END $$;

-- Check after running (read only):
--   SELECT count(*) AS functions FROM pg_proc WHERE proname = 'branch_move_employee';
--   -- expect: 1

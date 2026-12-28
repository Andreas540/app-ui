-- db/125: work logs — what an employee did for which customer (Andreas, 2026-12-27).
--
-- For lawyers, consultants and the like: on the external employee page (new tab
-- "Work log", given per employee like Pending orders) a person lists the tasks of a
-- day, each for a customer, with a description, the time (a start/stop clock or
-- typed hours), billable or not, and a rate. It is a record of work done, shown on
-- the customer's page (Time report) — NOT time entries: nothing here reaches Time
-- approval, payroll or salary.
--
-- One row per task. minutes is the time so far; while the clock runs, timer_started_at
-- holds when it was started, and stopping adds the elapsed minutes. A task belongs to
-- its customer's branch and follows the customer when the customer moves.
--
-- Additive: one new table and a trigger. Nothing existing changes. Run before the code.
--
-- Placeholders for later (not here yet): projects per customer, a customer PO, and
-- adding billable tasks to an invoice.
--
-- Check afterwards:
--   SELECT to_regclass('work_logs') IS NOT NULL AS table_added,
--          (SELECT count(*) FROM pg_trigger WHERE tgname = 'customer_work_logs_follow_branch' AND NOT tgisinternal) AS trigger_added;
--   -- expect: true, 1

CREATE TABLE IF NOT EXISTS work_logs (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid        NOT NULL REFERENCES tenants(id),
  branch_id        uuid,
  employee_id      uuid        NOT NULL REFERENCES employees(id),
  customer_id      uuid        NOT NULL REFERENCES customers(id),
  work_date        date        NOT NULL,
  description      text,
  minutes          integer     NOT NULL DEFAULT 0 CHECK (minutes >= 0),
  timer_started_at timestamptz,
  billable         boolean     NOT NULL DEFAULT true,
  rate             numeric(12,2) CHECK (rate IS NULL OR rate >= 0),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT work_logs_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS work_logs_customer_date ON work_logs (tenant_id, customer_id, work_date);
CREATE INDEX IF NOT EXISTS work_logs_employee_date ON work_logs (employee_id, work_date);

-- A customer's work logs follow the customer's branch (Branch moves).
CREATE OR REPLACE FUNCTION customer_work_logs_follow_branch() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.branch_id IS DISTINCT FROM OLD.branch_id THEN
    UPDATE work_logs SET branch_id = NEW.branch_id
     WHERE customer_id = NEW.id AND branch_id IS DISTINCT FROM NEW.branch_id;
  END IF;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS customer_work_logs_follow_branch ON customers;
CREATE TRIGGER customer_work_logs_follow_branch AFTER UPDATE OF branch_id ON customers
  FOR EACH ROW EXECUTE FUNCTION customer_work_logs_follow_branch();

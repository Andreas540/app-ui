-- db/126: projects (Andreas, 2026-12-29).
--
-- A project belongs to one customer. Orders and work log tasks can be marked for one
-- of the customer's projects (both optional). Customer POs get a project in a later
-- step; a PO and a project stay separate (one PO may fund several projects, one
-- project several POs).
--
-- A project follows its customer's branch, like the customer's POs and work logs.
-- Closed projects stay on the records they are on; they are just not offered for
-- new ones.
--
-- Also: the work log's branch reference (db/125) becomes checkable at the end of a
-- transaction like every other branch reference, so the account merge can move
-- work logs. Normal saves are still checked on every statement.
--
-- Additive: one new table, two new columns (orders.project_id, work_logs.project_id),
-- a trigger. No column is dropped or renamed (Power BI unaffected). Run before the code.
--
-- Step 1, read only: the work log branch reference before (expect false).
--   SELECT condeferrable FROM pg_constraint WHERE conname = 'work_logs_branch_fk';
--
-- Check afterwards:
--   SELECT to_regclass('projects') IS NOT NULL AS table_added,
--          (SELECT count(*) FROM information_schema.columns
--            WHERE column_name = 'project_id' AND table_name IN ('orders', 'work_logs')) AS columns,
--          (SELECT count(*) FROM pg_trigger WHERE tgname = 'customer_projects_follow_branch' AND NOT tgisinternal) AS trigger_added,
--          (SELECT condeferrable FROM pg_constraint WHERE conname = 'work_logs_branch_fk') AS work_log_ref_deferrable;
--   -- expect: true, 2, 1, true

CREATE TABLE IF NOT EXISTS projects (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid        NOT NULL REFERENCES tenants(id),
  branch_id   uuid,
  customer_id uuid        NOT NULL REFERENCES customers(id),
  name        text        NOT NULL CHECK (btrim(name) <> ''),
  code        text,
  status      text        NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT projects_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES branches (tenant_id, id)
    ON DELETE RESTRICT DEFERRABLE INITIALLY IMMEDIATE
);
-- One name per customer
CREATE UNIQUE INDEX IF NOT EXISTS projects_customer_name ON projects (tenant_id, customer_id, lower(btrim(name)));

ALTER TABLE orders    ADD COLUMN IF NOT EXISTS project_id uuid REFERENCES projects(id);
ALTER TABLE work_logs ADD COLUMN IF NOT EXISTS project_id uuid REFERENCES projects(id);
CREATE INDEX IF NOT EXISTS orders_project_id    ON orders (project_id)    WHERE project_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS work_logs_project_id ON work_logs (project_id) WHERE project_id IS NOT NULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'work_logs_branch_fk' AND NOT condeferrable) THEN
    ALTER TABLE work_logs ALTER CONSTRAINT work_logs_branch_fk DEFERRABLE INITIALLY IMMEDIATE;
  END IF;
END $$;

-- A customer's projects follow the customer's branch.
CREATE OR REPLACE FUNCTION customer_projects_follow_branch() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.branch_id IS DISTINCT FROM OLD.branch_id THEN
    UPDATE projects SET branch_id = NEW.branch_id
     WHERE customer_id = NEW.id AND branch_id IS DISTINCT FROM NEW.branch_id;
  END IF;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS customer_projects_follow_branch ON customers;
CREATE TRIGGER customer_projects_follow_branch AFTER UPDATE OF branch_id ON customers
  FOR EACH ROW EXECUTE FUNCTION customer_projects_follow_branch();

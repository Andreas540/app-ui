-- 87_employee_external_pages.sql
-- Which external employee pages each employee may use (time reporting, pending
-- orders). The tenant default lives in tenants.ui_config.ui.employeePages (Tenant
-- Admin → Employees → Other); this column holds only an employee's EXCEPTIONS to
-- it, e.g. {"pendingOrders": false}. See netlify/functions/utils/employee-pages.mjs.
--
-- Every existing employee gets '{}' = follows the tenant default, which starts as
-- time reporting on, pending orders off. Nobody loses time reporting.
--
-- Additive and safe to re-run. Run BEFORE the code goes live: the new code reads
-- and writes this column.

ALTER TABLE employees ADD COLUMN IF NOT EXISTS external_pages JSONB NOT NULL DEFAULT '{}'::jsonb;
